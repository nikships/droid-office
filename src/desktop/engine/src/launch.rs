//! Worker launch plans and private worker configuration. The host supplies
//! live session/PTY callbacks and the shared dashboard's prompt templates.
mod command;
mod seating;
mod settings;
mod ssh;
mod workspace;
use crate::building::process::{run, run_input};
use serde_json::{Value as V, json};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};
type Res<T> = Result<T, String>;
fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn field<'a>(v: &'a V, k: &str) -> &'a str {
    s(&v[k])
}
fn rows(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn values(v: &V) -> impl Iterator<Item = &str> {
    rows(v).iter().filter_map(V::as_str)
}
fn err(e: std::io::Error) -> String {
    e.to_string()
}
fn random<const N: usize>() -> Res<String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<Vec<_>>()
        .concat())
}
fn quote(v: &str) -> String {
    format!("'{}'", v.replace('\'', "'\\''"))
}
fn write(file: &Path, data: &str) -> Res<()> {
    let mut tmp =
        tempfile::NamedTempFile::new_in(file.parent().ok_or("missing directory")?).map_err(err)?;
    tmp.write_all(data.as_bytes()).map_err(err)?;
    tmp.persist(file).map_err(|e| err(e.error))?;
    Ok(())
}
fn safe_id(id: &str) -> Res<&str> {
    if id.is_empty()
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err("Invalid worker ID".into());
    }
    Ok(id)
}
pub struct Launch {
    settings: settings::Settings,
}
impl Launch {
    pub fn new(init: V) -> Res<Self> {
        Ok(Self {
            settings: settings::Settings::new(init)?,
        })
    }
    pub fn call(&mut self, action: &str, p: V) -> Res<V> {
        let (area, op) = action.split_once('.').ok_or("missing launch action")?;
        match area {
            "settings" => self.settings.call(op, p),
            "command" => command::call(op, &p),
            "ssh" => ssh::call(op, &p),
            "seat" => seating::call(op, &p),
            "workspace" => workspace::call(op, &p),
            _ => Err(format!("unknown launch action {action}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_worktree_edits_on_cleanup() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        fs::write(home.join("notes"), "keep").unwrap();
        let mut launch = Launch::new(V::Null).unwrap();
        launch.call("workspace.clear", json!(home)).unwrap();
        assert_eq!(fs::read_to_string(home.join("notes")).unwrap(), "keep");
    }
    #[test]
    fn agent_paths_and_setup_arguments_remain_single_shell_words() {
        let mut launch = Launch::new(V::Null).unwrap();
        let arg = "it's $(false)";
        let plan=launch.call("command.spawn",json!({"shell":"/bin/bash","commandPath":"/tmp/bin here","file":"/tmp/bin here","args":[arg],"script":"/tmp/setup","plan":"/tmp/plan"})).unwrap();
        assert!(plan["settingUp"] == true);
        if !cfg!(windows) {
            assert!(
                rows(&plan["args"])
                    .last()
                    .unwrap()
                    .as_str()
                    .unwrap()
                    .ends_with(&format!("'{}' {}", "/tmp/bin here", quote(arg)))
            )
        }
    }
    #[test]
    fn preserved_names_are_avoided_before_permitting_an_inactive_name() {
        let mut launch = Launch::new(V::Null).unwrap();
        let mut request = json!({"names":["A","B","C"],"here":["A 🐚"],"all":["B"]});
        assert_eq!(
            launch.call("seat.plan", request.clone()).unwrap()["name"],
            "C"
        );
        request["live"] = json!(["C"]);
        assert_eq!(launch.call("seat.plan", request).unwrap()["name"], "B");
    }
}
