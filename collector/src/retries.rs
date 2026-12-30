//! Codex Remote WSL reports stream retries in its tracing database even when
//! the rollout has no corresponding event. Read only fresh, scoped warnings.
use crate::{now, Phase, Scanner, Session};
use rusqlite::{Connection, OpenFlags};
use std::{collections::HashMap, path::Path, time::Duration};

#[derive(Default)]
pub struct RetryLog {
    checked: u64,
    cursor: i64,
    warnings: HashMap<String, (String, u64, u64)>,
}

impl RetryLog {
    pub fn apply(&mut self, path: &Path, scanner: &Scanner, sessions: &mut [Session]) {
        let time = now();
        if time.saturating_sub(self.checked) >= 1000 && !sessions.is_empty() {
            self.checked = time;
            if path.is_file() {
                // Optional source. A locked database or a schema change must
                // never prevent the normal JSONL and OpenCode snapshots.
                let _ = self.poll(path, time);
            }
        }
        self.warnings.retain(|_, (_, _, until)| *until > time);
        for session in sessions {
            let Some((turn, at, _)) = self.warnings.get(&session.id) else {
                continue;
            };
            if session.phase == Phase::Working
                && session.at <= *at
                && scanner
                    .latest
                    .get(&session.id)
                    .is_some_and(|(_, current, _)| current == turn)
            {
                session.phase = Phase::Retrying;
            }
        }
    }

    fn poll(&mut self, path: &Path, time: u64) -> rusqlite::Result<()> {
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        db.busy_timeout(Duration::from_millis(15))?;
        let end: i64 = db.query_row("SELECT coalesce(max(id),0) FROM logs", [], |r| r.get(0))?;
        if end < self.cursor {
            self.cursor = 0;
            self.warnings.clear();
        }
        if end == self.cursor {
            return Ok(());
        }
        // Bound the first scan. Exclude prompts, tool results and unrelated log lines.
        let mut query = db.prepare("SELECT thread_id, ts*1000+ts_nanos/1000000,
            substr(feedback_log_body, instr(feedback_log_body,'waiting to retry turn_id=')+length('waiting to retry turn_id='),36),
            substr(feedback_log_body, instr(feedback_log_body,'retry_delay=')+length('retry_delay='),12)
            FROM logs WHERE id > ? AND id <= ? AND level='WARN' AND thread_id IS NOT NULL
            AND target='codex_core::responses_retry'
            AND instr(feedback_log_body,'waiting to retry turn_id=')>0 ORDER BY id")?;
        let mut rows = query.query([self.cursor.max(end - 8192), end])?;
        while let Some(row) = rows.next()? {
            let at: u64 = row.get(1)?;
            let delay: String = row.get(3)?;
            let seconds = delay
                .split_once('s')
                .and_then(|(s, _)| s.parse::<f64>().ok())
                .unwrap_or(5.);
            let until = at.saturating_add((seconds.clamp(0., 300.) * 1000.) as u64 + 15000);
            if at <= time + 1000 && until > time {
                self.warnings.insert(row.get(0)?, (row.get(2)?, at, until));
            }
        }
        self.cursor = end;
        Ok(())
    }
}
