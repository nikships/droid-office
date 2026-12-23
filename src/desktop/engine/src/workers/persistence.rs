use super::{Value, json, read_json, rows, select, text, write_json};
use regex::Regex;
use std::{collections::HashSet, path::PathBuf, sync::LazyLock};

pub struct Store {
    config: Value,
    path: PathBuf,
    retired: Vec<Value>,
    loaded: Value,
}

impl Store {
    pub fn new(config: Value) -> Self {
        let path = PathBuf::from(text(&config["dataDir"])).join("workers.json");
        Self {
            config,
            path,
            retired: vec![],
            loaded: Value::Null,
        }
    }

    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            "save" => {
                if p["closing"] == true && p["onShutdown"] != true {
                    return Ok(Value::Null);
                }
                let mut records: Vec<_> = rows(&p["workers"])
                    .iter()
                    .filter(|w| w["info"]["remote"].is_null() || w["info"]["remote"] == false)
                    .map(|w| snapshot(w, p["stopping"] == true))
                    .collect();
                records.extend_from_slice(&self.retired);
                // The live workers survive a full or unavailable state volume.
                json!(write_json(&self.path, &Value::Array(records)).is_ok())
            }
            "load" => {
                // Ask the host about building-wide leases without exposing hook tokens.
                self.loaded = read_json(&self.path);
                if !self.loaded.is_array() {
                    return Ok(Value::Null);
                }
                Value::Array(
                    rows(&self.loaded)
                        .iter()
                        .filter(|row| !text(&row["id"]).is_empty() && row["deskId"].is_string())
                        .map(|row| select(row, &["id", "deskId"]))
                        .collect(),
                )
            }
            "restore" => {
                let mut taken: HashSet<&str> = rows(&p["held"]).iter().map(text).collect();
                let known: HashSet<&str> = rows(&p["known"]).iter().map(text).collect();
                let deskless = self.config["deskless"] == true;
                let mut workers = vec![];
                self.retired.clear();
                let loaded = self.loaded.take();
                for s in rows(&loaded) {
                    let id = text(&s["id"]);
                    let Some(desk) = s["deskId"].as_str() else {
                        continue;
                    };
                    if id.is_empty() {
                        continue;
                    }
                    let seated = if deskless {
                        desk.is_empty()
                    } else {
                        !desk.is_empty() && rows(&self.config["desks"]).contains(&s["deskId"])
                    };
                    if !seated || known.contains(id) {
                        self.retired.push(s.clone());
                        continue;
                    }
                    if !deskless && !taken.insert(desk) {
                        continue;
                    }
                    workers.push(self.recover(s, &p["now"]));
                }
                Value::Array(workers)
            }
            _ => return Err(format!("unknown worker store action: {action}")),
        })
    }

    fn recover(&self, s: &Value, now: &Value) -> Value {
        let c = &self.config;
        let shell = s["kind"] == "shell";
        let mut info = select(
            s,
            &[
                "id",
                "deskId",
                "name",
                "color",
                "createdBy",
                "createdAt",
                "prompt",
                "worktree",
                "title",
                "sessionId",
                "activity",
            ],
        );
        for (key, default) in [
            ("name", json!("Worker")),
            ("color", c["color"].clone()),
            ("createdBy", json!("?")),
            ("createdAt", now.clone()),
        ] {
            if info[key].is_null() {
                info[key] = default;
            }
        }
        info["kind"] = json!(if shell { "shell" } else { "agent" });
        info["status"] = json!("offline");
        info["acked"] = json!(true);
        info["open"] = json!(false);
        info["cols"] = c["cols"].clone();
        info["rows"] = c["rows"].clone();
        if !shell {
            if model(&s["model"]) {
                info["model"] = s["model"].clone();
            }
            if rows(&c["efforts"]).contains(&s["effort"]) {
                info["effort"] = s["effort"].clone();
            }
            string_fields(&mut info, s, &["lead"]);
            if let Some(team) = badge(&s["team"], rows(&c["emblems"])) {
                info["team"] = team;
            }
            if let Some(todo) = todos(&s["todos"]) {
                info["todos"] = todo;
            }
        }
        if let Some(task) = task(&s["task"]) {
            info["task"] = task;
        }
        if positive(&s["taskSince"]) {
            info["taskSince"] = s["taskSince"].clone();
        }
        if s["lastInput"]["at"].is_number() {
            info["lastInputAt"] = s["lastInput"]["at"].clone();
        }
        if ["workerId", "name", "sessionId"]
            .iter()
            .all(|k| s["forkedFrom"][*k].is_string())
        {
            info["forkedFrom"] = s["forkedFrom"].clone();
        }
        if let Some(pr) = pull_request(&s["pr"]) {
            info["pr"] = pr;
        }
        if let Some(ssh) = ssh(&s["ssh"]) {
            info["ssh"] = ssh;
        }
        let mut runtime = select(s, &["worktreeOwnership"]);
        runtime["screenDirty"] = json!(false);
        let pty = &s["pty"];
        if s["worktree"].is_object() {
            let repos: Vec<_> = rows(&s["repos"]).iter().filter_map(repository).collect();
            if !repos.is_empty() {
                info["repos"] = Value::Array(repos);
            }
            let id = text(&s["id"]);
            if s["pendingSetup"] == true && hex(id, 12) {
                let file = self.path.with_file_name("setup").join(format!("{id}.json"));
                if file.exists() {
                    runtime["setupPlan"] = json!(file);
                }
            }
            if !text(&pty["id"]).is_empty() && s["settingUp"] == true {
                runtime["settingUp"] = json!(true);
            }
        }
        if text(&info["sessionId"]).is_empty() && s["pendingFork"]["sessionId"].is_string() {
            let mut fork = json!({});
            string_fields(&mut fork, &s["pendingFork"], &["sessionId", "prompt"]);
            runtime["pendingFork"] = fork;
        }
        if (!text(&info["sessionId"]).is_empty() || !runtime["pendingFork"].is_null())
            && s["hiredSession"] == true
        {
            runtime["hiredSession"] = json!(true);
        }
        if pty["id"].is_string() {
            runtime["saved"] = saved_pty(pty, rows(&c["efforts"]));
        }
        runtime["interrupted"] = json!(
            s["midTurn"]
                .as_bool()
                .unwrap_or(matches!(text(&pty["status"]), "working" | "needs_input"))
        );
        let mut worker = json!({"info":info,"runtime":runtime});
        if !text(&s["hookToken"]).is_empty() {
            worker["hookToken"] = s["hookToken"].clone();
        }
        worker
    }
}

fn snapshot(w: &Value, stopping: bool) -> Value {
    let info = &w["info"];
    let mut row = select(
        info,
        &[
            "id",
            "kind",
            "model",
            "effort",
            "deskId",
            "name",
            "color",
            "createdBy",
            "createdAt",
            "prompt",
            "worktree",
            "ssh",
            "repos",
            "title",
            "sessionId",
            "forkedFrom",
            "activity",
            "task",
            "taskSince",
            "todos",
            "pr",
            "lead",
            "team",
        ],
    );
    copy(
        &mut row,
        w,
        &[
            "worktreeOwnership",
            "hiredSession",
            "pendingFork",
            "hookToken",
        ],
    );
    if w["pendingSetup"] == true {
        row["pendingSetup"] = json!(true);
    }
    if w["settingUp"] == true && w["attached"] == true {
        row["settingUp"] = json!(true);
    }
    if !text(&w["ptyId"]).is_empty() {
        let mut pty = select(info, &["status", "acked", "waitingSince", "limitPause"]);
        pty["id"] = w["ptyId"].clone();
        if info["status"] == "needs_input" {
            copy(&mut pty, info, &["ask"]);
        }
        copy(&mut pty, w, &["launchPrompt"]);
        if !rows(&w["outbox"]).is_empty() {
            pty["outbox"] = w["outbox"].clone();
        }
        if !info["limitPause"].is_null() {
            copy(&mut pty, w, &["limitPauseHitAt", "limitPauseRestoreEffort"]);
        }
        row["pty"] = pty;
    }
    let running = info["kind"] == "agent"
        && w["stopAt"].is_null()
        && (info["status"] == "working"
            || (info["status"] == "needs_input" && w["bootBlocked"] != true));
    row["midTurn"] = json!(!stopping && (w["interrupted"] == true || running));
    row
}

fn copy(out: &mut Value, s: &Value, keys: &[&str]) {
    for &key in keys {
        if !s[key].is_null() {
            out[key] = s[key].clone();
        }
    }
}
fn string_fields(out: &mut Value, s: &Value, keys: &[&str]) {
    for &key in keys {
        if s[key].is_string() {
            out[key] = s[key].clone();
        }
    }
}
fn positive(v: &Value) -> bool {
    v.as_f64().is_some_and(|n| n > 0.)
}
fn hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn model(v: &Value) -> bool {
    static INVALID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\s\p{Cc}\p{Cf}]").unwrap());
    let s = text(v);
    !s.is_empty() && s.encode_utf16().count() <= 256 && !INVALID.is_match(s)
}
pub(super) fn prefix(s: &str, max: usize) -> &str {
    let mut units = 0;
    for (i, ch) in s.char_indices() {
        units += ch.len_utf16();
        if units > max {
            return &s[..i];
        }
    }
    s
}
fn todos(v: &Value) -> Option<Value> {
    let total = v["total"].as_u64()?;
    let done = v["done"].as_u64()?;
    if total == 0 || total > 9_007_199_254_740_991 || done > total {
        return None;
    }
    let mut out = select(v, &["done", "total"]);
    let current = text(&v["current"]).trim();
    if !current.is_empty() {
        out["current"] = if current.encode_utf16().count() > 120 {
            json!(format!("{}…", prefix(current, 119).trim_end()))
        } else {
            json!(current)
        };
    }
    Some(out)
}
fn badge(v: &Value, emblems: &[Value]) -> Option<Value> {
    let accent = text(&v["accent"]).strip_prefix('#')?;
    if text(&v["id"]).is_empty()
        || !matches!(text(&v["role"]), "lead" | "member")
        || accent.len() != 6
        || !accent.bytes().all(|b| b.is_ascii_hexdigit())
        || !emblems.contains(&v["emblem"])
    {
        return None;
    }
    let mut out = select(v, &["id", "role", "accent", "emblem"]);
    out["leadName"] = json!(prefix(v["leadName"].as_str()?, 80));
    Some(out)
}
fn task(v: &Value) -> Option<Value> {
    if !v["name"].is_string() || !v["summary"].is_string() {
        return None;
    }
    let mut out = select(v, &["name", "summary"]);
    if v["generated"] == true {
        out["generated"] = json!(true);
        if hex(text(&v["textHash"]), 64) {
            out["textHash"] = v["textHash"].clone();
        }
        if positive(&v["updatedAt"]) {
            out["updatedAt"] = v["updatedAt"].clone();
        }
    }
    Some(out)
}
fn ssh(v: &Value) -> Option<Value> {
    if text(&v["computerId"]).is_empty() || text(&v["computerName"]).is_empty() {
        return None;
    }
    let mut out = select(v, &["computerId", "computerName"]);
    string_fields(
        &mut out,
        v,
        &["provider", "environmentId", "environmentName"],
    );
    for key in ["cwd", "remoteUser"] {
        if !text(&v[key]).is_empty() {
            out[key] = v[key].clone();
        }
    }
    if v["instance"] == true {
        out["instance"] = json!(true);
    }
    Some(out)
}
fn pull_request(v: &Value) -> Option<Value> {
    (v["number"].is_number() && v["url"].is_string()).then(|| select(v, &["number", "url"]))
}
fn repository(v: &Value) -> Option<Value> {
    let required = ["floor", "name", "dir", "path", "branch", "base"];
    if required.iter().any(|k| text(&v[*k]).is_empty()) {
        return None;
    }
    let mut out = select(v, &required);
    for key in ["repo", "from"] {
        if !text(&v[key]).is_empty() {
            out[key] = v[key].clone();
        }
    }
    if let Some(pr) = pull_request(&v["pr"]) {
        out["pr"] = pr;
    }
    Some(out)
}
fn ask(v: &Value) -> Option<Value> {
    let mut out = select(v, &["kind"]);
    match text(&v["kind"]) {
        "question" => {
            let questions: Vec<_> = rows(&v["questions"])
                .iter()
                .filter(|q| {
                    q["question"].is_string()
                        && q["multiSelect"].is_boolean()
                        && q["options"]
                            .as_array()
                            .is_some_and(|options| options.iter().all(Value::is_string))
                })
                .map(|q| {
                    let mut item = select(q, &["question", "options", "multiSelect"]);
                    string_fields(&mut item, q, &["topic"]);
                    item
                })
                .collect();
            if questions.is_empty() {
                return None;
            }
            out["questions"] = Value::Array(questions);
        }
        "permission" if v["tool"].is_string() => {
            string_fields(&mut out, v, &["tool", "command", "file", "risk", "summary"])
        }
        _ => return None,
    }
    if v["sub"] == true {
        out["sub"] = json!(true);
    }
    Some(out)
}
fn saved_pty(v: &Value, efforts: &[Value]) -> Value {
    let status = match text(&v["status"]) {
        s @ ("starting" | "idle" | "working" | "done" | "needs_input") => s,
        _ => "idle",
    };
    let mut out = json!({"ptyId":v["id"],"status":status,"acked":v["acked"]!=false});
    if v["waitingSince"].is_number() {
        out["waitingSince"] = v["waitingSince"].clone();
    }
    if status == "needs_input"
        && let Some(a) = ask(&v["ask"])
    {
        out["ask"] = a;
    }
    let launch = &v["launchPrompt"];
    if !text(&launch["text"]).is_empty() && launch["at"].is_number() {
        out["launchPrompt"] = select(launch, &["text", "at"]);
    }
    if let Some(messages) = v["outbox"].as_array() {
        out["outbox"] = Value::Array(
            messages
                .iter()
                .filter(|m| !text(m).is_empty())
                .cloned()
                .collect(),
        );
    }
    let pause = &v["limitPause"];
    if matches!(text(&pause["tier"]), "standard" | "core")
        && matches!(
            text(&pause["reason"]),
            "limit_hit" | "core_blocked" | "switched_core"
        )
        && pause["autoContinue"].is_boolean()
    {
        let mut valid = select(pause, &["tier", "reason", "autoContinue"]);
        if positive(&pause["resetsAt"]) {
            valid["resetsAt"] = pause["resetsAt"].clone();
        }
        if model(&pause["restoreModel"]) {
            valid["restoreModel"] = pause["restoreModel"].clone();
        }
        out["limitPause"] = valid;
        if positive(&v["limitPauseHitAt"]) {
            out["limitPauseHitAt"] = v["limitPauseHitAt"].clone();
        }
        if efforts.contains(&v["limitPauseRestoreEffort"]) {
            out["limitPauseRestoreEffort"] = v["limitPauseRestoreEffort"].clone();
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recover_validates_pty_and_preserves_retired_records() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::new(json!({"dataDir":dir.path(),"desks":["a"],"efforts":["high"]}));
        let retired = json!({"id":"retired","deskId":"b","hookToken":"keep"});
        let active = json!({"id":"worker","deskId":"a","model":"bad\u{200b}name","effort":"high","pty":{"id":"pty","status":"needs_input","outbox":["",1,"ok"],"ask":{"kind":"permission","tool":"run","command":true}}});
        write_json(&store.path, &json!([active, retired])).unwrap();
        store.call("load", Value::Null).unwrap();
        let workers = store.call("restore", json!({"now":123})).unwrap();
        assert_eq!(rows(&workers).len(), 1);
        assert!(workers[0]["info"]["model"].is_null());
        assert_eq!(workers[0]["runtime"]["saved"]["outbox"], json!(["ok"]));
        assert_eq!(workers[0]["runtime"]["interrupted"], true);
        assert!(workers[0]["runtime"]["saved"]["ask"]["command"].is_null());
        store.call("save", json!({"workers":[]})).unwrap();
        assert_eq!(read_json(&store.path), json!([retired]));
    }
}
