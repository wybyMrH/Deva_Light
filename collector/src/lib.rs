//! Metadata-only snapshots shared by the Linux collector and Windows fallback.
mod children;
#[cfg(target_os = "linux")]
pub mod retries;
pub use children::SubagentRef;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub fn now() -> u64 {
    millis(SystemTime::now())
}
fn millis(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Phase {
    Retrying,
    Working,
    Question,
    Permission,
    Done,
    Interrupted,
    Error,
}
impl Phase {
    pub fn terminal(&self) -> bool {
        matches!(self, Self::Done | Self::Interrupted | Self::Error)
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Session {
    pub id: String,
    pub cwd: String,
    pub phase: Phase,
    pub at: u64,
    #[serde(default)]
    pub tool: Option<String>,
    #[serde(default)]
    pub quiet: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subagents: Vec<SubagentRef>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct Snapshot {
    pub version: u8,
    pub user: String,
    pub codex: Vec<Session>,
    pub opencode: Vec<Session>,
    pub errors: u64,
    pub clients: usize,
    pub codex_online: bool,
}
#[derive(Default)]
struct Cursor {
    offset: u64,
    modified: u64,
    id: String,
    cwd: String,
    ignore: bool,
    turn: String,
    started: u64,
}
#[derive(Default)]
pub struct Scanner {
    children: children::Children,
    files: HashMap<PathBuf, Cursor>,
    latest: HashMap<String, (u64, String, Session)>,
    // An asynchronous question acknowledges delivery before the user replies.
    // A normal tool result belongs only to its own call.
    questions: HashMap<String, Option<String>>,
    pub errors: u64,
}
impl Scanner {
    pub fn scan(&mut self, root: &Path) -> io::Result<()> {
        let mut paths = vec![];
        collect(root, 0, &mut paths)?;
        paths.sort();
        self.files.retain(|p, _| paths.binary_search(p).is_ok());
        for path in paths {
            if self.read(&path).is_err() {
                self.errors += 1;
            }
        }
        // Keep a high-water mark for split files. Forget a session only once all
        // of its segments have disappeared.
        let live: std::collections::HashSet<_> = self.files.values().map(|c| &c.id).collect();
        self.latest.retain(|id, _| live.contains(id));
        self.errors += self.children.reconcile(&self.latest);
        self.questions.retain(|id, _| live.contains(id));
        Ok(())
    }
    pub fn read(&mut self, path: &Path) -> io::Result<()> {
        if !rollout(path) {
            return Ok(());
        }
        let meta = fs::metadata(path)?;
        let modified = millis(meta.modified()?);
        if !self.files.contains_key(path) && now().saturating_sub(modified) > 86_400_000 {
            return Ok(());
        }
        let cursor = self.files.entry(path.into()).or_default();
        if cursor.offset == meta.len() && cursor.modified == modified {
            return Ok(());
        }
        if meta.len() <= cursor.offset {
            *cursor = Cursor::default();
        }
        cursor.modified = modified;
        let mut reader = BufReader::new(File::open(path)?);
        reader.seek(SeekFrom::Start(cursor.offset))?;
        let mut buf = Vec::new();
        loop {
            buf.clear();
            const LIMIT: u64 = 16 * 1024 * 1024;
            let bytes = std::io::Read::take(&mut reader, LIMIT).read_until(b'\n', &mut buf)?;
            if bytes as u64 == LIMIT && buf.last() != Some(&b'\n') {
                // Bound memory even for embedded images or giant tool outputs.
                let tail = reader.skip_until(b'\n')?;
                if tail == 0 {
                    break;
                }
                cursor.offset += (bytes + tail) as u64;
                self.errors += 1;
                continue;
            }
            if buf.last() != Some(&b'\n') {
                break;
            }
            cursor.offset += bytes as u64;
            if cursor.ignore {
                continue;
            }
            let Ok(record) =
                serde_json::from_slice::<Value>(buf.strip_prefix(&[239, 187, 191]).unwrap_or(&buf))
            else {
                self.errors += 1;
                continue;
            };
            let p = &record["payload"];
            if record["type"] == "session_meta" {
                cursor.ignore = p["thread_source"] == "guardian_review"
                    || p.pointer("/source/subagent/other")
                        .is_some_and(|v| v == "guardian");
                cursor.id = p["id"]
                    .as_str()
                    .or_else(|| p["session_id"].as_str())
                    .unwrap_or_default()
                    .into();
                if !cursor.ignore {
                    self.children.metadata(&cursor.id, p);
                }
                cursor.cwd = p["cwd"].as_str().unwrap_or_default().into();
                continue;
            }
            if cursor.id.is_empty() || cursor.cwd.is_empty() {
                continue;
            }
            let at = record["timestamp"]
                .as_str()
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|t| t.timestamp_millis().max(0) as u64)
                .unwrap_or(modified);
            self.children.record(&cursor.id, p, at);
            let kind = p["type"].as_str().unwrap_or_default();
            let turn = p["turn_id"].as_str().unwrap_or(&cursor.turn).to_string();
            let prev = self.latest.get(&cursor.id);
            if kind == "task_started" {
                cursor.started = at;
                cursor.turn = turn.clone();
            }
            let mut start = cursor.started;
            if let Some((old_start, old_turn, s)) = prev {
                if kind != "task_started"
                    && !turn.is_empty()
                    && !old_turn.is_empty()
                    && turn != *old_turn
                {
                    continue;
                }
                if kind != "task_started" && !turn.is_empty() && turn == *old_turn {
                    start = *old_start
                }
                if start < *old_start || (start == *old_start && (at < s.at || s.phase.terminal()))
                {
                    continue;
                }
            }
            let call = p["call_id"].as_str().unwrap_or_default();
            let mut tool = None;
            let phase = match kind {
                "task_started" | "user_message" | "exec_command_begin" | "exec_command_end" => {
                    Phase::Working
                }
                "retry" | "retrying" | "reconnecting" | "stream_retry" | "stream_error"
                | "retry_error" | "connection_error" | "error"
                    if record["type"] == "event_msg"
                        && p["will_retry"] != false
                        && p["willRetry"] != false
                        && (matches!(
                            kind,
                            "retry" | "retrying" | "reconnecting" | "stream_retry"
                        ) || p["will_retry"] == true
                            || p["willRetry"] == true
                            || p["message"].as_str().is_some_and(|m| {
                                m.to_ascii_lowercase().starts_with("reconnecting")
                            })) =>
                {
                    if self.questions.contains_key(&cursor.id)
                        || prev.is_some_and(|(_, _, s)| {
                            matches!(s.phase, Phase::Question | Phase::Permission)
                        })
                    {
                        continue;
                    }
                    Phase::Retrying
                }
                "stream_error" | "retry_error" | "connection_error"
                    if p["will_retry"] == false || p["willRetry"] == false =>
                {
                    Phase::Error
                }
                "agent_message" | "agent_reasoning" | "function_call" | "custom_tool_call"
                | "token_count"
                    if prev.is_some_and(|(_, _, s)| {
                        matches!(s.phase, Phase::Working | Phase::Retrying)
                    }) && p["questions"].as_array().is_none_or(|q| q.is_empty())
                        && !matches!(
                            p["name"].as_str(),
                            Some("request_user_input" | "request_user_input_async")
                        ) =>
                {
                    Phase::Working
                }
                "task_complete" => Phase::Done,
                "turn_aborted"
                    if matches!(
                        p["reason"].as_str(),
                        Some("interrupted" | "cancelled" | "canceled")
                    ) =>
                {
                    Phase::Interrupted
                }
                "turn_aborted" | "error" => Phase::Error,
                "permission_request"
                | "approval_request"
                | "approval_requested"
                | "tool_approval_request"
                | "permission_requested" => Phase::Permission,
                "user_input_request" | "input_request" | "waiting_for_user" => Phase::Question,
                "agent_message" if p["questions"].as_array().is_some_and(|q| !q.is_empty()) => {
                    self.questions.entry(cursor.id.clone()).or_insert(None);
                    Phase::Question
                }
                "message" if p["role"] == "user" && self.questions.contains_key(&cursor.id) => {
                    Phase::Working
                }
                "verified_answer" | "permission_granted" | "approval_response" => Phase::Working,
                "function_call" | "custom_tool_call"
                    if matches!(
                        p["name"].as_str(),
                        Some("request_user_input" | "request_user_input_async")
                    ) =>
                {
                    self.questions.insert(
                        cursor.id.clone(),
                        (p["name"] == "request_user_input").then(|| call.to_string()),
                    );
                    Phase::Question
                }
                "function_call_output" | "custom_tool_call_output" => {
                    if let Some(expected) = self.questions.get(&cursor.id) {
                        if expected.as_deref() != Some(call) {
                            continue;
                        }
                    }
                    Phase::Working
                }
                "item_completed" => {
                    let Some((_, _, s)) = prev else { continue };
                    if matches!(
                        p["item"]["type"].as_str(),
                        Some("CommandExecution" | "FileChange" | "WebSearch" | "McpToolCall")
                    ) {
                        tool = p["item"]["type"].as_str().map(str::to_owned)
                    }
                    if matches!(s.phase, Phase::Question | Phase::Permission) {
                        continue;
                    }
                    if s.phase == Phase::Retrying {
                        Phase::Working
                    } else {
                        s.phase.clone()
                    }
                }
                _ => continue,
            };
            if phase.terminal()
                || matches!(
                    kind,
                    "task_started"
                        | "user_message"
                        | "verified_answer"
                        | "message"
                        | "function_call_output"
                        | "custom_tool_call_output"
                )
            {
                self.questions.remove(&cursor.id);
            } else if phase == Phase::Working && self.questions.contains_key(&cursor.id) {
                continue;
            }
            let session = Session {
                id: cursor.id.clone(),
                cwd: cursor.cwd.clone(),
                phase,
                at,
                tool,
                quiet: false,
                subagents: vec![],
            };
            self.latest
                .insert(cursor.id.clone(), (start, turn, session));
        }
        self.errors += self.children.reconcile(&self.latest);
        Ok(())
    }
    pub fn sessions(&self) -> Vec<Session> {
        let mut result: Vec<_> = self
            .latest
            .values()
            .filter(|(_, _, s)| !self.children.contains(&s.id))
            .filter(|(_, _, s)| !s.phase.terminal() || now().saturating_sub(s.at) < 60_000)
            .map(|(_, _, s)| s.clone())
            .collect();
        self.children.attach(&mut result, &self.latest);
        result.sort_by(|a, b| a.id.cmp(&b.id));
        result
    }
}
fn rollout(p: &Path) -> bool {
    p.file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.starts_with("rollout-") && s.ends_with(".jsonl"))
}
fn collect(path: &Path, depth: u8, out: &mut Vec<PathBuf>) -> io::Result<()> {
    for entry in fs::read_dir(path)? {
        let e = entry?;
        let ty = e.file_type()?;
        if depth < 3 && ty.is_dir() {
            collect(&e.path(), depth + 1, out)?
        } else if ty.is_file() && rollout(&e.path()) {
            out.push(e.path())
        }
    }
    Ok(())
}
