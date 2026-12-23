//! The live Team endpoint still checks current ownership before each command.
use super::*;
fn plan(p: &Value) -> Value {
    let mut args = p["args"].clone();
    let action = s(p, "action");
    if has(&args, "floor") && !yes(p, "building") {
        return json!("Floor workers manage only their own floor");
    }
    if matches!(action, "watch" | "send")
        && [
            has(&args, "worker"),
            has(&args, "workers"),
            yes(&args, "all"),
        ]
        .iter()
        .filter(|&&v| v)
        .count()
            != 1
    {
        return json!("Choose exactly one of worker, workers, or all: true.");
    }
    if action == "dismiss" {
        if args["keepBranch"] == false && !yes(&args, "pruneWorktree") {
            return json!("keepBranch: false requires pruneWorktree: true.");
        }
        args["pruneWorktree"] = json!(yes(&args, "pruneWorktree"));
    }
    args["action"] = json!(action);
    args
}
fn describe_watch(r: &Value) -> String {
    let mut line = target(r);
    for field in ["error", "note"] {
        if !s(r, field).is_empty() {
            return format!("{line}: {}", s(r, field));
        }
    }
    if r["watching"] == false {
        return format!("{line}: stopped watching");
    }
    line.push_str(": watching");
    if let Some(w) = r.get("worker") {
        line.push_str(&format!(" ({}", s(w, "status")));
        if has(w, "cwd") {
            line.push_str(&format!(", {}", s(w, "cwd")))
        }
        if has(w, "branch") {
            line.push_str(&format!(" on {}", s(w, "branch")))
        }
        if has(w, "pr") {
            line.push_str(&format!(", PR {}", s(&w["pr"], "url")))
        }
        if !rows(&w["warnings"]).is_empty() {
            line.push_str(&format!("; Warning: {}", join(&w["warnings"], "; ")))
        }
        line.push(')')
    }
    line
}
fn target(r: &Value) -> String {
    let name = r["name"].as_str().unwrap_or_else(|| s(r, "id"));
    if !s(r, "floor").is_empty() {
        format!("{name} ({})", s(r, "floor"))
    } else {
        name.into()
    }
}
fn message(body: &Value) -> String {
    if let Some(results) = body.get("results") {
        rows(results)
            .iter()
            .map(|r| {
                let mut line = format!(
                    "{}: {}",
                    target(r),
                    r["error"].as_str().unwrap_or_else(|| s(r, "delivery"))
                );
                if !s(r, "warning").is_empty() {
                    line.push_str(&format!(" — Warning: {}", s(r, "warning")))
                }
                line
            })
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        let mut line = format!("{}: {}", s(&body["worker"], "name"), s(body, "delivery"));
        if !s(body, "warning").is_empty() {
            line.push_str(&format!("\nWarning: {}", s(body, "warning")))
        }
        line
    }
}
fn model(body: &Value) -> String {
    let name = s(&body["worker"], "name");
    let mut model = label(&body["model"]);
    if !s(body, "effort").is_empty() {
        model.push_str(&format!(" at {} effort", s(body, "effort")))
    }
    let mut line = if body["applied"] == "now" {
        format!("{name} now runs {model}.")
    } else {
        format!("{name} is asleep: it launches on {model} when it next wakes.")
    };
    let others = rows(&body["otherMatches"]);
    if !others.is_empty() {
        line.push_str(&format!(
            "\nOther matches: {}. Pass one of those ids to pick it instead.",
            others.iter().map(label).collect::<Vec<_>>().join(", ")
        ))
    }
    line
}
fn identity(p: &Value) -> Value {
    let mut lines = vec![];
    let mut data = if yes(p, "building") {
        json!({})
    } else {
        p["body"].clone()
    };
    copy(&mut data, p, &["deepLink", "cwd", "cardFolder"]);
    let folder = |lines: &mut Vec<String>| {
        if has(p, "cardFolder") {
            lines.push(format!(
                "Card folder: {} (write Whiteboard card files here; git ignores it).",
                s(p, "cardFolder")
            ))
        }
    };
    if yes(p, "building") {
        let remote = yes(p, "remote");
        let bot = yes(p, "grokBot");
        let teams: Vec<_> = rows(&p["teams"])
            .iter()
            .filter(|t| num(t, "subagents") > 0)
            .collect();
        let count: u64 = teams.iter().map(|t| num(t, "subagents")).sum();
        let role = if count > 0 { "lead" } else { "worker" };
        let building = if remote { "external" } else { "orchestrator" };
        data["you"] = json!({"id":p["id"],"name":p["name"],"role":role,"building":building});
        data["room"] = json!("Mission Control");
        data["floor"] = Value::Null;
        data["canHire"] = json!(true);
        data["subagents"] = json!(count);
        data["teams"] = json!(teams);
        data["wakeLead"] = json!((!remote && yes(p, "wakeLead")) || bot);
        data["canVisit"] = json!(false);
        copy(&mut data, p, &["worktree", "ownerAccess"]);
        if bot {
            data["grokBot"] = json!(true)
        }
        let who = if !remote {
            "the office's Orchestrator"
        } else if bot {
            "a Grok Bot"
        } else {
            "an external bot"
        };
        lines.push(format!(
            "{}, {who} in Mission Control: no floor or desk.",
            label(p)
        ));
        if has(p, "cwd") {
            lines.push(format!(
                "Working folder: {} (scratch space, not a checkout).",
                s(p, "cwd")
            ));
            folder(&mut lines)
        }
        let summary = if teams.is_empty() {
            String::new()
        } else {
            format!(
                " ({})",
                teams
                    .iter()
                    .map(|t| format!("{} on {}", t["subagents"], s(t, "name")))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        };
        lines.push(format!("May hire: yes, on any open floor, with no team size limit. Subagents: {count}{summary}."));
        lines.push(if !remote{format!("Wake notes: {}.",if yes(p,"wakeLead"){"on"}else{"off"})}else if bot{"Wake webhook: on (subagent reports, questions, terminal blockers and lead_notify push JSON to your webhook and remain in office_inbox until acknowledged).".into()}else{"Wake notes: none; poll office_inbox or team_wait.".into()});
        lines.push("May visit: no.".into());
        if yes(p, "ownerAccess") {
            lines.push("Owner access: yes. Focused office_* tools act across the building as the owner does. Use team_* for your subagents.".into())
        }
    } else {
        copy(&mut data, p, &["floor", "floorDeepLink"]);
        let refusal = s(p, "visitRefusal");
        data["ownerAccess"] = json!(false);
        data["canVisit"] = json!(refusal.is_empty());
        if !refusal.is_empty() {
            data["visitRefusal"] = json!(refusal)
        }
        if yes(p, "leadPush") {
            data["leadPush"] = json!(true)
        }
        let lead = s(p, "lead");
        let role = if lead.is_empty() {
            "independent worker".into()
        } else {
            format!("subagent of {lead}")
        };
        lines.push(format!("{}, {}, {role}.", label(p), s(&p["floor"], "name")));
        lines.push(format!(
            "Working folder: {}",
            p["cwd"].as_str().unwrap_or("undefined")
        ));
        folder(&mut lines);
        let limit = if data["max"].is_number() {
            format!("/{}", data["max"])
        } else {
            ", no limit".into()
        };
        lines.push(format!(
            "May hire: {}. Subagents: {}{limit}. Wake the lead: {}.",
            if yes(&data, "canHire") { "yes" } else { "no" },
            num(&data, "subagents"),
            if yes(&data, "wakeLead") { "on" } else { "off" }
        ));
        if yes(p, "leadPush") {
            lines.push(format!("Grok Bot lead: {lead} (webhook enabled)."))
        }
        if let Some(why) = data["why"].as_str() {
            lines.push(why.into())
        }
        lines.push(if refusal.is_empty() {
            "May visit: yes.".into()
        } else {
            format!("May visit: no. {refusal}.")
        })
    }
    json!({"text":lines.join("\n"),"data":data})
}
pub(super) fn call(op: &str, p: &Value) -> Result<Value, String> {
    let body = &p["body"];
    let result=match op{
 "plan"=>return Ok(plan(p)),
 "identity"=>return Ok(identity(p)),
 "watch"=>{
 let results=rows(&body["results"]);
 if results.is_empty(){body["note"].as_str().unwrap_or(if p["watch"]==false{"Stopped watching."}else{"No workers matched."}).to_owned()}else{results.iter().map(describe_watch).collect::<Vec<_>>().join("\n")}
 }
 "send"=>message(body),
 "switch_model"=>model(body),
 "dismiss"=>format!("Sent {} home.{}",s(body,"name"),if !s(body,"note").is_empty(){format!(" {}.",s(body,"note"))}else{String::new()}),
 "note"=>if yes(body,"blocked"){body["coach"].as_str().unwrap_or("Not shared: the noise gate read this as chatter.")}else if body["traffic"]=="record_silently"{"Posted on the team board without interrupting working siblings (the noise gate read it as a routine update)."}else{"Shared with your siblings."}.into(),
 _=>return Err("Unknown team command".into())
 };
    Ok(json!(result))
}
