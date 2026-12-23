//! Worker policy and durable state. Live PTYs, callbacks and timers stay with the host.
mod capacity;
mod dispatch;
mod orchestrator;
mod persistence;
mod profile;
mod queue;
mod remote;
mod submissions;
mod team;
mod turns;

use serde_json::{Value, json};
use std::{fs, io::Write, path::Path};

pub enum Workers {
    Remote(Box<remote::Remote>),
    Team(Box<team::Team>),
    Capacity(capacity::Capacity),
    Store(persistence::Store),
    Orchestrator(orchestrator::Orchestrator),
    Submissions(submissions::Submissions),
    Profile,
    Turns,
}

impl Workers {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(match text(&init["kind"]) {
            "remote" => Self::Remote(Box::new(remote::Remote::new(init)?)),
            "team" => Self::Team(Box::new(team::Team::new(init))),
            "capacity" => Self::Capacity(capacity::Capacity::new(init)),
            "store" => Self::Store(persistence::Store::new(init)),
            "orchestrator" => Self::Orchestrator(orchestrator::Orchestrator::new(init)),
            "submissions" => Self::Submissions(submissions::Submissions::new(init)),
            "profile" => Self::Profile,
            "turns" => Self::Turns,
            other => return Err(format!("unknown worker engine: {other}")),
        })
    }
    pub fn call(&mut self, action: &str, payload: Value) -> Result<Value, String> {
        match self {
            Self::Submissions(state) => state.call(action, payload),
            Self::Orchestrator(state) => state.call(action, payload),
            Self::Remote(state) => state.call(action, payload),
            Self::Team(state) => state.call(action, payload),
            Self::Capacity(state) => state.call(action, payload),
            Self::Store(state) => state.call(action, payload),
            Self::Profile => profile::call(action, payload),
            Self::Turns => turns::call(action, payload),
        }
    }
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn select(v: &Value, keys: &[&str]) -> Value {
    let mut obj = json!({});
    for &key in keys {
        if !v[key].is_null() {
            obj[key] = v[key].clone();
        }
    }
    obj
}
fn read_json(path: &Path) -> Value {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}
// Keep the last complete snapshot when the disk fills up. The file contains hook tokens.
fn write_json(path: &Path, data: &Value) -> std::io::Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
    {
        // serde_json emits many small writes. Buffer a snapshot before its
        // atomic rename, and propagate any failure flushing the final block.
        let mut output = std::io::BufWriter::new(&mut tmp);
        serde_json::to_writer_pretty(&mut output, data)?;
        writeln!(output)?;
        output.flush()?;
    }
    tmp.persist(path)?;
    Ok(())
}
