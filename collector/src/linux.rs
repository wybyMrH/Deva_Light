use deva_collector::{Scanner, Session, Snapshot};
use notify::{RecursiveMode, Watcher};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    fs::{self, File, Permissions},
    io::{self, BufRead, Read, Write},
    os::unix::{fs::PermissionsExt, net::UnixListener},
    path::{Path, PathBuf},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

fn atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp = path.with_extension("deva-tmp");
    let mut file = File::create_new(&tmp)?;
    let result = file.write_all(bytes).and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}
fn write_plugin(plugin: &Path) -> io::Result<()> {
    fs::create_dir_all(plugin)?;
    atomic(&plugin.join("package.json"),br#"{"name":"deva-light-opencode","type":"module","version":"0.4.1","exports":{"./tui":"./tui.js"}}"#)?;
    atomic(&plugin.join("tui.js"), include_bytes!("../tui.js"))?;
    Ok(())
}
fn configure(home: &Path, base: &Path, install: bool) -> io::Result<()> {
    let config = home.join(".config/opencode/cli.json");
    let plugin = base.join("opencode");
    let spec = json!(plugin);
    let original = match fs::read(&config) {
        Ok(b) => Some(b),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let mut data: Value = match original.as_ref() {
        Some(b) => serde_json::from_slice(b)?,
        None => json!({}),
    };
    if !data.is_object() {
        return Err(io::Error::other("invalid cli.json"));
    }
    if config.is_symlink() {
        return Err(io::Error::other("cli.json is a symlink"));
    }
    if install && data["plugins"].is_null() {
        data["plugins"] = json!([])
    }
    if let Some(entries) = data.get_mut("plugins") {
        let list = entries
            .as_array_mut()
            .ok_or_else(|| io::Error::other("invalid plugins"))?;
        list.retain(|item| item != &spec);
        if install {
            list.push(spec)
        }
    }
    if install {
        write_plugin(&plugin)?;
        fs::create_dir_all(config.parent().unwrap())?;
    }
    if original.is_some() || install {
        atomic(&config, &serde_json::to_vec_pretty(&data)?)?;
    }
    if !install {
        for p in [
            plugin.join("package.json"),
            plugin.join("tui.js"),
            base.join("collector"),
            base.join("collector.prev"),
            base.join(".keep-version"),
        ] {
            if p.exists() {
                fs::remove_file(p)?
            }
        }
        let _ = fs::remove_dir(plugin);
    }
    Ok(())
}
#[derive(Deserialize)]
struct Client {
    client: u32,
    session: Option<Session>,
}
pub fn run() -> io::Result<()> {
    let home = PathBuf::from(env::var_os("HOME").ok_or_else(|| io::Error::other("HOME"))?);
    let base = home.join(".local/share/deva-light");
    fs::create_dir_all(&base)?;
    fs::set_permissions(&base, Permissions::from_mode(0o700))?;
    match env::args().nth(1).as_deref() {
        Some("--refresh-plugin") => return write_plugin(&base.join("opencode")),
        Some("--install") => return configure(&home, &base, true),
        Some("--uninstall") => return configure(&home, &base, false),
        _ => {}
    }
    let lock = File::create(base.join("lock"))?;
    fs2::FileExt::try_lock_exclusive(&lock)?;
    let socket = base.join("events.sock");
    let _ = fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket)?;
    listener.set_nonblocking(true)?;
    let root = env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex"))
        .join("sessions");
    let user = home
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let (tx, rx) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if let Ok(e) = event {
            if e.kind.is_create() || e.kind.is_modify() {
                let _ = tx.send(e.paths);
            }
        }
    })
    .ok();
    let mut watching = false;
    let mut projects = HashMap::new();
    let mut clients: HashMap<u32, (Instant, Option<Session>)> = HashMap::new();
    let mut scanner = Scanner::default();
    let mut retries = deva_collector::retries::RetryLog::default();
    let logs = root.with_file_name("logs_2.sqlite");
    let mut online = false;
    let mut last_scan = Instant::now() - Duration::from_secs(6);
    let mut sent = Instant::now() - Duration::from_secs(6);
    let mut previous = Vec::new();
    thread::spawn(|| {
        let _ = io::stdin().read(&mut [0; 1]);
        std::process::exit(0);
    });
    loop {
        if last_scan.elapsed() >= Duration::from_secs(5) {
            if !watching {
                watching = watcher
                    .as_mut()
                    .is_some_and(|w| w.watch(&root, RecursiveMode::Recursive).is_ok());
            }
            online = scanner.scan(&root).is_ok();
            if !online {
                watching = false;
            }
            last_scan = Instant::now();
        }
        for path in rx
            .try_iter()
            .flatten()
            .collect::<std::collections::HashSet<_>>()
        {
            if path.is_file() && scanner.read(&path).is_err() {
                scanner.errors += 1;
            }
        }
        while let Ok((stream, _)) = listener.accept() {
            stream.set_read_timeout(Some(Duration::from_millis(100)))?;
            let mut line = String::new();
            if io::BufReader::new(stream.take(262144))
                .read_line(&mut line)
                .is_ok()
            {
                if let Ok(c) = serde_json::from_str::<Client>(&line) {
                    clients.insert(c.client, (Instant::now(), c.session));
                }
            }
        }
        clients.retain(|_, (seen, _)| seen.elapsed() < Duration::from_secs(10));
        let mut opencode: Vec<_> = clients.values().filter_map(|(_, s)| s.clone()).collect();
        opencode.sort_by(|a, b| a.id.cmp(&b.id).then(b.at.cmp(&a.at)));
        opencode.dedup_by(|a, b| a.id == b.id);
        let mut codex = if online { scanner.sessions() } else { vec![] };
        retries.apply(&logs, &scanner, &mut codex);
        for session in codex.iter_mut().chain(opencode.iter_mut()) {
            let cwd = session.cwd.clone();
            session.cwd = projects
                .entry(cwd.clone())
                .or_insert_with(|| {
                    let path = Path::new(&cwd);
                    path.ancestors()
                        .find(|p| p.join(".git").exists())
                        .unwrap_or(path)
                        .to_string_lossy()
                        .into_owned()
                })
                .clone();
        }
        let frame = Snapshot {
            version: 2,
            user: user.clone(),
            codex,
            opencode,
            errors: scanner.errors,
            clients: clients.len(),
            codex_online: online,
        };
        let bytes = serde_json::to_vec(&frame)?;
        if bytes != previous || sent.elapsed() >= Duration::from_secs(3) {
            let mut out = io::stdout().lock();
            out.write_all(&bytes)?;
            out.write_all(b"\n")?;
            out.flush()?;
            previous = bytes;
            sent = Instant::now();
        }
        thread::sleep(Duration::from_millis(200));
    }
}
