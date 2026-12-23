//! First-run setup, bundled skills and subagent preferences. Each office owns
//! its own state. CLI work is dispatched via asynchronous engine jobs.
use regex::Regex;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::LazyLock,
};

mod install;
mod skills;
pub use install::Download;
mod cli;
mod controller;
mod signin;
mod subagents;

pub struct Setup {
    config: Value,
    download: Option<install::Install>,
    workspace: Option<tempfile::TempDir>,
    state: Value,
}

impl Setup {
    pub fn new(config: Value) -> Result<Self, String> {
        if matches!(
            config["mode"].as_str(),
            Some("skills" | "subagents" | "setup")
        ) && config["dataDir"].as_str().is_none()
        {
            return Err("Missing setup data directory".into());
        }
        let mut service = Self {
            config,
            download: None,
            workspace: None,
            state: json!({}),
        };
        match service.config["mode"].as_str() {
            Some("setup") => service.restore_setup(),
            Some("skills") => service.restore_skills()?,
            Some("subagents") => service.restore_subagents(),
            _ => {}
        }
        Ok(service)
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match action.split('.').next() {
            Some("cli") => cli::call(action, p),
            Some("signin") => self.signin(action, p),
            Some("setup") => self.lifecycle(action, p),
            Some("install") => self.install(action, p),
            Some("skills") => self.skills(action, p),
            Some("subagents") => self.subagents(action, p),
            _ => Err(format!("Unknown setup action: {action}")),
        }
    }
    fn data(&self, name: &str) -> PathBuf {
        Path::new(self.config["dataDir"].as_str().expect("dataDir")).join(name)
    }
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn remove(v: &mut Value, key: &str) {
    if let Some(obj) = v.as_object_mut() {
        obj.remove(key);
    }
}
fn load(file: &Path) -> Value {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null)
}
fn save(file: &Path, state: &Value) -> io::Result<()> {
    let dir = file.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&serde_json::to_vec_pretty(state)?)?;
    tmp.persist(file)?;
    Ok(())
}
fn metadata(state: &mut Value, raw: &Value) {
    if !text(&raw["by"]).is_empty() {
        state["by"] = raw["by"].clone();
        state["at"] = if raw["at"].is_number() {
            raw["at"].clone()
        } else {
            json!(0)
        };
    }
}
static SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\s\p{Cc}\p{Cf}]+").unwrap());
fn valid_model(v: &Value) -> bool {
    let id = text(v);
    !id.is_empty() && id.encode_utf16().count() <= 256 && !SPACE.is_match(id)
}
