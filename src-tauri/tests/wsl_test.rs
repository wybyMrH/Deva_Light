use deva_collector::{Phase, Session, Snapshot};
use deva_light::{aggregator::StateAggregator, types::Status};
use std::collections::HashMap;

#[test]
fn project_merges_tools_but_not_distros_and_handles_reconnect() {
    let a = StateAggregator::new();
    let s = Session {
        id: "same".into(),
        cwd: "/home/test/project".into(),
        at: 1,
        phase: Phase::Working,
        tool: None,
        quiet: false,
        subagents: vec![],
    };
    let mut f = Snapshot {
        version: 1,
        user: "test".into(),
        codex: vec![s.clone()],
        opencode: vec![s],
        clients: 1,
        errors: 0,
        codex_online: true,
    };
    let mut prev = HashMap::new();
    a.sync_wsl("Ubuntu", &f, false, true, &mut prev);
    assert_eq!(a.get_lights().len(), 1);
    assert_eq!(a.get_lights()[0].sessions.len(), 2);
    f.opencode[0].phase = Phase::Retrying;
    a.sync_wsl("Ubuntu", &f, false, false, &mut prev);
    assert_eq!(a.get_lights()[0].status, Status::Working);
    assert!(a.get_lights()[0]
        .sessions
        .iter()
        .any(|s| s.observation.as_ref().unwrap().retrying));
    f.opencode[0].phase = Phase::Question;
    f.codex[0].phase = Phase::Error;
    a.sync_wsl("Ubuntu", &f, false, false, &mut prev);
    assert_eq!(a.get_lights()[0].status, Status::Waiting);
    let pending = || {
        a.get_lights()[0]
            .sessions
            .iter()
            .find_map(|s| s.pending_action.clone())
            .unwrap()
    };
    let original = pending();
    f.opencode[0].subagents.push(deva_collector::SubagentRef {
        id: "child".into(),
        parent_id: "same".into(),
        name: "helper".into(),
        started_at_ms: 2,
    });
    a.sync_wsl("Ubuntu", &f, false, false, &mut prev);
    assert_eq!(pending(), original);
    f.opencode[0].at = 3;
    a.sync_wsl("Ubuntu", &f, false, false, &mut prev);
    assert_ne!(pending().action_id, original.action_id);
    assert_eq!(pending().created_at_ms, 3);
    a.sync_wsl("Debian", &f, false, true, &mut HashMap::new());
    assert_eq!(a.get_lights().len(), 2);
    let off = Snapshot {
        version: 1,
        user: "test".into(),
        codex: vec![],
        opencode: vec![],
        clients: 0,
        errors: 0,
        codex_online: false,
    };
    a.sync_wsl("Ubuntu", &off, true, true, &mut prev);
    assert!(a.get_lights()[0].sessions.iter().all(|s| s
        .observation
        .as_ref()
        .unwrap()
        .disconnected));
    f.codex[0].phase = Phase::Working;
    f.opencode[0].phase = Phase::Interrupted;
    a.sync_wsl("Ubuntu", &f, false, true, &mut prev);
    assert_eq!(a.get_lights()[0].sessions.len(), 1);
    assert_eq!(a.get_lights()[0].status, Status::Working);
    f.codex[0].phase = Phase::Done;
    a.sync_wsl("Ubuntu", &f, false, false, &mut prev);
    assert_eq!(a.get_lights()[0].status, Status::Done);
    a.confirm_session("wsl/Ubuntu/test/codex/same");
    a.sync_wsl("Ubuntu", &f, false, false, &mut prev);
    assert_eq!(a.get_lights().len(), 1);
}
