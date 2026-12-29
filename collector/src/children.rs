//! Thread relationships are independent of rollout filenames and scan order.
use crate::{now, Session};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubagentRef {
    pub id: String,
    pub parent_id: String,
    pub name: String,
    pub started_at_ms: u64,
}

#[derive(Default)]
struct Thread {
    parent: String,
    nickname: String,
    role: String,
    start: u64,
    stop: u64,
    seen: u64,
    orphan_reported: bool,
}
#[derive(Default)]
pub(crate) struct Children(HashMap<String, Thread>);
impl Children {
    pub fn contains(&self, id: &str) -> bool {
        self.0.contains_key(id)
    }
    fn link(&mut self, id: &str, parent: &str, info: &Value) {
        if id.is_empty() || id == parent {
            return;
        }
        let entry = self.0.entry(id.into()).or_default();
        if entry.seen == 0 {
            entry.seen = now()
        }
        if !parent.is_empty() && entry.parent.is_empty() {
            entry.parent = parent.into();
        }
        for (field, value) in [
            ("agent_nickname", &mut entry.nickname),
            ("agent_role", &mut entry.role),
        ] {
            if let Some(text) = info[field]
                .as_str()
                .or_else(|| info[format!("new_{field}")].as_str())
            {
                *value = text.trim().chars().take(64).collect()
            }
        }
    }
    pub fn metadata(&mut self, id: &str, p: &Value) {
        let spawn = &p["source"]["subagent"]["thread_spawn"];
        if p["thread_source"] != "subagent" && spawn.is_null() {
            return;
        }
        let parent = spawn["parent_thread_id"]
            .as_str()
            .or_else(|| p["parent_thread_id"].as_str())
            .unwrap_or_default();
        self.link(id, parent, p);
        if !spawn.is_null() {
            self.link(id, parent, spawn)
        }
    }
    pub fn record(&mut self, owner: &str, p: &Value, at: u64) {
        let kind = p["type"].as_str().unwrap_or_default();
        match kind {
            "collab_agent_spawn_end" => {
                if let Some(id) = p["new_thread_id"].as_str() {
                    self.link(id, p["sender_thread_id"].as_str().unwrap_or(owner), p);
                    self.activity(id, at, true);
                }
            }
            "sub_agent_activity" | "subagent_activity" => {
                if let Some(id) = p["agent_thread_id"].as_str() {
                    if !self.contains(id) {
                        self.link(id, owner, p)
                    }
                    let time = p["occurred_at_ms"]
                        .as_u64()
                        .filter(|t| *t > 0)
                        .unwrap_or(at);
                    match p["kind"].as_str() {
                        Some("started" | "Started") => self.activity(id, time, true),
                        Some("completed" | "interrupted" | "Completed" | "Interrupted") => {
                            self.activity(id, time, false)
                        }
                        _ => {}
                    }
                }
            }
            "collab_close_end" | "collab_agent_close_end" => {
                if let Some(id) = p["receiver_thread_id"].as_str() {
                    self.activity(id, at, false)
                }
            }
            _ => {}
        }
    }
    fn activity(&mut self, id: &str, at: u64, started: bool) {
        if let Some(child) = self.0.get_mut(id) {
            if started {
                child.start = child.start.max(at)
            } else {
                child.stop = child.stop.max(at)
            }
        }
    }
    pub fn reconcile(&mut self, latest: &HashMap<String, (u64, String, Session)>) -> u64 {
        let mut errors = 0;
        let time = now();
        for (id, node) in &mut self.0 {
            if let Some((start, _, s)) = latest.get(id) {
                node.start = node.start.max(*start);
                if s.phase.terminal() {
                    node.stop = node.stop.max(s.at)
                }
            }
            if (node.parent.is_empty() || !latest.contains_key(&node.parent))
                && !node.orphan_reported
                && time.saturating_sub(node.seen) >= 10_000
            {
                node.orphan_reported = true;
                errors += 1;
            }
        }
        self.0.retain(|id, node| {
            latest.contains_key(id)
                || latest.contains_key(&node.parent)
                || time.saturating_sub(node.seen) < 10_000
        });
        errors
    }
    pub fn attach(&self, roots: &mut [Session], latest: &HashMap<String, (u64, String, Session)>) {
        for (id, node) in &self.0 {
            if node.start <= node.stop {
                continue;
            }
            let mut parent = &node.parent;
            let mut depth = 0;
            while let Some(ancestor) = self.0.get(parent) {
                if ancestor.stop >= node.start || depth >= 32 {
                    break;
                }
                parent = &ancestor.parent;
                depth += 1;
            }
            let Some((start, _, root)) = latest.get(parent) else {
                continue;
            };
            if node.start < *start || root.phase.terminal() {
                continue;
            }
            if let Some(session) = roots.iter_mut().find(|s| s.id == *parent) {
                session.subagents.push(SubagentRef {
                    id: id.clone(),
                    parent_id: node.parent.clone(),
                    name: if node.nickname.is_empty() {
                        node.role.clone()
                    } else {
                        node.nickname.clone()
                    },
                    started_at_ms: node.start,
                });
            }
        }
        for s in roots {
            s.subagents
                .sort_by(|a, b| (a.started_at_ms, &a.id).cmp(&(b.started_at_ms, &b.id)));
        }
    }
}
