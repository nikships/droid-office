//! WebSocket board commands. Treat all message fields as untrusted. Only
//! provider outcomes can settle guest audit records or announce a change.
use super::{clip, list, text};
use serde_json::{Value, json};
use std::collections::HashSet;

fn positive(v: &Value) -> Option<u64> {
    v.as_u64().filter(|&i| i > 0 && i <= 9_007_199_254_740_991)
}
fn labels(v: &Value) -> Vec<&str> {
    let mut seen = HashSet::new();
    list(v)
        .iter()
        .filter_map(Value::as_str)
        .filter(|s| !s.is_empty() && s.encode_utf16().count() <= 255 && seen.insert(*s))
        .take(100)
        .collect()
}
fn inputs(v: &Value) -> Value {
    let mut out = json!({});
    for (key, v) in v.as_object().into_iter().flatten().take(50) {
        if (1..=100).contains(&key.len())
            && key
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
            && key != "__proto__"
            && let Some(s) = v.as_str()
        {
            out[key] = json!(clip(s, 2000));
        }
    }
    out
}
pub(super) fn plan(p: &Value) -> Value {
    let m = &p["message"];
    let action = text(&m["t"]);
    let n = positive(&m["number"]);
    let id = positive(&m["id"]);
    let who = text(&p["who"]);
    let lab = p["forge"] == "gitlab";
    let site = if lab { "GitLab" } else { "GitHub" };
    let mut out = json!({"t":action});
    let reject = |error: &str| json!({"error":error});
    let active = p["active"] == true;
    match action {
        "gh.refresh" | "pipelines.refresh" => {
            if !active {
                return reject("No active floor");
            }
        }
        "gh.merge" | "gh.comment" | "gh.close" | "gh.labels" => {
            let kind = match action {
                "gh.merge" => "pull",
                "gh.comment" if m["kind"] != "pull" => "issue",
                _ => text(&m["kind"]),
            };
            let method = text(&m["method"]);
            if !active
                || n.is_none()
                || !matches!(kind, "issue" | "pull")
                || action == "gh.merge" && !matches!(method, "merge" | "squash" | "rebase")
            {
                return reject(match action {
                    "gh.merge" => "Invalid merge target or method",
                    "gh.comment" => "Invalid comment target",
                    "gh.close" => "Invalid close target",
                    _ => "Invalid label target",
                });
            }
            let n = n.unwrap();
            let label = if kind == "issue" {
                format!("issue #{n}")
            } else if lab {
                format!("MR !{n}")
            } else {
                format!("PR #{n}")
            };
            let delete = m["deleteBranch"] == true;
            out["kind"] = json!(kind);
            out["number"] = json!(n);
            let invalid = |t: &str, why: &str| json!({"error":why,"response":{"t":t,"number":n,"kind":kind,"error":why}});
            match action {
                "gh.merge" => {
                    let auto = m["auto"] == true;
                    out["method"] = json!(method);
                    out["deleteBranch"] = json!(delete);
                    out["auto"] = json!(auto);
                    out["notice"] = json!(if auto {
                        format!("{who} set {label} to merge once its checks pass")
                    } else {
                        format!("🎉 {who} merged {label}")
                    });
                }
                "gh.comment" => {
                    let body = text(&m["body"]);
                    if body.trim().is_empty() {
                        return invalid("gh.commented", "The comment is empty");
                    }
                    if body.encode_utf16().count() > 65536 {
                        return invalid(
                            "gh.commented",
                            &format!("{site} takes comments of up to 65536 characters"),
                        );
                    }
                    out["body"] = json!(body);
                    out["notice"] = json!(format!("💬 {who} commented on {label}"));
                }
                "gh.close" => {
                    let comment = clip(text(&m["comment"]), 20000).trim();
                    if !comment.is_empty() {
                        out["comment"] = json!(comment);
                    }
                    let rejected = m["reason"] == "not planned";
                    out["reason"] = json!(if rejected { "not planned" } else { "completed" });
                    out["deleteBranch"] = json!(delete);
                    let detail = if kind == "pull" {
                        " without merging"
                    } else if rejected {
                        " as not planned"
                    } else {
                        ""
                    };
                    out["notice"] = json!(format!("{who} closed {label}{detail}"));
                }
                _ => {
                    let add = labels(&m["add"]);
                    let mut remove = labels(&m["remove"]);
                    remove.retain(|s| !add.contains(s));
                    if add.is_empty() && remove.is_empty() {
                        return invalid("gh.labeled", "No labels to change");
                    }
                    let diff = add
                        .iter()
                        .map(|l| format!("+{l}"))
                        .chain(remove.iter().map(|l| format!("−{l}")))
                        .collect::<Vec<_>>()
                        .join(" ");
                    out["notice"] = json!(format!("{who} labeled {label}: {diff}"));
                    out["add"] = json!(add);
                    out["remove"] = json!(remove);
                }
            }
        }
        "pipelines.run" => {
            if !active {
                return reject("No active floor");
            }
            let workflow = clip(text(&m["workflow"]), 200);
            let git_ref = clip(text(&m["ref"]), 255);
            out["workflow"] = json!(workflow);
            out["ref"] = json!(git_ref);
            out["inputs"] = inputs(&m["inputs"]);
            let name = list(&p["workflows"])
                .iter()
                .find(|w| w["id"] == workflow)
                .and_then(|w| w["name"].as_str())
                .unwrap_or(workflow);
            let branch = if git_ref.trim().is_empty() {
                text(&p["defaultBranch"])
            } else {
                git_ref.trim()
            };
            out["notice"] = json!(format!("🚀 {who} started {name} on {branch}"));
        }
        "pipelines.detail" | "pipelines.rerun" | "pipelines.cancel" => {
            let Some(id) = id.filter(|_| active) else {
                return reject("Invalid run");
            };
            out["id"] = json!(id);
            let failed = action == "pipelines.rerun" && m["failed"] == true;
            out["failed"] = json!(failed);
            if action != "pipelines.detail"
                && let Some(run) = list(&p["runs"]).iter().find(|r| r["id"] == id)
            {
                let what = format!("{} #{}", text(&run["workflow"]), run["number"]);
                let branch = text(&run["branch"]);
                out["notice"] = json!(if action == "pipelines.cancel" {
                    format!("⏹️ {who} cancelled {what} on {branch}")
                } else {
                    let prefix = if failed { "the failed jobs of " } else { "" };
                    format!("🔁 {who} re-ran {prefix}{what} on {branch}")
                });
            }
        }
        _ => return reject("Unknown board action"),
    }
    out
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn labels_and_numbers_are_checked_before_provider_calls() {
        let mut p = json!({"active":true,"who":"Alex","forge":"gitlab","message":{"t":"gh.labels","kind":"pull","number":5,"add":["a","a",false],"remove":["a","b"]}});
        let result = plan(&p);
        assert_eq!(result["notice"], "Alex labeled MR !5: +a −b");
        p["message"]["number"] = json!(9007199254740992_u64);
        assert!(plan(&p)["error"].is_string());
    }
    #[test]
    fn workflow_inputs_are_bounded_and_do_not_set_object_prototypes() {
        let i = inputs(
            &json!({"__proto__":"test","bad key":"bad","bool":true,"file.path":"ok","long":"🌱".repeat(1001)}),
        );
        assert_eq!(i.as_object().unwrap().len(), 2);
        assert_eq!(i["file.path"], "ok");
        assert_eq!(text(&i["long"]).encode_utf16().count(), 2000);
    }
}
