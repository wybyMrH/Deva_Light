use deva_collector::{Phase, Scanner};
use serde_json::json;
use std::{fs, io::Write, path::PathBuf};

struct Fixture(PathBuf);
impl Fixture {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
            "deva-{name}-{}-{}",
            std::process::id(),
            deva_collector::now()
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn write(&self, segment: &str, line: &str) {
        fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.0.join(format!("rollout-{segment}.jsonl")))
            .unwrap()
            .write_all(line.as_bytes())
            .unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn event(t: u32, kind: &str, turn: &str) -> String {
    format!(
        "{}\n",
        json!({"timestamp":format!("2026-01-01T00:00:{t:02}Z"),"type":"event_msg","payload":{"type":kind,"turn_id":turn}})
    )
}
const META: &str =
    "{\"type\":\"session_meta\",\"payload\":{\"session_id\":\"same\",\"cwd\":\"/work\"}}\n";

#[test]
fn late_segment_cannot_close_or_resurrect_another_turn() {
    let dir = Fixture::new("segments");
    let mut scanner = Scanner::default();
    dir.write("a", &format!("{META}{}", event(1, "task_started", "first")));
    dir.write(
        "b",
        &format!("{META}{}", event(2, "task_started", "second")),
    );
    scanner.scan(&dir.0).unwrap();
    dir.write("a", &event(3, "task_complete", "first"));
    scanner.scan(&dir.0).unwrap();
    assert_eq!(scanner.sessions().len(), 1);
    assert_eq!(scanner.sessions()[0].phase, Phase::Working);
    fs::remove_file(dir.0.join("rollout-a.jsonl")).unwrap();
    scanner.scan(&dir.0).unwrap();
    assert_eq!(scanner.sessions().len(), 1);
    dir.write("b", &event(4, "task_complete", "second"));
    dir.write("b", &event(5, "item_completed", "second"));
    scanner.scan(&dir.0).unwrap();
    assert!(scanner.sessions().is_empty());
    dir.write("b", &event(6, "task_started", "third"));
    scanner.scan(&dir.0).unwrap();
    assert_eq!(scanner.sessions()[0].phase, Phase::Working);
}
#[test]
fn partial_lines_errors_truncation_and_guardian() {
    let dir = Fixture::new("partial");
    let mut scanner = Scanner::default();
    dir.write("a", META);
    dir.write("a", "bad json\n{\"payload\":{\"type\":\"task_started\"}}");
    dir.write("b","{\"type\":\"session_meta\",\"payload\":{\"thread_source\":\"guardian_review\",\"id\":\"internal\",\"cwd\":\"/work\"}}\n");
    dir.write("b", &event(2, "task_started", "b"));
    scanner.scan(&dir.0).unwrap();
    assert!(scanner.sessions().is_empty());
    dir.write("a", "\n");
    scanner.scan(&dir.0).unwrap();
    assert_eq!(scanner.errors, 1);
    assert_eq!(scanner.sessions().len(), 1);
    fs::write(dir.0.join("rollout-a.jsonl"), "").unwrap();
    scanner.scan(&dir.0).unwrap();
    assert!(scanner.sessions().is_empty());
}
#[test]
fn waiting_interrupted_and_metadata_only() {
    let dir = Fixture::new("waiting");
    let mut scanner = Scanner::default();
    dir.write("a", META);
    for (payload, expected) in [
        (json!({"type":"task_started"}), Phase::Working),
        (
            json!({"type":"function_call","name":"create_goal"}),
            Phase::Working,
        ),
        (
            json!({"type":"function_call","name":"request_user_input","call_id":"x"}),
            Phase::Question,
        ),
        (
            json!({"type":"item_completed","item":{"type":"CommandExecution","output":"PRIVATE"}}),
            Phase::Question,
        ),
        (
            json!({"type":"function_call_output","call_id":"y"}),
            Phase::Question,
        ),
        (
            json!({"type":"function_call_output","call_id":"x"}),
            Phase::Working,
        ),
        (json!({"type":"permission_request"}), Phase::Permission),
        (
            json!({"type":"turn_aborted","reason":"interrupted"}),
            Phase::Interrupted,
        ),
    ] {
        dir.write("a", &format!("{}\n", json!({"payload":payload})));
        scanner.scan(&dir.0).unwrap();
        let sessions = scanner.sessions();
        assert_eq!(sessions[0].phase, expected);
        assert!(!serde_json::to_string(&sessions)
            .unwrap()
            .contains("PRIVATE"));
    }
}

#[test]
fn async_acknowledgement_does_not_answer_question() {
    let dir = Fixture::new("async");
    let mut scanner = Scanner::default();
    dir.write("a", META);
    for (payload, phase) in [
        (json!({"type":"task_started"}), Phase::Working),
        (
            json!({"type":"function_call","name":"request_user_input_async","call_id":"q"}),
            Phase::Question,
        ),
        (
            json!({"type":"function_call_output","call_id":"q"}),
            Phase::Question,
        ),
        (json!({"type":"message","role":"user"}), Phase::Working),
    ] {
        dir.write("a", &format!("{}\n", json!({"payload":payload})));
        scanner.scan(&dir.0).unwrap();
        assert_eq!(scanner.sessions()[0].phase, phase);
    }
}

#[test]
fn subagents_are_scoped_deduplicated_and_silent() {
    let d = Fixture::new("children");
    let mut scanner = Scanner::default();
    d.write("a", META);
    d.write("a", &event(1, "task_started", "one"));
    d.write("a",&format!("{}\n",json!({"timestamp":"2026-01-01T00:00:02Z","payload":{"type":"collab_agent_spawn_end","new_thread_id":"child","new_agent_nickname":"Atlas","prompt":"PRIVATE"}})));
    for (id, parent, t) in [
        ("child", "same", 3),
        ("nested", "child", 4),
        ("orphan", "missing", 5),
    ] {
        d.write(id,&format!("{}\n{}",json!({"type":"session_meta","payload":{"id":id,"cwd":"/work","source":{"subagent":{"thread_spawn":{"parent_thread_id":parent,"agent_role":"explorer"}}}}}),event(t,"task_started",id)));
    }
    scanner.scan(&d.0).unwrap();
    let list = scanner.sessions();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].subagents.len(), 2);
    assert_eq!(list[0].subagents[0].name, "Atlas");
    assert!(!serde_json::to_string(&list).unwrap().contains("PRIVATE"));
    d.write("nested", &event(6, "turn_aborted", "nested"));
    scanner.scan(&d.0).unwrap();
    assert_eq!(scanner.sessions()[0].subagents.len(), 1);
    d.write("a",&format!("{}\n",json!({"timestamp":"2026-01-01T00:00:07Z","payload":{"type":"sub_agent_activity","agent_thread_id":"child","kind":"completed"}})));
    scanner.scan(&d.0).unwrap();
    assert_eq!(scanner.sessions()[0].phase, Phase::Working);
    assert!(scanner.sessions()[0].subagents.is_empty());
    d.write("a", &event(8, "task_complete", "one"));
    d.write("a", &event(9, "task_started", "next"));
    scanner.scan(&d.0).unwrap();
    assert!(scanner.sessions()[0].subagents.is_empty());
}

#[test]
fn reconnect_is_nonterminal_and_does_not_mask_failure() {
    let root = Fixture::new("reconnect");
    let mut scanner = Scanner::default();
    root.write("a", META);
    root.write("a", &event(1, "task_started", "t"));
    root.write("a", &event(2, "reconnecting", "t"));
    scanner.scan(&root.0).unwrap();
    assert_eq!(scanner.sessions()[0].phase, Phase::Retrying);
    root.write("a", &event(3, "agent_message", "t"));
    scanner.scan(&root.0).unwrap();
    assert_eq!(scanner.sessions()[0].phase, Phase::Working);
    root.write("a",r#"{"type":"event_msg","payload":{"type":"error","message":"Reconnecting... 3/5","turn_id":"t"}}
"#);
    scanner.scan(&root.0).unwrap();
    assert_eq!(scanner.sessions()[0].phase, Phase::Retrying);
    root.write(
        "a",
        r#"{"type":"event_msg","payload":{"type":"error","will_retry":false,"turn_id":"t"}}
"#,
    );
    scanner.scan(&root.0).unwrap();
    assert_eq!(scanner.sessions()[0].phase, Phase::Error);
}

#[cfg(target_os = "linux")]
#[test]
fn codex_log_retry_requires_matching_turn_and_expires_on_progress() {
    let root = Fixture::new("retrylog");
    let mut scanner = Scanner::default();
    let turn = "00000000-0000-0000-0000-000000000001";
    root.write("a", META);
    root.write("a", &event(1, "task_started", turn));
    scanner.scan(&root.0).unwrap();
    let path = root.0.join("logs_2.sqlite");
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("CREATE TABLE logs(id INTEGER PRIMARY KEY,ts INTEGER,ts_nanos INTEGER,level TEXT,target TEXT,thread_id TEXT,feedback_log_body TEXT)").unwrap();
    let check = |prefix: &str, value: &str, at: u64| {
        db.execute(
            "INSERT INTO logs VALUES(NULL,?,?, 'WARN','codex_core::responses_retry','same',?)",
            rusqlite::params![
                at / 1000,
                at % 1000 * 1000000,
                format!("{prefix} turn_id={value} error=Connection failed retry_delay=5s")
            ],
        )
        .unwrap();
        let mut rows = scanner.sessions();
        deva_collector::retries::RetryLog::default().apply(&path, &scanner, &mut rows);
        rows[0].phase.clone()
    };
    assert_eq!(
        check("waiting to retry", "wrong", deva_collector::now()),
        Phase::Working
    );
    assert_eq!(
        check("waiting to retry", turn, deva_collector::now() - 60000),
        Phase::Working
    );
    assert_eq!(
        check("waiting to retry", turn, deva_collector::now() - 1000),
        Phase::Retrying
    );
    db.execute("DELETE FROM logs", []).unwrap();
    assert_eq!(
        check(
            "retrying response stream",
            turn,
            deva_collector::now() - 30000
        ),
        Phase::Retrying
    );
    root.write(
        "a",
        "{\"type\":\"event_msg\",\"payload\":{\"type\":\"agent_message\"}}\n",
    );
    scanner.scan(&root.0).unwrap();
    let mut rows = scanner.sessions();
    deva_collector::retries::RetryLog::default().apply(&path, &scanner, &mut rows);
    assert_eq!(rows[0].phase, Phase::Working);
}
