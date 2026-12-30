//! Local Codex names can arrive independently of rollout events.
use crate::aggregator::StateAggregator;
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::time::Duration;

#[derive(Deserialize)]
struct IndexEntry {
    id: String,
    thread_name: String,
}

pub(crate) fn refresh(
    home: &Path,
    ids: &HashSet<&str>,
    aggregator: &StateAggregator,
) -> HashSet<String> {
    let mut names = HashMap::new();
    if let Ok(index) = File::open(home.join("session_index.jsonl")) {
        for line in BufReader::new(index).lines().map_while(Result::ok) {
            let Ok(entry) = serde_json::from_str::<IndexEntry>(line.trim_start_matches('\u{feff}'))
            else {
                continue;
            };
            // Append-only index. Later entries supersede earlier names.
            if ids.contains(entry.id.as_str()) && !entry.thread_name.trim().is_empty() {
                names.insert(entry.id, entry.thread_name);
            }
        }
    }
    let indexed = names.keys().cloned().collect();
    if ids.len() > names.len() {
        fill_missing(home, ids, &mut names);
    }
    for (id, name) in names {
        aggregator.set_codex_title(&id, name);
    }
    indexed
}

fn fill_missing(home: &Path, ids: &HashSet<&str>, names: &mut HashMap<String, String>) {
    let Ok(entries) = fs::read_dir(home) else {
        return;
    };
    let Some((_, path)) = entries
        .flatten()
        .filter_map(|entry| {
            let filename = entry.file_name();
            let version = filename
                .to_str()?
                .strip_prefix("state_")?
                .strip_suffix(".sqlite")?
                .parse::<u32>()
                .ok()?;
            Some((version, entry.path()))
        })
        .max_by_key(|(version, _)| *version)
    else {
        return;
    };
    let Ok(db) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return;
    };
    // Do not stall status polling while Codex writes its database. The column
    // named "title" can contain the entire first prompt. Only read "name".
    if db.busy_timeout(Duration::ZERO).is_err() {
        return;
    }
    let Ok(mut query) = db.prepare("SELECT name FROM threads WHERE id=?1") else {
        return;
    };
    for &id in ids {
        if names.contains_key(id) {
            continue;
        }
        if let Ok(name) = query.query_row([id], |row| row.get::<_, String>(0)) {
            if !name.trim().is_empty() {
                names.insert(id.to_owned(), name);
            }
        }
    }
}
