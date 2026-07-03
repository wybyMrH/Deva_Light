use crate::aggregator::StateAggregator;
use crate::logging::log_info;
use crate::monitoring::is_monitoring_paused;
use crate::types::{Status, Tool};
#[cfg(target_os = "windows")]
use crate::wsl_paths::{windows_wsl_claude_projects_dirs, windows_wsl_claude_sessions_dirs};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, SystemTime};

const POLL_INTERVAL: Duration = Duration::from_secs(3);
const TRANSCRIPT_RECENT_AFTER: Duration = Duration::from_secs(10 * 60);
const TRANSCRIPT_TAIL_LINES: usize = 200;

#[derive(Debug, Clone, Deserialize)]
struct ClaudeSessionFile {
    pid: i32,
    #[serde(rename = "sessionId")]
    session_id: String,
    cwd: String,
}

#[derive(Debug, Clone)]
struct TrackedSession {
    session_id: String,
    pid: i32,
    file_name: String,
    process_domain: ProcessDomain,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ProcessDomain {
    Local,
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    Wsl(Option<String>),
}

#[derive(Debug, Clone)]
struct ClaudeSessionDir {
    path: PathBuf,
    process_domain: ProcessDomain,
}

#[derive(Debug, Clone)]
struct ScannedClaudeSession {
    file_name: String,
    session: ClaudeSessionFile,
    process_domain: ProcessDomain,
}

#[derive(Debug, Clone)]
pub(crate) struct ClaudeTranscriptEntry {
    session_id: String,
    cwd: PathBuf,
    status: Status,
    last_activity_at: SystemTime,
}

pub fn start_claude_watcher(aggregator: Arc<StateAggregator>) {
    thread::Builder::new()
        .name("ai-light-claude-watcher".to_string())
        .spawn(move || run_claude_watcher(aggregator))
        .expect("failed to spawn claude watcher thread");
}

fn run_claude_watcher(aggregator: Arc<StateAggregator>) {
    let mut tracked: HashMap<String, TrackedSession> = HashMap::new();
    let mut previous_session_files: HashMap<String, String> = HashMap::new();

    log_info(
        "claude_watcher",
        format!(
            "scanning Claude sessions at {}",
            claude_sessions_dirs()
                .into_iter()
                .map(|dir| dir.path.display().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        ),
    );

    loop {
        if is_monitoring_paused() {
            thread::sleep(POLL_INTERVAL);
            continue;
        }

        if let Ok(entries) = scan_session_files(&claude_sessions_dirs()) {
            let mut seen_file_names: HashMap<String, bool> = HashMap::new();
            let mut current_session_files: HashMap<String, String> = HashMap::new();

            for entry in &entries {
                let file_name = &entry.file_name;
                let session = &entry.session;
                seen_file_names.insert(file_name.clone(), true);
                current_session_files.insert(session.session_id.clone(), file_name.clone());

                if let Some(current_status) = aggregator.session_status(&session.session_id) {
                    if current_status == Status::Working && !is_session_process_alive(entry) {
                        log_info(
                            "claude_watcher",
                            format!(
                                "Claude session {} (pid={}) process ended; marking Done",
                                session.session_id, session.pid
                            ),
                        );
                        aggregator.update_session_status(&session.session_id, Status::Done);
                    }

                    if let Some(existing) = tracked.get_mut(&session.session_id) {
                        existing.pid = session.pid;
                        existing.file_name = file_name.clone();
                        existing.process_domain = entry.process_domain.clone();
                    }
                    continue;
                }

                if tracked.contains_key(&session.session_id) {
                    if let Some(existing) = tracked.get_mut(&session.session_id) {
                        existing.pid = session.pid;
                        existing.file_name = file_name.clone();
                        existing.process_domain = entry.process_domain.clone();
                    }
                    if aggregator.session_status(&session.session_id).is_none()
                        && is_session_process_alive(entry)
                    {
                        log_info(
                            "claude_watcher",
                            format!(
                                "re-restored Claude session {} (pid={}) at {}",
                                session.session_id, session.pid, session.cwd
                            ),
                        );
                        let cwd = PathBuf::from(&session.cwd);
                        aggregator.add_session(
                            session.session_id.clone(),
                            Tool::ClaudeCode,
                            &cwd,
                            Status::Working,
                        );
                    }
                    continue;
                }

                // New session not tracked by hooks or us
                if is_session_process_alive(entry) {
                    log_info(
                        "claude_watcher",
                        format!(
                            "restored Claude session {} (pid={}) at {}",
                            session.session_id, session.pid, session.cwd
                        ),
                    );
                    let cwd = PathBuf::from(&session.cwd);
                    aggregator.add_session(
                        session.session_id.clone(),
                        Tool::ClaudeCode,
                        &cwd,
                        Status::Working,
                    );
                    tracked.insert(
                        session.session_id.clone(),
                        TrackedSession {
                            session_id: session.session_id.clone(),
                            pid: session.pid,
                            file_name: file_name.clone(),
                            process_domain: entry.process_domain.clone(),
                        },
                    );
                }
            }

            for session_id in previous_session_files.keys() {
                if current_session_files.contains_key(session_id) {
                    continue;
                }

                if aggregator.session_status(session_id) == Some(Status::Working) {
                    log_info(
                        "claude_watcher",
                        format!("Claude session {session_id} file removed; marking Done"),
                    );
                    aggregator.update_session_status(session_id, Status::Done);
                }
            }

            previous_session_files = current_session_files;

            // Handle dead sessions: file removed or process dead
            let dead_ids: Vec<String> = tracked
                .iter()
                .filter(|(_id, session)| {
                    // Session file removed → ended cleanly
                    if !seen_file_names.contains_key(&session.file_name) {
                        return true;
                    }
                    // Process no longer alive
                    !is_process_alive_with_domain(session.pid, &session.process_domain)
                })
                .map(|(id, _)| id.clone())
                .collect();

            for session_id in dead_ids {
                if let Some(session) = tracked.remove(&session_id) {
                    log_info(
                        "claude_watcher",
                        format!(
                            "Claude session {} (pid={}) terminated",
                            session.session_id, session.pid
                        ),
                    );
                    // Only mark Done if hooks haven't already handled it
                    if let Some(current) = aggregator.session_status(&session_id) {
                        if current != Status::Done {
                            aggregator.update_session_status(&session_id, Status::Done);
                        }
                    }
                }
            }
        }

        apply_recent_transcripts(&aggregator);

        thread::sleep(POLL_INTERVAL);
    }
}

fn claude_sessions_dir() -> PathBuf {
    home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".claude")
        .join("sessions")
}

fn claude_projects_dir() -> PathBuf {
    home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".claude")
        .join("projects")
}

fn claude_sessions_dirs() -> Vec<ClaudeSessionDir> {
    #[cfg(not(target_os = "windows"))]
    let dirs = vec![ClaudeSessionDir {
        path: claude_sessions_dir(),
        process_domain: ProcessDomain::Local,
    }];

    #[cfg(target_os = "windows")]
    let mut dirs = vec![ClaudeSessionDir {
        path: claude_sessions_dir(),
        process_domain: ProcessDomain::Local,
    }];

    #[cfg(target_os = "windows")]
    for path in windows_wsl_claude_sessions_dirs() {
        if !dirs.iter().any(|existing| existing.path == path) {
            dirs.push(ClaudeSessionDir {
                process_domain: ProcessDomain::Wsl(wsl_distro_from_windows_path(&path)),
                path,
            });
        }
    }

    dirs
}

fn claude_projects_dirs() -> Vec<PathBuf> {
    #[cfg(not(target_os = "windows"))]
    let dirs = vec![claude_projects_dir()];

    #[cfg(target_os = "windows")]
    let mut dirs = vec![claude_projects_dir()];

    #[cfg(target_os = "windows")]
    for path in windows_wsl_claude_projects_dirs() {
        if !dirs.iter().any(|existing| existing == &path) {
            dirs.push(path);
        }
    }

    dirs
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

pub(crate) fn live_claude_session_ids() -> HashSet<String> {
    let Ok(entries) = scan_session_files(&claude_sessions_dirs()) else {
        return recent_claude_transcript_session_ids();
    };

    let mut ids: HashSet<String> = entries
        .into_iter()
        .filter(|entry| is_session_process_alive(entry))
        .map(|entry| entry.session.session_id)
        .collect();
    ids.extend(recent_claude_transcript_session_ids());
    ids
}

/// Claude sessions seen on disk with their working directory, for proactive
/// discovery when the watcher poll or hooks haven't registered a new session.
pub(crate) fn discover_claude_sessions() -> Vec<(String, PathBuf)> {
    let Ok(entries) = scan_session_files(&claude_sessions_dirs()) else {
        return discover_claude_transcripts();
    };

    let mut discovered: Vec<(String, PathBuf)> = entries
        .into_iter()
        .filter(|entry| is_session_process_alive(entry))
        .map(|entry| (entry.session.session_id, PathBuf::from(&entry.session.cwd)))
        .collect();

    let mut seen: HashSet<String> = discovered
        .iter()
        .map(|(session_id, _cwd)| session_id.clone())
        .collect();
    for (session_id, cwd) in discover_claude_transcripts() {
        if seen.insert(session_id.clone()) {
            discovered.push((session_id, cwd));
        }
    }
    discovered
}

pub(crate) fn claude_session_process_alive(session_id: &str) -> Option<bool> {
    let Ok(entries) = scan_session_files(&claude_sessions_dirs()) else {
        return None;
    };

    entries
        .into_iter()
        .find(|entry| entry.session.session_id == session_id)
        .map(|entry| is_session_process_alive(&entry))
}

fn scan_session_files(
    dirs: &[ClaudeSessionDir],
) -> Result<Vec<ScannedClaudeSession>, std::io::Error> {
    let mut results = Vec::new();

    for dir in dirs {
        if !dir.path.exists() {
            continue;
        }

        for entry in fs::read_dir(&dir.path)? {
            let entry = entry?;
            let path = entry.path();

            if path.extension().is_none_or(|ext| ext != "json") {
                continue;
            }

            let file_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();

            let content = match fs::read_to_string(&path) {
                Ok(c) => c,
                Err(_) => continue,
            };

            let session: ClaudeSessionFile = match serde_json::from_str(&content) {
                Ok(s) => s,
                Err(_) => continue,
            };

            results.push(ScannedClaudeSession {
                file_name,
                session,
                process_domain: dir.process_domain.clone(),
            });
        }
    }

    Ok(results)
}

fn apply_recent_transcripts(aggregator: &StateAggregator) {
    let mut entries = scan_claude_transcripts(&claude_projects_dirs(), TRANSCRIPT_RECENT_AFTER);
    entries.sort_by_key(|entry| entry.last_activity_at);

    for entry in entries {
        match aggregator.session_status(&entry.session_id) {
            Some(Status::Error) => continue,
            Some(current) => {
                if current != entry.status {
                    log_info(
                        "claude_watcher",
                        format!(
                            "Claude transcript {} inferred {:?}",
                            entry.session_id, entry.status
                        ),
                    );
                    aggregator.update_session_status(&entry.session_id, entry.status);
                }
            }
            None => {
                if entry.status == Status::Done {
                    continue;
                }

                log_info(
                    "claude_watcher",
                    format!(
                        "restored recent Claude transcript {} at {} as {:?}",
                        entry.session_id,
                        entry.cwd.display(),
                        entry.status
                    ),
                );
                aggregator.add_session(
                    entry.session_id.clone(),
                    Tool::ClaudeCode,
                    &entry.cwd,
                    entry.status,
                );
            }
        }
    }
}

fn recent_claude_transcript_session_ids() -> HashSet<String> {
    scan_claude_transcripts(&claude_projects_dirs(), TRANSCRIPT_RECENT_AFTER)
        .into_iter()
        .filter(|entry| entry.status != Status::Done)
        .map(|entry| entry.session_id)
        .collect()
}

fn discover_claude_transcripts() -> Vec<(String, PathBuf)> {
    scan_claude_transcripts(&claude_projects_dirs(), TRANSCRIPT_RECENT_AFTER)
        .into_iter()
        .filter(|entry| entry.status != Status::Done)
        .map(|entry| (entry.session_id, entry.cwd))
        .collect()
}

fn scan_claude_transcripts(dirs: &[PathBuf], recent_after: Duration) -> Vec<ClaudeTranscriptEntry> {
    let mut results = Vec::new();

    for projects_dir in dirs {
        if !projects_dir.exists() {
            continue;
        }

        let Ok(project_entries) = fs::read_dir(projects_dir) else {
            continue;
        };

        for project_entry in project_entries.flatten() {
            let project_path = project_entry.path();
            if !project_path.is_dir() {
                continue;
            }

            let Ok(session_entries) = fs::read_dir(&project_path) else {
                continue;
            };

            for session_entry in session_entries.flatten() {
                let path = session_entry.path();
                if path.extension().is_none_or(|ext| ext != "jsonl") {
                    continue;
                }

                let Ok(metadata) = session_entry.metadata() else {
                    continue;
                };
                let Ok(modified) = metadata.modified() else {
                    continue;
                };
                if !is_recent_time(modified, recent_after) {
                    continue;
                }

                if let Some(entry) = parse_claude_transcript(&path, modified) {
                    results.push(entry);
                }
            }
        }
    }

    results
}

fn parse_claude_transcript(
    path: &Path,
    last_activity_at: SystemTime,
) -> Option<ClaudeTranscriptEntry> {
    let content = fs::read_to_string(path).ok()?;
    parse_claude_transcript_content(
        &content,
        path.file_stem().and_then(|name| name.to_str()),
        last_activity_at,
    )
}

fn parse_claude_transcript_content(
    content: &str,
    fallback_session_id: Option<&str>,
    last_activity_at: SystemTime,
) -> Option<ClaudeTranscriptEntry> {
    let mut session_id = fallback_session_id
        .filter(|value| !value.is_empty())
        .map(ToString::to_string);
    let mut cwd = None;
    let mut status = None;

    for line in content
        .lines()
        .rev()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .take(TRANSCRIPT_TAIL_LINES)
    {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };

        if session_id.is_none() {
            session_id = extract_json_string(&value, &["sessionId", "session_id"]);
        }
        if cwd.is_none() {
            cwd = extract_json_string(&value, &["cwd"]).map(PathBuf::from);
        }
        if status.is_none() {
            status = status_from_transcript_value(&value);
        }

        if session_id.is_some() && cwd.is_some() && status.is_some() {
            break;
        }
    }

    Some(ClaudeTranscriptEntry {
        session_id: session_id?,
        cwd: cwd?,
        status: status.unwrap_or(Status::Working),
        last_activity_at,
    })
}

fn status_from_transcript_value(value: &Value) -> Option<Status> {
    match extract_json_string(value, &["type"]).as_deref() {
        Some("queue-operation") => Some(Status::Working),
        Some("system")
            if extract_json_string(value, &["subtype"]).as_deref() == Some("stop_hook_summary") =>
        {
            Some(Status::Done)
        }
        Some("assistant") => assistant_transcript_status(value),
        Some("user") => user_transcript_status(value),
        Some("last-prompt") => Some(Status::Done),
        _ => {
            let message = value.get("message")?;
            match extract_json_string(message, &["role"]).as_deref() {
                Some("assistant") => assistant_transcript_status(value),
                Some("user") => user_transcript_status(value),
                _ => None,
            }
        }
    }
}

fn assistant_transcript_status(value: &Value) -> Option<Status> {
    let message = value.get("message").unwrap_or(value);

    if message_content_has_type(message, "tool_use") {
        return Some(Status::Waiting);
    }

    match extract_json_string(message, &["stop_reason"]).as_deref() {
        Some("tool_use") => Some(Status::Waiting),
        Some("end_turn") | Some("stop_sequence") => Some(Status::Done),
        Some(_) => Some(Status::Working),
        None => None,
    }
}

fn user_transcript_status(value: &Value) -> Option<Status> {
    let message = value.get("message").unwrap_or(value);

    if message_content_has_type(message, "tool_result")
        || value.get("toolUseResult").is_some()
        || value.get("toolDenialKind").is_some()
    {
        return Some(Status::Working);
    }

    if message_content_has_type(message, "text") {
        return Some(Status::Working);
    }

    None
}

fn message_content_has_type(message: &Value, item_type: &str) -> bool {
    message
        .get("content")
        .and_then(Value::as_array)
        .is_some_and(|items| {
            items
                .iter()
                .any(|item| extract_json_string(item, &["type"]).as_deref() == Some(item_type))
        })
}

fn extract_json_string(value: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| {
        value
            .get(*key)
            .and_then(Value::as_str)
            .map(ToString::to_string)
    })
}

fn is_recent_time(time: SystemTime, window: Duration) -> bool {
    time.elapsed()
        .map(|elapsed| elapsed < window)
        .unwrap_or(false)
}

fn is_session_process_alive(entry: &ScannedClaudeSession) -> bool {
    is_process_alive_with_domain(entry.session.pid, &entry.process_domain)
}

fn is_process_alive_with_domain(pid: i32, process_domain: &ProcessDomain) -> bool {
    match process_domain {
        ProcessDomain::Local => is_process_alive(pid),
        ProcessDomain::Wsl(distro) => {
            is_wsl_process_alive(pid, distro.as_deref()).unwrap_or_else(|| is_process_alive(pid))
        }
    }
}

#[cfg(target_os = "windows")]
fn is_wsl_process_alive(pid: i32, distro: Option<&str>) -> Option<bool> {
    if pid <= 0 {
        return Some(false);
    }

    let mut command = std::process::Command::new("wsl.exe");
    if let Some(distro) = distro.filter(|value| !value.is_empty()) {
        command.args(["-d", distro]);
    }
    let output = command
        .args(["-e", "sh", "-lc", &format!("kill -0 {pid} 2>/dev/null")])
        .status()
        .ok()?;

    Some(output.success())
}

#[cfg(not(target_os = "windows"))]
fn is_wsl_process_alive(pid: i32, _distro: Option<&str>) -> Option<bool> {
    Some(is_process_alive(pid))
}

#[allow(dead_code)]
fn wsl_distro_from_windows_path(path: &Path) -> Option<String> {
    let normalized = path.to_string_lossy().replace('\\', "/");
    for prefix in ["//wsl.localhost/", "//wsl$/"] {
        if let Some(rest) = normalized.strip_prefix(prefix) {
            return rest
                .split('/')
                .next()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToString::to_string);
        }
    }
    None
}

fn is_process_alive(pid: i32) -> bool {
    if pid <= 0 {
        return false;
    }

    #[cfg(unix)]
    {
        unsafe { libc::kill(pid, 0) == 0 }
    }

    #[cfg(windows)]
    {
        const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

        #[link(name = "kernel32")]
        extern "system" {
            fn OpenProcess(
                dwDesiredAccess: u32,
                bInheritHandle: i32,
                dwProcessId: u32,
            ) -> *mut std::ffi::c_void;
            fn CloseHandle(hObject: *mut std::ffi::c_void) -> i32;
        }

        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid as u32) };

        if handle.is_null() {
            return false;
        }

        unsafe { CloseHandle(handle) };
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::UNIX_EPOCH;

    #[test]
    fn transcript_tool_use_infers_waiting() {
        let value = serde_json::json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [{
                    "type": "tool_use",
                    "name": "Bash",
                    "input": {"command": "npm test"}
                }],
                "stop_reason": "tool_use"
            }
        });

        assert_eq!(status_from_transcript_value(&value), Some(Status::Waiting));
    }

    #[test]
    fn transcript_stop_hook_summary_infers_done() {
        let value = serde_json::json!({
            "type": "system",
            "subtype": "stop_hook_summary",
            "sessionId": "s1",
            "cwd": "/tmp/demo"
        });

        assert_eq!(status_from_transcript_value(&value), Some(Status::Done));
    }

    #[test]
    fn parses_latest_transcript_status_from_tail() {
        let content = r#"
{"type":"user","message":{"role":"user","content":[{"type":"text","text":"fix it"}]},"sessionId":"s1","cwd":"/tmp/demo"}
{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","name":"Bash","input":{"command":"npm test"}}],"stop_reason":"tool_use"},"sessionId":"s1","cwd":"/tmp/demo"}
"#;

        let entry = parse_claude_transcript_content(content, None, UNIX_EPOCH).unwrap();

        assert_eq!(entry.session_id, "s1");
        assert_eq!(entry.cwd, PathBuf::from("/tmp/demo"));
        assert_eq!(entry.status, Status::Waiting);
    }

    #[test]
    fn parses_wsl_distro_from_windows_unc_path() {
        assert_eq!(
            wsl_distro_from_windows_path(Path::new(
                r"\\wsl.localhost\Ubuntu\home\me\.claude\sessions"
            ))
            .as_deref(),
            Some("Ubuntu")
        );
    }
}
