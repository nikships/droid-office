//! Validate command data once before any asynchronous work. Directory, worker,
//! device and permission facts still come from the active connection.
use super::{clip, list, text};
use serde_json::{Value, json};

pub(super) fn images(p: &Value) -> Vec<&str> {
    let mut ids = Vec::new();
    for item in list(p) {
        let id = clip(text(item), 16);
        if id.len() == 16
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
            && !ids.contains(&id)
        {
            ids.push(id);
            if ids.len() == 10 {
                break;
            }
        }
    }
    ids
}
pub(super) fn issue(m: &Value) -> Option<u64> {
    m["issue"].as_u64().filter(|n| *n > 0)
}
fn optional(out: &mut Value, k: &str, s: &str) {
    if !s.is_empty() {
        out[k] = s.into();
    }
}
fn thread(m: &Value) -> Value {
    let worker = clip(text(&m["workerId"]), 32);
    let mut out = json!({"workerId":worker,"request":clip(text(&m["request"]),128)});
    optional(&mut out, "child", clip(text(&m["child"]), 160));
    optional(&mut out, "have", clip(text(&m["have"]), 64));
    if m["t"] == "thread.watch" {
        if !m["on"].is_boolean() {
            out["error"] = json!(r#"Send {"on": true} or {"on": false}."#);
        } else {
            out["on"] = m["on"].clone();
        }
    } else if let Some(value) = m.get("before") {
        if value.is_number() {
            out["before"] = value.clone();
        }
        if value.as_u64().is_none_or(|n| n > 9_007_199_254_740_991) {
            out["error"] = json!("Invalid conversation page.");
        }
    }
    out
}
fn prompt(p: &Value) -> Value {
    let m = &p["message"];
    let urgent = p["orchestrator"] != true && m["urgent"] == true;
    let queue = m["queue"] == true;
    let mut out = json!({"images":images(&m["images"]),"text":clip(text(&m["prompt"]),20000),"urgent":urgent,"queue":queue,"checkBlocking":!queue&&!urgent&&p["status"]=="working"});
    if urgent && queue {
        out["error"] = json!(
            "Choose either queue: true (after turn) or urgent: true (interrupt and steer now), not both."
        );
    }
    if let Some(n) = issue(m) {
        out["issue"] = n.into();
    }
    out
}
fn setting(m: &Value) -> Value {
    let value = clip(text(&m["value"]), 120);
    let mut out = json!({"value":value});
    match text(&m["setting"]) {
        "model" if !value.is_empty() => {
            optional(&mut out, "effort", clip(text(&m["effort"]), 40));
            out["setting"] = "model".into();
        }
        "effort"
            if (2..=16).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_lowercase()) =>
        {
            out["setting"] = "effort".into()
        }
        _ => out["error"] = json!("Choose a reasoning effort or model."),
    }
    out
}
fn rewind(m: &Value) -> Value {
    let restore = match text(&m["restore"]) {
        "files" => json!("files"),
        "choose" => {
            json!({"files":list(&m["files"]).iter().take(200).filter_map(Value::as_str).filter(|s|!s.is_empty()).map(|s|clip(s,1000)).collect::<Vec<_>>() })
        }
        _ => json!("conversation"),
    };
    json!({"entryId":clip(text(&m["entryId"]),180),"restore":restore,"workerId":clip(text(&m["workerId"]),32)})
}
fn changes(m: &Value) -> Value {
    let mut out = json!({"workerId":clip(text(&m["workerId"]),32)});
    optional(&mut out, "repo", clip(text(&m["repo"]), 64));
    match text(&m["t"]) {
        "changes.commit" => out["message"] = clip(text(&m["message"]), 5000).into(),
        "changes.pr" => {
            out["title"] = clip(text(&m["title"]), 300).into();
            out["body"] = clip(text(&m["body"]), 20_000).into();
        }
        "changes.diff" | "changes.discard" if m["path"].is_string() || m["t"] == "changes.diff" => {
            out["path"] = clip(text(&m["path"]), 4096).into()
        }
        _ => {}
    }
    out
}
fn floor(p: &Value) -> Value {
    let m = &p["message"];
    let mut out =
        json!({"floor":clip(text(&m["floor"]),64),"request":clip(text(&m["request"]),80)});
    if m.get("dir").is_some() || m["t"] != "floor.folders" {
        out["dir"] = clip(text(&m["dir"]), 1024).into();
    }
    match text(&m["t"]) {
        "floor.remove" => {
            if p["present"] != true || m["addedAt"] != p["addedAt"] {
                out["error"] =
                    json!("That floor has changed. Reopen the floor list and try again.");
            } else if p["hiring"] == true {
                out["error"] =
                    json!("Wait for the cloud worker hire to finish before removing this floor.");
            }
        }
        "floor.reorder" => {
            let valid = |id: &Value| id.as_str().is_some_and(|s| s.encode_utf16().count() <= 64);
            if !valid(&m["floor"]) || !m.get("before").is_some_and(|s| s.is_null() || valid(s)) {
                out["error"] = json!("Invalid floor order");
            } else {
                out["before"] = m["before"].clone();
            }
        }
        _ => {}
    }
    out
}
fn terminal(p: &Value) -> Value {
    let m = &p["message"];
    let orchestrator = m["workerId"] == "orchestrator";
    let mut out = json!({"workerId":clip(text(&m["workerId"]),32)});
    match text(&m["t"]) {
        "term.input" => {
            if p["attached"] != true {
                out["error"] = json!(if orchestrator {
                    "Open the Orchestrator first. Nothing was typed."
                } else {
                    "Open this worker first. Nothing was typed."
                });
            } else {
                out["data"] = clip(text(&m["data"]), 64 * 1024).into();
                out["stopped"] = json!(if orchestrator {
                    "The Orchestrator is not running. Nothing was typed."
                } else {
                    "This worker is not running. Nothing was typed."
                });
            }
        }
        "term.resize" => {
            out["resize"] = (p["attached"] == true).into();
            for key in ["cols", "rows"] {
                out[key] = m[key]
                    .as_number()
                    .cloned()
                    .unwrap_or_else(|| 0.into())
                    .into();
            }
        }
        "worker.attach" => out["stream"] = (p["guest"] != true && m["stream"] != false).into(),
        "worker.kill" => {
            if matches!(text(&m["cleanup"]), "keep" | "worktree" | "all") {
                out["cleanup"] = m["cleanup"].clone();
            }
        }
        _ => {}
    }
    out
}
pub(super) fn plan(action: &str, p: &Value) -> Result<Value, String> {
    Ok(match action {
        "thread" => thread(p),
        "prompt" => prompt(p),
        "setting" => setting(p),
        "rewind" => rewind(p),
        "changes" => changes(p),
        "floor" => floor(p),
        "terminal" => terminal(p),
        "images" => json!(images(p)),
        _ => return Err("Unknown office command".into()),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_cursor_and_ambiguous_prompt_are_rejected() {
        for before in [json!(-1), json!(0.5), Value::Null, json!(1u64 << 53)] {
            assert!(thread(&json!({"before":before}))["error"].is_string());
        }
        assert!(thread(&json!({"before":0})).get("error").is_none());
        let p = json!({"message":{"queue":true,"urgent":true,"images":["bad","0123456789abcdef","0123456789abcdef"]}});
        let r = prompt(&p);
        assert!(r["error"].is_string());
        assert_eq!(list(&r["images"]).len(), 1);
    }
    #[test]
    fn terminal_never_typable_before_attachment_and_guests_never_stream() {
        let input = json!({"message":{"t":"term.input","workerId":"orchestrator","data":"test"}});
        assert!(terminal(&input).get("data").is_none());
        assert_eq!(
            terminal(&json!({"guest":true,"message":{"t":"worker.attach","stream":true}}))["stream"],
            false
        );
        assert!(
            terminal(&json!({"message":{"t":"worker.kill","cleanup":["all"]}}))
                .get("cleanup")
                .is_none()
        );
    }
    #[test]
    fn floor_changes_require_current_identity_and_no_pending_hire() {
        let mut m =
            json!({"message":{"t":"floor.remove","addedAt":10},"present":true,"addedAt":11});
        assert!(floor(&m)["error"].is_string());
        m["addedAt"] = 10.into();
        m["hiring"] = true.into();
        assert!(floor(&m)["error"].is_string());
        m["hiring"] = false.into();
        assert!(floor(&m).get("error").is_none());
    }
}
