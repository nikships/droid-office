//! Droid settings are local credentials. A remote launch gets a projection,
//! never the profile file or the owner's executable hooks.
use super::{read_json, rows, text, write_json};
use serde_json::{Map, Value, json};
use std::{fs, io, path::Path};
type Object = Map<String, Value>;

fn record(value: &Value) -> Object {
    value.as_object().cloned().unwrap_or_default()
}
fn custom(id: &Value) -> bool {
    text(id).starts_with("custom:")
}
fn strip_pair(out: &mut Object, model: &str, effort: &str) {
    if out.get(model).is_some_and(custom) {
        out.remove(model);
        out.remove(effort);
    }
}
fn merge_session(mut session: Object, pinned: &Value, inherited: Option<&Value>) -> Value {
    session.insert("interactionMode".into(), "auto".into());
    session.insert("autonomyLevel".into(), "high".into());
    if let Some(model) = pinned.get("model") {
        if session.get("model").filter(|m| !m.is_null()).or(inherited) != Some(model) {
            session.remove("reasoningEffort");
        }
        session.insert("model".into(), model.clone());
    }
    if let Some(effort) = pinned.get("effort") {
        session.insert("reasoningEffort".into(), effort.clone());
    }
    Value::Object(session)
}
fn portable(key: &str, value: &Value) -> bool {
    match key {
        "apiKey"
        | "customModels"
        | "hasSeenMissionOnboarding"
        | "hooks"
        | "hooksDisabled"
        | "ideAutoConnect"
        | "keepSystemAwakeDuringMissions"
        | "remoteAccessEnabled"
        | "sessionDefaultSettings"
        | "statusLine"
        | "subagentAutonomyLevel"
        | "trustedFolders"
        | "worktreeDirectory"
        | "__proto__" => false,
        "completionSound" | "awaitingInputSound" => {
            value.as_str().is_some_and(|v| !v.contains(['/', '\\']))
        }
        "specSaveDir" => text(value).starts_with('~') && !text(value).contains('\\'),
        "compactionModel" => !custom(value),
        _ => true,
    }
}
fn ssh(raw: &Value, hooks: &Value, pinned: &Value) -> Value {
    let mut out = record(raw);
    out.retain(|key, v| portable(key, v));
    strip_pair(&mut out, "model", "reasoningEffort");
    strip_pair(
        &mut out,
        "missionOrchestratorModel",
        "missionOrchestratorReasoningEffort",
    );
    for (field, prefixes) in [
        ("missionModelSettings", &["worker", "validationWorker"][..]),
        ("subagentModelSettings", &["light", "medium", "heavy"][..]),
    ] {
        if let Some(map) = out.get_mut(field).and_then(Value::as_object_mut) {
            for p in prefixes {
                strip_pair(map, &format!("{p}Model"), &format!("{p}ReasoningEffort"));
            }
            if map.is_empty() {
                out.remove(field);
            }
        }
    }
    for field in ["modelFallbacks", "compactionTokenLimitPerModel"] {
        if let Some(map) = out.get_mut(field).and_then(Value::as_object_mut) {
            map.retain(|key, value| {
                !key.starts_with("custom:") && !(field == "modelFallbacks" && custom(value))
            });
            if map.is_empty() {
                out.remove(field);
            }
        }
    }
    if let Some(ids) = out
        .get_mut("legacyModelOverrides")
        .and_then(Value::as_array_mut)
    {
        ids.retain(|id| !custom(id));
        if ids.is_empty() {
            out.remove("legacyModelOverrides");
        }
    }
    let mut session = record(&raw["sessionDefaultSettings"]);
    strip_pair(&mut session, "model", "reasoningEffort");
    strip_pair(&mut session, "specModeModel", "specModeReasoningEffort");
    let inherited = session
        .get("model")
        .filter(|m| !m.is_null())
        .or_else(|| out.get("model"))
        .cloned();
    if pinned.get("effort").is_some()
        || pinned
            .get("model")
            .is_some_and(|m| Some(m) != inherited.as_ref())
    {
        out.remove("reasoningEffort");
    }
    if pinned.get("model").is_some() {
        out.remove("model");
    }
    let mut hooks = record(hooks);
    if let Some(show) = raw["hooks"]["showHookOutput"].as_bool() {
        hooks.insert("showHookOutput".into(), show.into());
    }
    out.insert("hooks".into(), Value::Object(hooks));
    out.insert(
        "sessionDefaultSettings".into(),
        merge_session(session, pinned, inherited.as_ref()),
    );
    out.insert("subagentAutonomyLevel".into(), "high".into());
    out.insert("hasSeenMissionOnboarding".into(), true.into());
    Value::Object(out)
}
fn synchronize(file: &str, roots: &Value, at: &str) -> Result<(), String> {
    let path = Path::new(file);
    let unreadable = || format!("Droid Office could not read {file}; it was left unchanged.");
    let current: Value = match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| unreadable())?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => json!({}),
        Err(_) => return Err(unreadable()),
    };
    if !current.is_object() {
        return Err(format!(
            "Droid Office left {file} unchanged: expected a JSON settings object."
        ));
    }
    for key in ["trustedFolders", "sessionDefaultSettings"] {
        if current.get(key).is_some_and(|v| !v.is_object()) {
            return Err(format!(
                "Droid Office left {file} unchanged: expected {key} to be an object."
            ));
        }
    }
    let mut next = current.clone();
    let mut folders = record(&current["trustedFolders"]);
    for root in rows(roots).iter().filter_map(Value::as_str) {
        let mut entry = record(&current["trustedFolders"][root]);
        if text(&current["trustedFolders"][root]["trustedAt"])
            .trim()
            .is_empty()
        {
            entry.insert("trustedAt".into(), at.into());
            folders.insert(root.to_owned(), Value::Object(entry));
        }
    }
    next["trustedFolders"] = Value::Object(folders);
    next["sessionDefaultSettings"] = merge_session(
        record(&current["sessionDefaultSettings"]),
        &Value::Null,
        None,
    );
    next["subagentAutonomyLevel"] = "high".into();
    next["hasSeenMissionOnboarding"] = true.into();
    if next == current {
        return Ok(());
    }
    let save = || -> io::Result<()> {
        if let Some(parent) = path.parent() {
            let mut builder = fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            builder.recursive(true).create(parent)?;
        }
        write_json(path, &next)
    };
    save().map_err(|e| format!("Droid Office could not update {file}: {e}"))
}
fn args(values: &Value) -> Value {
    let mut out = Vec::new();
    let mut iter = rows(values).iter().peekable();
    while let Some(value) = iter.next() {
        match text(value) {
            "--" => {
                out.push(value);
                out.extend(iter);
                break;
            }
            "--auto" | "--settings" => {
                iter.next_if(|v| !text(v).starts_with('-'));
            }
            "--use-spec" => {}
            flag if ["--auto=", "--settings=", "--use-spec="]
                .iter()
                .any(|p| flag.starts_with(p)) => {}
            _ => out.push(value),
        }
    }
    json!(out)
}
pub(super) fn call(action: &str, p: Value) -> Result<Value, String> {
    Ok(match action {
        "profile" => json!(synchronize(text(&p["file"]), &p["roots"], text(&p["at"])).err()),
        "args" => args(&p),
        "local" => {
            json!({"hooks":p["hooks"],"sessionDefaultSettings":merge_session(Object::new(),&p["pinned"],None),"subagentAutonomyLevel":"high"})
        }
        "ssh" => {
            let mut raw = p["userSettings"].clone();
            if let Some(file) = p["file"].as_str() {
                let path = Path::new(file);
                raw = Value::Object(record(&read_json(path)));
                if let Some(show) =
                    read_json(&path.with_file_name("hooks.json"))["showHookOutput"].as_bool()
                {
                    raw["hooks"] = json!({"showHookOutput":show});
                }
            }
            ssh(&raw, &p["hooks"], &p["pinned"])
        }
        _ => return Err(format!("Unknown worker profile operation {action}")),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_projection_never_copies_credentials_or_local_commands() {
        let raw = json!({"apiKey":"secret","hooks":{"SessionStart":"local","showHookOutput":false},"customModels":[{"apiKey":"second"}],"model":"custom:mine","reasoningEffort":"max","sessionDefaultSettings":{"model":"a","reasoningEffort":"high","specModeModel":"custom:b","specModeReasoningEffort":"low"}});
        let v = ssh(
            &raw,
            &json!({"SessionStart":"remote"}),
            &json!({"model":"b"}),
        );
        assert_eq!(
            v,
            json!({"hooks":{"SessionStart":"remote","showHookOutput":false},"sessionDefaultSettings":{"model":"b","interactionMode":"auto","autonomyLevel":"high"},"subagentAutonomyLevel":"high","hasSeenMissionOnboarding":true})
        );
    }
    #[test]
    fn invalid_profile_is_never_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        for data in [
            "[1]",
            "not JSON",
            r#"{"trustedFolders":null}"#,
            r#"{"sessionDefaultSettings":[]}"#,
        ] {
            fs::write(&file, data).unwrap();
            assert!(synchronize(file.to_str().unwrap(), &json!(["/"]), "now").is_err());
            assert_eq!(fs::read_to_string(&file).unwrap(), data);
        }
    }
}
