//! Each running distro has one supervisor. Only its current transport may
//! publish snapshots. The stdin pipe is the lifetime lease for the Linux child.
use crate::{
    aggregator::StateAggregator,
    codex_paths::{parse_wsl_distro_list, run_wsl_command},
    monitoring::is_monitoring_paused,
};
use deva_collector::{Scanner, Session, Snapshot};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{self, BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{mpsc, Arc, LazyLock, Mutex},
    thread,
    time::Duration,
};

#[derive(Default, Serialize, Clone)]
pub struct Health {
    distro: String,
    mode: String,
    clients: usize,
    outdated: bool,
    errors: u64,
    reconnects: u64,
    last: u64,
    codex: bool,
    recent: Vec<String>,
}
static STATUS: LazyLock<Mutex<HashMap<String, Health>>> = LazyLock::new(Default::default);
static RESTART: LazyLock<Mutex<HashMap<String, bool>>> = LazyLock::new(Default::default);
pub fn health() -> Vec<Health> {
    STATUS.lock().unwrap().values().cloned().collect()
}
fn running() -> Vec<String> {
    parse_wsl_distro_list(&run_wsl_command(&["--list", "--running", "--quiet"]))
        .into_iter()
        .filter(|d| !d.starts_with("docker-desktop"))
        .collect()
}
fn shell(d: &str, script: &str) -> Command {
    let mut cmd = Command::new("wsl.exe");
    cmd.creation_flags(0x08000000)
        .args(["-d", d, "--exec", "sh", "-c", script]);
    cmd
}
const INSTALL: &str = r#"set -eu
umask 077
dir="$HOME/.local/share/deva-light"
mkdir -p "$dir"
cd "$dir"
tmp=$(mktemp ./stage.XXXXXXXX)
trap 'rm -f "$tmp"' EXIT
cat > "$tmp"
chmod 700 "$tmp"
"$tmp" --install
if test -f collector; then cp -p collector collector.prev; fi
mv -f "$tmp" collector
rm -f .keep-version"#;
// Only migrate unmodified release components. Never register a new plugin,
// rewrite a user configuration, or undo a manual rollback on startup.
const LEGACY: &str = r#"set -eu
cd "$HOME/.local/share/deva-light"
test ! -e .keep-version
test ! -L collector && test ! -L opencode || exit 1
case "$(sha256sum collector opencode/tui.js | cut -d' ' -f1 | paste -sd:)" in
  1274ba3c0cb24ea4514aab674d536aee6246335123c360c805c7ac453a02136a:c5bcf9d8b5bd6197562c571f7acc4d183f4d313dfd3bd906f4ea28282eabafd9|\
  bb0674dc15884fac11ab6ca15d189d9a2e941947d939fcd1fe7515d901782c29:10953c1f9f70f1724f2ab78ddbcf01a6370817d107666cbf30c841d9166bdbcc|\
  c1c76c3d616a9165cd146f3049b0353994f4268ded82fa5f3ea4cb29976ca20f:10953c1f9f70f1724f2ab78ddbcf01a6370817d107666cbf30c841d9166bdbcc|\
  ab3008c6dca1608f19ef671b1a3dcc7340719601968020b94551bd925d0e94e2:10953c1f9f70f1724f2ab78ddbcf01a6370817d107666cbf30c841d9166bdbcc) ;;
  *) exit 1 ;;
esac"#;
const REFRESH: &str = r#"umask 077
tmp=$(mktemp ./stage.XXXXXXXX)
trap 'rm -f "$tmp" "$tmp.prev"' EXIT
cat > "$tmp"
chmod 700 "$tmp"
cp -p collector "$tmp.prev"
mv -f "$tmp.prev" collector.prev
"$tmp" --refresh-plugin
mv -f "$tmp" collector"#;

fn migrate(d: &str, resource: &std::path::Path) {
    if !crate::config::load_app_config().auto_update_enabled
        || !shell(d, LEGACY)
            .output()
            .is_ok_and(|out| out.status.success())
    {
        return;
    }
    let script = format!("{LEGACY}\n{REFRESH}");
    if let Err(error) = run_component(d, &script, Some(resource)) {
        crate::logging::log_warn("wsl", format!("采集器升级失败，保留现有监听方式。{error}"));
    }
}

const REMOVE: &str = r#"cd "$HOME/.local/share/deva-light" && ./collector --uninstall"#;
pub fn configure(d: &str, action: &str, resource: PathBuf) -> Result<(), String> {
    if !running().iter().any(|n| n == d) {
        return Err("请先启动该 WSL 发行版".into());
    }
    let script = match action {
        "install" => INSTALL,
        "remove" => REMOVE,
        "rollback" => {
            r#"cd "$HOME/.local/share/deva-light" && ./collector.prev --install && mv -f collector.prev collector && touch .keep-version"#
        }
        _ => return Err("未知操作".into()),
    };
    run_component(
        d,
        script,
        (action == "install").then_some(resource.as_path()),
    )?;
    RESTART.lock().unwrap().insert(d.into(), action != "remove");
    Ok(())
}

fn run_component(d: &str, script: &str, resource: Option<&std::path::Path>) -> Result<(), String> {
    let data = if let Some(resource) = resource {
        std::fs::read(resource.join("wsl/deva-collector"))
            .or_else(|_| std::fs::read(resource.join("deva-collector")))
            .map_err(|_| "缺少 deva-collector 资源，请使用完整 Windows 安装包")?
    } else {
        vec![]
    };
    let mut child = shell(d, script)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let result = child.stdin.take().unwrap().write_all(&data);
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() || result.is_err() {
        return Err(format!(
            "WSL 配置失败，请检查 cli.json 和组件版本。{}",
            String::from_utf8_lossy(&out.stderr)
                .chars()
                .take(300)
                .collect::<String>()
        ));
    }
    Ok(())
}
pub fn start(aggregator: Arc<StateAggregator>, resource: Option<PathBuf>) {
    thread::spawn(move || {
        let mut workers = HashMap::<String, thread::JoinHandle<()>>::new();
        loop {
            workers.retain(|_, w| !w.is_finished());
            for d in running() {
                workers.entry(d.clone()).or_insert_with(|| {
                    let a = aggregator.clone();
                    let dir = resource.clone();
                    thread::spawn(move || {
                        if let Some(dir) = dir {
                            migrate(&d, &dir);
                        }
                        supervise(d, &a)
                    })
                });
            }
            thread::sleep(Duration::from_secs(5));
        }
    });
}
struct Monitor<'a> {
    a: &'a StateAggregator,
    h: Health,
    last: HashMap<String, Session>,
    initial: bool,
}
impl Monitor<'_> {
    fn publish(&self) {
        STATUS
            .lock()
            .unwrap()
            .insert(self.h.distro.clone(), self.h.clone());
    }
    fn apply(&mut self, frame: Snapshot, mode: &str) {
        let h = &mut self.h;
        self.initial |= h.mode != mode || h.codex != frame.codex_online;
        h.mode = mode.into();
        h.clients = frame.clients;
        h.outdated = mode == "collector" && frame.version == 1;
        h.errors = frame.errors;
        h.codex = frame.codex_online;
        if mode != "offline" {
            h.last = deva_collector::now();
        }
        if !is_monitoring_paused() {
            for (name, events) in [("codex", &frame.codex), ("opencode", &frame.opencode)] {
                for s in events {
                    let key = format!("wsl/{}/{}/{name}/{}", h.distro, frame.user, s.id);
                    if self.last.get(&key).is_none_or(|old| old.phase != s.phase) {
                        h.recent.push(format!("{} {name} {:?}", s.at, s.phase));
                        if h.recent.len() > 12 {
                            h.recent.remove(0);
                        }
                    }
                }
            }
            self.a.sync_wsl(
                &h.distro,
                &frame,
                mode != "collector",
                self.initial,
                &mut self.last,
            );
            self.initial = false;
        } else {
            self.initial = true;
        }
        self.publish();
    }
    fn connected(&mut self) -> io::Result<()> {
        let mut child = shell(
            &self.h.distro,
            r#"exec "$HOME/.local/share/deva-light/collector""#,
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
        let reader = BufReader::new(child.stdout.take().unwrap());
        let (tx, rx) = mpsc::sync_channel(4);
        thread::spawn(move || {
            for line in reader.lines().map_while(Result::ok) {
                let Ok(frame) = serde_json::from_str::<Snapshot>(&line) else {
                    break;
                };
                if !matches!(frame.version, 1 | 2) || tx.send(frame).is_err() {
                    break;
                }
            }
        });
        while let Ok(frame) = rx.recv_timeout(Duration::from_secs(9)) {
            if RESTART.lock().unwrap().contains_key(&self.h.distro) {
                break;
            }
            self.apply(frame, "collector");
        }
        drop(child.stdin.take());
        let _ = child.kill();
        let _ = child.wait();
        Ok(())
    }
}
fn supervise(d: String, a: &StateAggregator) {
    let mut m = Monitor {
        a,
        h: Health {
            distro: d.clone(),
            mode: "starting".into(),
            ..Default::default()
        },
        last: HashMap::new(),
        initial: true,
    };
    m.publish();
    let mut scanner = Scanner::default();
    let mut root = None;
    let mut attempt = true;
    let mut retry_at = std::time::Instant::now();
    loop {
        if !running().contains(&d) {
            if m.h.mode != "offline" {
                m.apply(
                    Snapshot {
                        version: 1,
                        user: String::new(),
                        codex: vec![],
                        opencode: vec![],
                        errors: m.h.errors,
                        clients: 0,
                        codex_online: false,
                    },
                    "offline",
                );
                root = None;
                scanner = Scanner::default();
            }
            thread::sleep(Duration::from_secs(4));
            attempt = true;
            continue;
        }
        let configured = RESTART.lock().unwrap().remove(&d);
        if configured == Some(false) {
            // Uninstall is intentional, so no disconnected TUI lamps should remain.
            m.last.retain(|key, _| {
                if key.split('/').nth(3) == Some("opencode") {
                    a.remove_session(key);
                    false
                } else {
                    true
                }
            });
            retry_at = std::time::Instant::now() + Duration::from_secs(60);
        }
        if configured.unwrap_or(attempt || std::time::Instant::now() >= retry_at) {
            let _ = m.connected();
            if m.h.mode == "collector" {
                m.h.reconnects += 1;
                retry_at = std::time::Instant::now() + Duration::from_secs(5);
            } else {
                retry_at = std::time::Instant::now() + Duration::from_secs(60);
            }
            if RESTART.lock().unwrap().contains_key(&d) {
                continue;
            }
            m.initial = true;
            if !running().contains(&d) {
                continue;
            }
        }
        if root.is_none() {
            root = crate::codex_paths::windows_wsl_codex_sessions_dir(Some(&d));
        }
        let user = root
            .as_ref()
            .and_then(|p| p.ancestors().nth(2))
            .and_then(|p| p.file_name())
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let online = root.as_ref().is_some_and(|p| scanner.scan(p).is_ok());
        m.apply(
            Snapshot {
                version: 1,
                user,
                codex: if online { scanner.sessions() } else { vec![] },
                opencode: vec![],
                errors: scanner.errors,
                clients: 0,
                codex_online: online,
            },
            "fallback",
        );
        thread::sleep(Duration::from_secs(5));
        attempt = false;
    }
}
