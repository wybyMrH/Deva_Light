#![cfg(target_os = "linux")]

use deva_collector::{Phase, Snapshot};
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::unix::net::UnixStream,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

#[test]
fn plugin_registration_and_six_concurrent_sessions() {
    let home = std::env::temp_dir().join(format!(
        "deva-test-{}-{}",
        std::process::id(),
        deva_collector::now()
    ));
    let cli = home.join(".config/opencode/cli.json");
    let root = home.join(".codex/sessions");
    fs::create_dir_all(cli.parent().unwrap()).unwrap();
    fs::create_dir_all(&root).unwrap();
    let original = json!({"plugins":["another",{"package":"other"}],"session":{"sidebar":"hide"}});
    fs::write(&cli, original.to_string()).unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_deva-collector"));
    cmd.env("HOME", &home).env_remove("CODEX_HOME");
    for _ in 0..2 {
        let status = Command::new(env!("CARGO_BIN_EXE_deva-collector"))
            .env("HOME", &home)
            .arg("--install")
            .status()
            .unwrap();
        assert!(status.success());
        let data: Value = serde_json::from_slice(&fs::read(&cli).unwrap()).unwrap();
        assert_eq!(data["plugins"].as_array().unwrap().len(), 3);
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let frame: Snapshot = serde_json::from_str(&line).unwrap();
            if tx.send(frame).is_err() {
                break;
            }
        }
    });
    let timeout = Duration::from_secs(7);
    assert!(rx.recv_timeout(timeout).unwrap().codex_online);
    for i in 0..3 {
        let mut stream =
            UnixStream::connect(home.join(".local/share/deva-light/events.sock")).unwrap();
        writeln!(stream,"{}",json!({"client":i,"session":{"id":i.to_string(),"cwd":"/work","phase":"Permission","at":1}})).unwrap();
        fs::write(
            root.join(format!("rollout-{i}.jsonl")),
            format!(
                "{}\n{}\n",
                json!({"type":"session_meta","payload":{"id":i.to_string(),"cwd":"/work"}}),
                json!({"type":"event_msg","payload":{"type":"task_started"}})
            ),
        )
        .unwrap();
    }
    let deadline = std::time::Instant::now() + timeout;
    loop {
        let frame = rx
            .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
            .unwrap();
        if frame.codex.len() == 3 && frame.opencode.len() == 3 {
            assert!(frame.opencode.iter().all(|s| s.phase == Phase::Permission));
            assert!(frame.codex.iter().all(|s| s.phase == Phase::Working));
            break;
        }
    }
    drop(child.stdin.take());
    assert!(child.wait().unwrap().success());
    assert!(cmd.arg("--uninstall").status().unwrap().success());
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&cli).unwrap()).unwrap(),
        original
    );
    fs::remove_dir_all(home).unwrap();
}
