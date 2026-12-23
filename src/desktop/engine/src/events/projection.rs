//! Explicit output allowlists keep full status, paths, and upload URLs out
//! of compact responses unless the caller asks for their field group.
use super::*;
fn summary(raw: &str, max: usize) -> String {
    let one = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.encode_utf16().count() <= max {
        return one;
    }
    let units = one.encode_utf16().take(max - 1).collect::<Vec<_>>();
    format!("{}…", String::from_utf16_lossy(&units))
}
fn full(p: &Value) -> bool {
    p["detail"] == "full"
}
fn include(p: &Value, group: &str) -> bool {
    full(p) || rows(&p["include"]).iter().any(|v| v == group)
}
fn common(p: &Value, out: &mut Value) {
    if (full(p) || yes(p, "multiFloor")) && !s(p, "floor").is_empty() {
        copy(out, p, &["floor"])
    }
}
fn populated(out: &mut Value, v: &Value, fields: &[&str]) {
    for &key in fields {
        let data = &v[key];
        if match data {
            Value::Null => false,
            Value::Bool(b) => *b,
            Value::String(t) => !t.is_empty(),
            Value::Array(a) => !a.is_empty(),
            _ => true,
        } {
            out[key] = data.clone()
        }
    }
}
fn worker(p: &Value) -> Value {
    let m = &p["member"];
    let floor = s(p, "floor");
    let mut out = json!({});
    copy(&mut out, m, &["id", "name", "state", "terminal"]);
    common(p, &mut out);
    populated(
        &mut out,
        m,
        &[
            "watched",
            "awaitingJob",
            "blockingTool",
            "sharedCheckout",
            "warnings",
            "terminalUnavailable",
        ],
    );
    if full(p) {
        populated(
            &mut out,
            m,
            &[
                "desk",
                "status",
                "taskLabel",
                "retryingModel",
                "modelError",
                "modelStatus",
                "model",
                "effort",
            ],
        )
    } else {
        if yes(&m["taskLabel"], "stale") {
            out["taskLabel"] = json!({"stale":true})
        }
        let status = &m["modelStatus"];
        if status.is_object() && status["state"] != "ok" {
            out["modelStatus"] = json!({"state":status["state"],"summary":status["summary"]})
        } else if has(m, "retryingModel") {
            out["modelStatus"] = json!({"state":"retrying","summary":m["retryingModel"]["detail"]})
        } else if !s(m, "modelError").is_empty() {
            out["modelStatus"] = json!({"state":"rate_limited","summary":m["modelError"]})
        }
    }
    if !s(m, "task").is_empty() {
        out["task"] = if full(p) {
            m["task"].clone()
        } else {
            json!(summary(s(m, "task"), 100))
        }
    }
    let plan = &m["plan"];
    if plan.is_object() {
        out["plan"] = json!({"done":plan["done"],"total":plan["total"]});
        if full(p) {
            populated(&mut out["plan"], plan, &["current"])
        }
    }
    if include(p, "tools") {
        if !s(m, "activity").is_empty() {
            out["doing"] = m["activity"].clone()
        }
        populated(&mut out, m, &["currentTool", "lastTool"]);
        if !s(m, "lastActivityAt").is_empty() {
            copy(&mut out, m, &["lastActivityAt", "silentForMs"])
        }
    }
    if num(&m["queuedMessages"], "count") > 0 {
        out["queuedCount"] = m["queuedMessages"]["count"].clone();
        if full(p) {
            copy(&mut out, m, &["queuedMessages"])
        }
    }
    if include(p, "notes") {
        populated(&mut out, m, &["areas"]);
        if let Some(n) = m.get("note") {
            out["note"] = json!({"text":summary(s(n,"text"),240),"at":n["at"]})
        }
    }
    let tree = &m["worktree"];
    let branch = tree["branch"].as_str().unwrap_or_else(|| s(m, "branch"));
    if !branch.is_empty() {
        out["branch"] = json!(branch)
    }
    if include(p, "paths") {
        populated(&mut out, m, &["cwd"]);
        if tree.is_object() {
            out["worktree"] = tree["path"].clone();
            populated(&mut out, tree, &["from"])
        }
    }
    if include(p, "forge") {
        populated(&mut out, m, &["pr", "prStatus", "ci", "releaseRun"])
    } else {
        if m["prStatus"].is_object() {
            copy(
                &mut out["pr"],
                &m["prStatus"],
                &["number", "state", "checks"],
            )
        } else if m["pr"].is_object() {
            copy(&mut out["pr"], &m["pr"], &["number", "url"])
        }
        if m["ci"]["state"] == "failure" || m["releaseRun"]["state"] == "failure" {
            out["ci"] = json!("failed")
        }
    }
    let report = &m["report"];
    if report.is_object() {
        out["lastReportId"] = json!(format!("team:{floor}:{}", report["seq"]));
        out["lastReportKind"] = json!(if yes(report, "question") {
            "question"
        } else if yes(report, "progress") {
            "progress"
        } else {
            "report"
        });
        let result = &report["result"];
        let raw = result["summary"]
            .as_str()
            .unwrap_or_else(|| s(report, "text"));
        out["lastReportSummary"] = json!(summary(raw, if full(p) { 240 } else { 160 }));
        if result.is_object() && result["status"] != "ok" {
            out["resultStatus"] = result["status"].clone()
        }
        if include(p, "reports") {
            copy(&mut out, p, &["lastReportAt", "images"]);
            copy(&mut out, report, &["result"]);
            if !s(report, "text").is_empty() {
                out["lastReportText"] = report["text"].clone()
            }
        }
    }
    if let Some(seq) = m.get("openQuestion") {
        out["openQuestionId"] = json!(format!("team:{floor}:{seq}"))
    }
    if include(p, "links") {
        copy(&mut out, p, &["deepLink"]);
        if m["status"] == "needs_input" || m["state"] == "blocked_on_question" {
            copy(&mut out, p, &["questionDeepLink"])
        }
    }
    out
}
fn event(p: &Value) -> Value {
    let e = &p["event"];
    let mut out = json!({"id":format!("team:{}:{}",s(p,"floor"),e["seq"]),"at":p["at"]});
    common(p, &mut out);
    copy(&mut out, e, &["kind", "worker", "name"]);
    populated(&mut out, e, &["options", "progress", "watched"]);
    if !s(e, "text").is_empty() {
        out["summary"] = json!(summary(s(e, "text"), if full(p) { 240 } else { 160 }))
    }
    if include(p, "reports") {
        populated(&mut out, e, &["text", "pushedSha", "prUrl", "result"]);
        copy(&mut out, p, &["images"]);
    } else {
        if e["result"].is_object() && e["result"]["status"] != "ok" {
            out["resultStatus"] = e["result"]["status"].clone()
        }
        if !rows(&e["images"]).is_empty() {
            out["imageCount"] = json!(rows(&e["images"]).len())
        }
    }
    out
}
fn other(p: &Value) -> Value {
    let w = &p["worker"];
    let mut out = json!({});
    copy(&mut out, w, &["id", "name", "floor", "kind", "status"]);
    populated(
        &mut out,
        w,
        &["branch", "sharedCheckout", "lead", "warnings"],
    );
    if full(p) {
        populated(&mut out, w, &["floorName", "task", "doing"])
    }
    if include(p, "paths") {
        populated(&mut out, w, &["cwd"])
    }
    if include(p, "forge") {
        populated(&mut out, w, &["pr"])
    }
    if include(p, "links") {
        copy(&mut out, p, &["deepLink"])
    }
    out
}
fn image_tags(v: &Value, parens: bool) -> String {
    rows(v)
        .iter()
        .map(|img| {
            let id = s(img, "id");
            let url = s(img, "url");
            if url.is_empty() {
                id.into()
            } else if parens {
                format!("{id} ({url})")
            } else {
                format!("{id} {url}")
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}
fn event_text(e: &Value) -> String {
    let kind = s(e, "kind");
    let progress = yes(e, "progress");
    let mut line = format!(
        "[{}] {} {}",
        s(e, "id"),
        if progress {
            "progress (not finished)"
        } else {
            kind
        },
        s(e, "name")
    );
    if !s(e, "summary").is_empty() {
        line.push_str(&format!(": {}", s(e, "summary")))
    }
    let status = e["result"]["status"]
        .as_str()
        .unwrap_or_else(|| s(e, "resultStatus"));
    if !status.is_empty() && status != "ok" && !progress && kind != "question" {
        line.push_str(&format!(" [{status}]"))
    }
    if !rows(&e["images"]).is_empty() {
        line.push_str(&format!(" [images: {}]", image_tags(&e["images"], false)))
    } else if num(e, "imageCount") > 0 {
        line.push_str(&format!(" [images: {}]", e["imageCount"]))
    }
    line
}
fn other_text(v: &Value) -> Value {
    if rows(v).is_empty() {
        return json!([]);
    }
    let mut lines = vec!["Other workers on floor:".to_string()];
    for w in rows(v) {
        let mut parts = vec![label(w), s(w, "status").into()];
        if has(w, "lead") {
            parts.push(format!("lead:{}", s(&w["lead"], "name")))
        }
        if has(w, "branch") {
            parts.push(s(w, "branch").into())
        }
        if yes(w, "sharedCheckout") {
            parts.push("shared".into())
        }
        if has(w, "cwd") {
            parts.push(s(w, "cwd").into())
        }
        if has(w, "pr") {
            parts.push(format!("PR#{}", w["pr"]["number"]))
        }
        if !rows(&w["warnings"]).is_empty() {
            parts.push(format!("Warning: {}", join(&w["warnings"], "; ")))
        }
        lines.push(format!("- {}", parts.join(" ")))
    }
    json!(lines)
}
fn result(v: &Value) -> Value {
    if v.is_null() {
        return json!([]);
    }
    let a = &v["artifacts"];
    let mut parts = vec![];
    if !s(a, "prUrl").is_empty() {
        parts.push(format!("PR {}", s(a, "prUrl")))
    } else if has(a, "prNumber") {
        parts.push(format!("PR #{}", a["prNumber"]))
    }
    let short = |id: &str| id.chars().take(12).collect::<String>();
    if !s(a, "mergeCommit").is_empty() {
        parts.push(format!("merge {}", short(s(a, "mergeCommit"))))
    }
    let commits = rows(&a["commits"]);
    if !commits.is_empty() {
        parts.push(format!(
            "commits: {}",
            commits
                .iter()
                .map(|c| short(text(c)))
                .collect::<Vec<_>>()
                .join(", ")
        ))
    }
    let files = rows(&a["files"]);
    if !files.is_empty() {
        parts.push(format!(
            "files ({}): {}{}",
            files.len(),
            files
                .iter()
                .take(8)
                .map(text)
                .collect::<Vec<_>>()
                .join(", "),
            if files.len() > 8 { "…" } else { "" }
        ))
    }
    let tail = if parts.is_empty() {
        String::new()
    } else {
        format!(" [{}]", parts.join("; "))
    };
    let mut lines = vec![format!(
        "Result ({}): {}{tail}",
        s(v, "status"),
        s(v, "summary")
    )];
    if !rows(&v["remaining"]).is_empty() {
        lines.push(format!("Remaining: {}", join(&v["remaining"], "; ")))
    }
    let conflicts = rows(&v["conflicts"]);
    if !conflicts.is_empty() {
        lines.push(format!(
            "Conflicts ({}): {}",
            conflicts.len(),
            conflicts
                .iter()
                .map(|c| s(c, "path"))
                .collect::<Vec<_>>()
                .join(", ")
        ))
    }
    json!(lines)
}
fn worker_text(p: &Value) -> String {
    let w = &p["worker"];
    let mut parts = vec![format!(
        "{}{} {}{}",
        label(w),
        if yes(w, "watched") { " [watching]" } else { "" },
        s(w, "state"),
        if yes(w, "awaitingJob") {
            " (not finished: awaiting job)"
        } else {
            ""
        }
    )];
    let plan = &w["plan"];
    if plan.is_object() {
        let current = if has(plan, "current") {
            format!(": {}", s(plan, "current"))
        } else {
            String::new()
        };
        parts.push(format!("[{}/{}{current}]", plan["done"], plan["total"]))
    }
    if has(w, "task") {
        parts.push(format!("{}{}", s(w, "task"), s(p, "tag")))
    }
    if has(w, "branch") {
        parts.push(s(w, "branch").into())
    }
    if !rows(&p["forge"]).is_empty() {
        parts.extend(rows(&p["forge"]).iter().map(|v| text(v).to_owned()))
    } else if let Some(pr) = w.get("pr") {
        let mut desc = format!("PR#{}", pr["number"]);
        if has(pr, "state") {
            desc.push_str(&format!("({}", s(pr, "state")));
            if has(pr, "checks") {
                desc.push_str(&format!(",{}", s(pr, "checks")))
            }
            desc.push(')')
        }
        parts.push(desc);
    }
    if w["ci"] == "failed" {
        parts.push("CI:failed".into())
    }
    let model = &w["modelStatus"];
    if model.is_object() && model["state"] != "ok" {
        parts.push(format!(
            "Model {}: {}",
            if model["state"] == "cooldown" {
                "cooldown"
            } else {
                "alert"
            },
            s(model, "summary")
        ))
    }
    if has(w, "retryingModel") && model["state"] != "retrying" {
        parts.push(format!("Retrying: {}", s(&w["retryingModel"], "detail")))
    }
    if has(w, "modelError") && model["state"] != "rate_limited" {
        parts.push(format!("Model error: {}", s(w, "modelError")))
    }
    if has(w, "currentTool") {
        parts.push(format!(
            "Tool: {} ({})",
            s(&w["currentTool"], "summary"),
            s(p, "running")
        ))
    } else if has(w, "doing") {
        parts.push(format!("Doing: {}", s(w, "doing")))
    }
    if has(p, "blocking") {
        parts.push(format!("Blocking: {}", s(p, "blocking")))
    }
    if num(w, "silentForMs") >= 30000 {
        parts.push(format!("Last hook {} ago", s(p, "silent")))
    }
    if has(p, "queue") {
        parts.push(s(p, "queue").into())
    } else if num(w, "queuedCount") > 0 {
        parts.push(format!("Queued ({})", w["queuedCount"]))
    }
    if !rows(&w["areas"]).is_empty() {
        parts.push(format!("Areas: {}", join(&w["areas"], ", ")))
    }
    if has(w, "note") {
        parts.push(format!("Note: {}", s(&w["note"], "text")))
    }
    if has(w, "worktree") {
        let mut dir = format!("Worktree: {}", s(w, "worktree"));
        if has(w, "from") {
            dir.push_str(&format!(" from {}", s(w, "from")))
        }
        parts.push(dir)
    } else if has(w, "cwd") {
        parts.push(format!(
            "Dir: {}{}",
            s(w, "cwd"),
            if yes(w, "sharedCheckout") {
                " (shared)"
            } else {
                ""
            }
        ))
    } else if yes(w, "sharedCheckout") {
        parts.push("(shared checkout)".into())
    }
    if !rows(&w["warnings"]).is_empty() {
        parts.push(format!("Warning: {}", join(&w["warnings"], "; ")))
    }
    if has(w, "lastReportId") {
        let status = if has(w, "resultStatus") {
            format!(" ({})", s(w, "resultStatus"))
        } else {
            String::new()
        };
        parts.push(format!(
            "Last {}{status} [{}]: {}",
            s(w, "lastReportKind"),
            s(w, "lastReportId"),
            s(w, "lastReportSummary")
        ))
    }
    if !rows(&w["images"]).is_empty() {
        parts.push(format!("Images: {}", image_tags(&w["images"], true)))
    }
    let mut line = parts.join(" | ");
    if let Some(t) = w["terminal"].as_str() {
        line.push_str(&format!(
            "\nTerminal:\n{}",
            if t.is_empty() { "(empty)" } else { t }
        ))
    } else if has(w, "terminalUnavailable") {
        line.push('\n');
        line.push_str(s(w, "terminalUnavailable"))
    }
    line
}
pub(super) fn call(op: &str, p: &Value) -> Result<Value, String> {
    Ok(match op {
        "worker" => worker(p),
        "event" => event(p),
        "floor" => other(p),
        "eventText" => json!(event_text(p)),
        "workerText" => json!(worker_text(p)),
        "floorText" => other_text(p),
        "result" => result(p),
        _ => return Err("Unknown projection operation".into()),
    })
}
