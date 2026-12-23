//! Worker inspection projections. Only short status fields leave this module.
//! The host keeps the terminal history, provider state and forge caches.
use super::{Value, json, number, rows, text};

fn iso(at: &Value) -> String {
    let millis = at.as_i64().unwrap_or_default();
    let t = time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(millis) * 1_000_000)
        .unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        t.year(),
        u8::from(t.month()),
        t.day(),
        t.hour(),
        t.minute(),
        t.second(),
        t.millisecond()
    )
}
fn fields(value: &Value, keys: &[&str]) -> Value {
    let mut out = json!({});
    for key in keys {
        if let Some(v) = value.get(key) {
            out[*key] = v.clone()
        }
    }
    out
}
fn rename(out: &mut Value, key: &str, v: &Value) {
    if !v.is_null() && v != "" {
        out[key] = v.clone()
    }
}
pub fn inspect(p: &Value) -> Value {
    let w = &p["worker"];
    let r = &p["runtime"];
    let now = number(&p["now"]);
    let mut out = fields(w, &["id", "name", "status"]);
    out["state"] = if !p["state"].is_null() {
        p["state"].clone()
    } else if w["status"] == "needs_input" && w["question"] == true {
        json!("blocked_on_question")
    } else {
        w["status"].clone()
    };
    for k in ["model", "effort", "modelStatus", "taskLabel"] {
        rename(&mut out, k, &p[k])
    }
    for k in ["ci", "pr", "releaseRun"] {
        rename(&mut out, k, &p["forge"][k])
    }
    let task = &w["task"];
    if task.is_object() {
        let mut name = text(&task["name"]).to_owned();
        if !text(&task["summary"]).is_empty() {
            name.push_str(": ");
            name.push_str(text(&task["summary"]))
        }
        rename(&mut out, "task", &json!(name));
    } else {
        rename(&mut out, "task", &w["title"])
    }
    rename(&mut out, "doing", &w["activity"]);
    if w["todos"].is_object() {
        out["plan"] = w["todos"].clone();
        if !rows(&r["todoSteps"]).is_empty() {
            out["plan"]["steps"] = r["todoSteps"].clone()
        }
    }
    for (k, date, elapsed) in [
        ("currentTool", "startedAt", "runningForMs"),
        ("lastTool", "at", "agoMs"),
    ] {
        if r[k].is_object() {
            let at = &r[k]["at"];
            out[k] = fields(&r[k], &["name", "summary"]);
            out[k][date] = json!(iso(at));
            out[k][elapsed] = json!(now.saturating_sub(number(at)));
            break;
        }
    }
    if number(&r["lastHookAt"]) > 0 {
        out["lastActivityAt"] = json!(iso(&r["lastHookAt"]));
        out["silentForMs"] = json!(now.saturating_sub(number(&r["lastHookAt"])));
    }
    if number(&r["lastOutputAt"]) > 0 {
        out["lastOutputAt"] = json!(iso(&r["lastOutputAt"]))
    }
    let notices = number(&r["queuedNotices"]);
    let messages = rows(&r["queuedMessages"]);
    if notices > 0 || !messages.is_empty() {
        out["queued"] = json!({"notices":notices,"terminal":messages.len()});
        if !messages.is_empty() {
            out["queued"]["messages"] = json!(messages)
        }
    }
    let retry = &p["retry"];
    if retry["retrying"] == true {
        out["retryingModel"] = fields(retry, &["attempt", "maxAttempts", "detail"])
    } else if retry.is_object() {
        out["modelError"] = retry["detail"].clone()
    }
    let report = &p["report"];
    if report.is_object() {
        let kind = if report["question"] == true {
            "question"
        } else if report["progress"] == true {
            "progress"
        } else {
            "report"
        };
        out["lastReport"] =
            json!({"kind":kind,"at":iso(&report["at"]),"summary":report["summary"]});
        rename(&mut out["lastReport"], "status", &report["status"]);
    }
    out
}
pub fn slim(mut p: Value) -> Value {
    let mut s = p["inspection"].take();
    let opts = &p["opts"];
    let full = opts["detail"] == "full";
    let steps = opts["includeSteps"] != false;
    let omit = opts["omitQueued"] == true;
    if omit && let Some(map) = s.as_object_mut() {
        map.remove("queued");
    }
    if s["plan"].is_object() && (!full || !steps) {
        let mut plan = fields(&s["plan"], &["done", "total"]);
        rename(&mut plan, "current", &s["plan"]["current"]);
        if steps && !rows(&s["plan"]["steps"]).is_empty() {
            plan["steps"] = s["plan"]["steps"].clone()
        }
        s["plan"] = plan;
    }
    if full {
        return s;
    }
    let mut out = fields(
        &s,
        &[
            "id",
            "name",
            "state",
            "model",
            "effort",
            "task",
            "doing",
            "plan",
            "silentForMs",
            "lastReport",
        ],
    );
    if s["taskLabel"]["stale"] == true {
        out["taskLabelStale"] = json!(true)
    }
    rename(&mut out, "queuedMessages", &s["queued"]);
    if let Some(status) = s["modelStatus"].as_object_mut() {
        status.remove("windows");
        out["modelStatus"] = s["modelStatus"].take();
    } else {
        for key in ["retryingModel", "modelError"] {
            rename(&mut out, key, &s[key])
        }
    }
    for (k, keys) in [
        ("currentTool", &["name", "summary", "runningForMs"][..]),
        ("lastTool", &["name", "summary", "agoMs"]),
        ("pr", &["number", "url", "state", "checks"]),
        (
            "ci",
            &["number", "workflow", "state", "branch", "url", "jobs"],
        ),
        (
            "releaseRun",
            &["number", "workflow", "state", "branch", "url", "jobs"],
        ),
    ] {
        if s[k].is_object() {
            out[k] = fields(&s[k], keys)
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compact_omits_provider_windows_and_preserves_zero_durations() {
        let p = json!({"inspection":{"id":"w","state":"working","queued":{"terminal":3},"silentForMs":0,"modelError":"retry","modelStatus":{"state":"ok","windows":[{}]}},"opts":{"omitQueued":true}});
        assert_eq!(
            slim(p),
            json!({"id":"w","state":"working","silentForMs":0,"modelStatus":{"state":"ok"}})
        );
    }
}
