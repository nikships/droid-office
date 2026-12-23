use super::*;
use std::collections::HashMap;

fn project(p: &Value) -> Value {
    let caller = s(p, "caller");
    let mut rows = vec![];
    let names: HashMap<_, _> = list(&p["names"])
        .iter()
        .map(|pair| (pair[0].as_str().unwrap_or_default(), &pair[1]))
        .collect();
    for floor in list(&p["floors"]) {
        let mut workers: Vec<_> = list(&floor["workers"]).iter().collect();
        workers.sort_by(|a, b| {
            a["createdAt"]
                .as_f64()
                .unwrap_or_default()
                .total_cmp(&b["createdAt"].as_f64().unwrap_or_default())
        });
        for w in workers {
            let lead = s(w, "lead");
            let yours = lead == caller;
            let mut row = json!({"floor":floor["id"],"floorName":floor["name"],"floorNumber":floor["number"],"yours":yours,"you":w["id"]==caller});
            copy(
                &mut row,
                w,
                &[
                    "id",
                    "name",
                    "kind",
                    "desk",
                    "status",
                    "pr",
                    "taskLabel",
                    "worktree",
                ],
            );
            for key in ["title", "activity"] {
                if !s(w, key).is_empty() {
                    row[key] = w[key].clone()
                }
            }
            for key in ["remote", "cloud"] {
                if yes(w, key) {
                    row[key] = json!(true)
                }
            }
            if !yours && yes(w, "watching") {
                row["watching"] = json!(true)
            }
            if !lead.is_empty() {
                row["lead"] =
                    json!({"id":lead,"name":names.get(lead).copied().unwrap_or(&w["lead"])})
            }
            if let Some(task) = w.get("task") {
                let name = s(task, "name");
                let summary = s(task, "summary");
                row["task"] = json!(if summary.is_empty() {
                    name.into()
                } else {
                    format!("{name}: {summary}")
                });
            }
            for (key, active) in [("model", "activeModel"), ("effort", "activeEffort")] {
                let shown = w[active].as_str().unwrap_or_else(|| s(w, key));
                if !shown.is_empty() {
                    row[key] = json!(shown)
                }
            }
            let loc = &w["loc"];
            for key in ["cwd", "branch"] {
                if !s(loc, key).is_empty() {
                    row[key] = loc[key].clone()
                }
            }
            if yes(loc, "sharedCheckout") {
                row["sharedCheckout"] = json!(true)
            }
            if !list(&w["warnings"]).is_empty() {
                row["warnings"] = w["warnings"].clone()
            }
            if num(&w["meta"]["queuedMessages"], "count") > 0 {
                row["queuedMessages"] = w["meta"]["queuedMessages"].clone()
            }
            copy(&mut row, &w["meta"], &["blockingTool"]);
            rows.push(row)
        }
    }
    Value::Array(rows)
}
fn branch(w: &Value) -> &str {
    w["branch"]
        .as_str()
        .unwrap_or_else(|| s(&w["worktree"], "branch"))
}
fn compact(w: &Value, paths: bool) -> Value {
    let mut row = json!({});
    copy(
        &mut row,
        w,
        &[
            "id",
            "name",
            "kind",
            "floor",
            "status",
            "lead",
            "yours",
            "watching",
            "remote",
            "cloud",
            "sharedCheckout",
            "warnings",
            "pr",
            "blockingTool",
            "deepLink",
        ],
    );
    if !s(w, "task").is_empty() {
        row["task"] = w["task"].clone()
    } else {
        copy(&mut row, w, &["title"])
    }
    if yes(&w["taskLabel"], "stale") {
        row["taskLabelStale"] = json!(true)
    }
    if paths {
        copy(&mut row, w, &["cwd"])
    }
    if !branch(w).is_empty() {
        row["branch"] = json!(branch(w))
    }
    if let Some(count) = w["queuedMessages"].get("count") {
        row["queuedCount"] = count.clone()
    }
    row
}
fn model(w: &Value) -> String {
    let model = s(w, "model");
    let effort = s(w, "effort");
    if model.is_empty() {
        String::new()
    } else if effort.is_empty() {
        format!(", {model}")
    } else {
        format!(", {model} {effort}")
    }
}
fn line(info: &Value, full: bool, paths: bool) -> String {
    let w = &info["worker"];
    let mut tags = vec![];
    for (key, label) in [
        ("you", "you"),
        ("yours", "your subagent"),
        ("watching", "watching"),
    ] {
        if yes(w, key) {
            tags.push(label.to_string())
        }
    }
    if w["lead"].is_object() && !yes(w, "yours") {
        tags.push(format!("subagent of {}", s(&w["lead"], "name")))
    }
    for (on, tag) in [
        (yes(w, "remote"), "external"),
        (yes(w, "cloud"), "cloud"),
        (w["kind"] == "shell", "shell"),
    ] {
        if on {
            tags.push(tag.to_string())
        }
    }
    let tag = if tags.is_empty() {
        String::new()
    } else {
        format!(" [{}]", tags.join(", "))
    };
    let mut head = format!("  {} ({}){tag}", s(w, "name"), s(w, "id"));
    if full {
        head.push_str(&format!(", {}", s(w, "desk")))
    }
    head.push_str(&format!(", {}", s(w, "status")));
    if full {
        head.push_str(&model(w))
    }
    let mut lines = vec![head];
    if let Some(task) = w["task"].as_str().or_else(|| w["title"].as_str()) {
        let label = if full {
            s(info, "tag")
        } else if yes(&w["taskLabel"], "stale") {
            " [stale label]"
        } else {
            ""
        };
        lines.push(format!("    Task: {task}{label}"))
    }
    if full && has(w, "activity") {
        lines.push(format!("    Doing: {}", s(w, "activity")))
    }
    if has(info, "blocking") {
        lines.push(format!("    Blocking command: {}", s(info, "blocking")))
    }
    if let Some(count) = w["queuedMessages"].get("count") {
        lines.push(if full {
            format!("    {}", s(info, "queue"))
        } else {
            format!("    Queued ({count})")
        })
    }
    let shared = yes(w, "sharedCheckout");
    if paths && has(w, "cwd") {
        lines.push(format!(
            "    Directory: {}{}",
            s(w, "cwd"),
            if shared {
                " (shared checkout, no worktree)"
            } else {
                ""
            }
        ))
    }
    let branch = branch(w);
    let url = s(&w["pr"], "url");
    if !branch.is_empty() {
        let mut branch = format!("    Branch: {branch}");
        if shared && !paths {
            branch.push_str(" (shared checkout)")
        }
        if has(w, "pr") {
            branch.push_str(&format!(", PR {url}"))
        }
        lines.push(branch)
    } else if has(w, "pr") {
        lines.push(format!("    PR: {url}"))
    }
    if has(w, "warnings") {
        lines.push(format!("    Warning: {}", words(&w["warnings"], "; ")))
    }
    lines.join("\n")
}
fn mission(info: &Value, caller: &str, orchestrator: &str, full: bool) -> String {
    let w = &info["worker"];
    let team = list(&info["team"]);
    let tag = if w["id"] == orchestrator {
        "orchestrator"
    } else {
        "external"
    };
    let you = if w["id"] == caller { "you, " } else { "" };
    let mut out = format!(
        "  {} ({}) [{you}{tag}], Mission Control, {}",
        s(w, "name"),
        s(w, "id"),
        s(w, "status")
    );
    if full {
        out.push_str(&model(w));
        if w["task"].is_object() {
            out.push_str(&format!(
                "\n    Task: {}{}",
                s(&w["task"], "name"),
                s(info, "tag")
            ))
        }
        if !s(w, "activity").is_empty() {
            out.push_str(&format!("\n    Doing: {}", s(w, "activity")))
        }
        if !team.is_empty() {
            out.push_str(&format!(
                "\n    Team: {}",
                team.iter()
                    .map(|m| format!(
                        "{} on {} ({})",
                        s(m, "name"),
                        s(m, "floorName"),
                        s(m, "status")
                    ))
                    .collect::<Vec<_>>()
                    .join(", ")
            ))
        }
    } else if !team.is_empty() {
        out.push_str(&format!(
            ", {} subagent{}",
            team.len(),
            if team.len() == 1 { "" } else { "s" }
        ))
    }
    out
}
fn describe(p: &Value, orchestrator: &str) -> Value {
    let full = yes(p, "full");
    let paths = full || yes(p, "paths");
    let mut paragraphs = vec![];
    let workers = list(&p["workers"]);
    for f in list(&p["floors"]) {
        let here: Vec<_> = workers
            .iter()
            .filter(|w| w["worker"]["floor"] == f["id"])
            .collect();
        let mut lines = vec![format!(
            "Floor {}: {} ({}), {} worker{}",
            f["number"],
            s(f, "name"),
            s(f, "id"),
            here.len(),
            if here.len() == 1 { "" } else { "s" }
        )];
        lines.extend(here.into_iter().map(|info| line(info, full, paths)));
        paragraphs.push(lines.join("\n"));
    }
    if paragraphs.is_empty() {
        paragraphs.push("No floors are open.".into())
    }
    let warnings = list(&p["warnings"]);
    if !warnings.is_empty() {
        paragraphs.push(format!(
            "Checkout warnings\n{}",
            warnings
                .iter()
                .map(|x| format!("  Warning ({}): {}", s(x, "floorName"), s(x, "message")))
                .collect::<Vec<_>>()
                .join("\n")
        ))
    }
    let agents = list(&p["mission"]);
    if !agents.is_empty() {
        paragraphs.push(format!(
            "Mission Control\n{}",
            agents
                .iter()
                .map(|a| mission(a, s(p, "caller"), orchestrator, full))
                .collect::<Vec<_>>()
                .join("\n")
        ))
    }
    let mut out = json!({"text":paragraphs.join("\n\n")});
    if !full {
        out["workers"] = workers
            .iter()
            .map(|w| compact(&w["worker"], paths))
            .collect();
        out["mission"]=agents.iter().map(|a|json!({"id":a["worker"]["id"],"name":a["worker"]["name"],"status":a["worker"]["status"],"teamCount":list(&a["team"]).len()})).collect()
    }
    out
}
pub(super) fn call(op: &str, p: &Value, orchestrator: &str) -> ResultValue {
    match op {
        "project" => Ok(project(p)),
        "describe" => Ok(describe(p, orchestrator)),
        _ => Err("Unknown roster action".into()),
    }
}
