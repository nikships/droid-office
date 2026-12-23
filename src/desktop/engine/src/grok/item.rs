use super::*;
fn copy(out: &mut Value, name: &str, v: &Value) {
    if !v.is_null() && v != "" {
        out[name] = v.clone();
    }
}
pub(super) fn worker(p: &Value) -> Value {
    let m = &p["member"];
    let w = &p["worker"];
    let fallback = &p["fallback"];
    let mut result = json!({});
    if m.is_object() {
        for key in ["id", "name", "status", "settled", "desk", "task"] {
            copy(&mut result, key, &m[key]);
        }
        if m["state"] != m["status"] {
            copy(&mut result, "state", &m["state"]);
        }
        if m["watched"] == true {
            result["watched"] = json!(true);
        }
        if m["worktree"].is_object() {
            copy(&mut result, "branch", &m["worktree"]["branch"]);
            copy(&mut result, "worktree", &m["worktree"]["path"]);
        } else {
            copy(&mut result, "cwd", &m["cwd"]);
            copy(&mut result, "branch", &m["branch"]);
        }
        copy(&mut result, "prUrl", &m["pr"]["url"]);
    } else if w.is_object() {
        result = json!({"id":w["id"],"name":w["name"],"status":w["status"],"settled":!matches!(text(w,"status"),"starting"|"working"|"idle")});
        copy(&mut result, "desk", &p["desk"]);
        copy(&mut result, "task", &w["task"]["name"]);
        copy(&mut result, "branch", &w["worktree"]["branch"]);
        copy(&mut result, "prUrl", &w["pr"]["url"]);
    } else if fallback.is_object() {
        result =
            json!({"id":fallback["id"],"name":fallback["name"],"status":"exited","settled":true});
    } else {
        return Value::Null;
    }
    result
}

fn hint(item: &Value, changes: bool, watched: bool) -> String {
    let question = item["questionId"].is_string();
    let terminal = &item["terminalAsk"];
    let message=match text(item,"kind"){
    "question" if question=>"Answer the question identified by questionId, or send guidance to this worker on this floor.".into(),
    "needs_input" if question&&terminal["answerable"]==true=>"Answer the waiting terminal question identified by questionId.".into(),
    "needs_input"=>format!("Worker is waiting on a terminal prompt only the person at the desk can approve{}: notify the owner.",parenthesize(text(terminal,"why"))),
    "report" if changes=>"Check the reported changes and checks with worker_diff, then continue the task.".into(),
    "report"=>"Read the outcome and checks, then follow up or dismiss the worker if no further work is needed.".into(),
    "pr"=>format!("Pull request update on this floor{}: inspect checks or merge status as needed.",parenthesize(text(item,"prUrl"))),
    "progress"=>"The task is not finished. Follow its progress and step in if help is needed.".into(),
    "stopped"|"blocker"=>"Inspect this worker's recent activity and blocker, then help it resume or send guidance.".into(),
    "done" if watched=>"Watched floor worker finished its turn: inspect worker_log or worker_diff if follow-up is needed.".into(),
    _=>"Check this worker's status on this floor if action is needed.".into()
 };
    format!(
        "{message} Acknowledge only this item's ackId after handling it, never other runs' inbox items."
    )
}
pub(super) fn build(p: &Value) -> Value {
    let event = &p["event"];
    let floor = &p["floor"];
    let result = &event["result"];
    let artifacts = &result["artifacts"];
    let status = text(result, "status");
    let id = format!("team:{}:{}", text(floor, "id"), event["seq"]);
    let raw = text(event, "kind");
    let kind = match raw {
        "report" if matches!(status, "blocked" | "failed") => "blocker",
        "report" if event["progress"] == true || status == "partial" => "progress",
        _ => raw,
    };
    let done = kind == "report" && (result.is_null() || status == "ok");
    let report = matches!(raw, "report" | "question");
    let mut snapshot = worker(p);
    if done && snapshot.is_object() {
        snapshot["status"] = json!("done");
        snapshot["settled"] = json!(true);
        snapshot.as_object_mut().unwrap().shift_remove("state");
    }
    let mut item =
        json!({"id":id,"ackId":id,"kind":kind,"at":p["at"],"floor":floor,"worker":snapshot});
    let open = &p["openQuestion"];
    if matches!(text(open, "kind"), "terminal" | "permission") {
        let mut ask = json!({"kind":open["kind"],"question":open["question"],"answerable":open["answerable"]});
        if !list(&open["options"]).is_empty() {
            ask["options"] = open["options"].clone();
        }
        for key in ["multiSelect", "takesText"] {
            if open[key] == true {
                ask[key] = json!(true);
            }
        }
        copy(&mut ask, "why", &open["why"]);
        item["terminalAsk"] = ask;
        if open["answerable"] == true {
            copy(&mut item, "questionId", &open["id"]);
        }
    }
    if kind == "question" {
        item["questionId"] = json!(id);
    }
    if report {
        item["reportId"] = json!(id);
        item["taskComplete"] = json!(done);
    }
    let body = text(event, "text");
    if !body.is_empty() && (raw != "report" || result.is_null()) {
        let mut line = trim(body, 12000);
        if line.len() < body.len() {
            let more = if report {
                format!("full report available by report id {id}")
            } else {
                "full text in the inbox".into()
            };
            line.push_str(&format!("\n… [truncated; {more}]"));
        }
        item["text"] = json!(line);
    }
    if !list(&event["options"]).is_empty() {
        item["options"] = event["options"].clone();
    }
    copy(&mut item, "pushedSha", &event["pushedSha"]);
    if let Some(url) = [
        &event["prUrl"],
        &artifacts["prUrl"],
        &p["member"]["pr"]["url"],
        &p["worker"]["pr"]["url"],
    ]
    .into_iter()
    .find(|v| !v.is_null())
    {
        copy(&mut item, "prUrl", url);
    }
    let duplicate = kind == "question"
        && status == "blocked"
        && text(result, "summary").trim() == body.trim()
        && result
            .as_object()
            .is_some_and(|o| o.keys().all(|k| matches!(k.as_str(), "summary" | "status")));
    if !duplicate {
        copy(&mut item, "result", result);
    }
    copy(&mut item, "images", &p["images"]);
    let changes = item["prUrl"].is_string()
        || artifacts["prNumber"].is_number()
        || item["pushedSha"].is_string()
        || !list(&artifacts["commits"]).is_empty()
        || !list(&artifacts["files"]).is_empty();
    item["actionHint"] = json!(hint(&item, changes, event["watched"] == true));
    item
}
