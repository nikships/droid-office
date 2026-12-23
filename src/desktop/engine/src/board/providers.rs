//! Translate GitHub CLI and GitLab GraphQL/REST records into the shared board
//! protocol. Project only public fields; never retain raw provider responses.
use super::{list, num, some, text, time_ms};
use regex::Regex;
use serde_json::{Value, json};
use std::{collections::HashSet, sync::LazyLock};

fn closes(body: &str, project: &str) -> Value {
    static CLOSING: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(?:clos(?:e[sd]?|ing)|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|implement(?:s|ed|ing)?)\b:?((?:[\s,]+(?:and\s+)?(?:#[0-9]+|https?://\S+?/-/(?:issues|work_items)/[0-9]+))+)").unwrap()
    });
    static ITEM: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)#([0-9]+)|(https?://\S+?)/-/(?:issues|work_items)/([0-9]+)").unwrap()
    });
    let base = project.trim_end_matches('/');
    let mut seen = HashSet::new();
    let mut out = vec![];
    for part in CLOSING.captures_iter(body) {
        for item in ITEM.captures_iter(&part[1]) {
            if let Some(url) = item.get(2)
                && !base.eq_ignore_ascii_case(url.as_str())
            {
                continue;
            }
            if let Some(n) = item
                .get(1)
                .or_else(|| item.get(3))
                .and_then(|m| m.as_str().parse::<u64>().ok())
                && n > 0
                && seen.insert(n)
            {
                out.push(n)
            }
        }
    }
    json!(out)
}
fn merge(detailed: &str, conflicts: bool) -> Value {
    if conflicts || detailed == "CONFLICT" {
        return json!({"mergeable":"CONFLICTING","mergeStateStatus":"DIRTY"});
    }
    let (status, why) = match detailed {
        "MERGEABLE" | "NOT_OPEN" => ("CLEAN", ""),
        "NEED_REBASE" => ("BEHIND", ""),
        "DRAFT_STATUS" => ("DRAFT", ""),
        "CI_MUST_PASS" | "CI_STILL_RUNNING" | "NOT_APPROVED" | "REQUESTED_CHANGES" => {
            ("BLOCKED", "")
        }
        "DISCUSSIONS_NOT_RESOLVED" => ("BLOCKED", "every thread must be resolved"),
        "COMMITS_STATUS" => ("BLOCKED", "the source branch has no commits or is missing"),
        "BLOCKED_STATUS" => ("BLOCKED", "it depends on another merge request"),
        "EXTERNAL_STATUS_CHECKS" => ("BLOCKED", "external status checks must pass"),
        "JIRA_ASSOCIATION" => ("BLOCKED", "its title or description must name a Jira issue"),
        "TITLE_NOT_MATCHING" => ("BLOCKED", "its title doesn't match the project's rule"),
        "LOCKED_PATHS" | "LOCKED_LFS_FILES" => ("BLOCKED", "it changes locked files"),
        "MERGE_TIME" => ("BLOCKED", "it's scheduled to merge later"),
        "SECURITY_POLICIES_VIOLATIONS" | "SECURITY_POLICY_PIPELINE_CHECK" => {
            ("BLOCKED", "a security policy is not met")
        }
        _ => return json!({"mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN"}),
    };
    let mut out = json!({"mergeable":"MERGEABLE","mergeStateStatus":status});
    if !why.is_empty() {
        out["blocked"] = json!(why)
    }
    out
}
fn id(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| v.to_string())
}
fn discussions(raw: &Value, url: &str, issue: bool) -> Value {
    let mut comments = vec![];
    let mut reviews = vec![];
    let mut lines = vec![];
    for d in list(raw) {
        let notes = list(&d["notes"]);
        let first = notes.iter().find(|n| n["system"] != true);
        for n in notes {
            let key = id(&n["id"]);
            let body = text(&n["body"]);
            let mut row = json!({"id":key,"body":body,"author":n["author"]["username"].as_str().unwrap_or("ghost"),
                "createdAt":text(&n["created_at"]),"url":format!("{url}#note_{key}")});
            let pos = &n["position"];
            if n["system"] == true {
                let lower = body.to_ascii_lowercase();
                let state = if lower.starts_with("approved this merge request") {
                    "APPROVED"
                } else if lower.starts_with("requested changes") {
                    "CHANGES_REQUESTED"
                } else {
                    continue;
                };
                row["body"] = json!("");
                row["state"] = json!(state);
                reviews.push(row);
            } else if !issue
                && (!text(&pos["new_path"]).is_empty() || !text(&pos["old_path"]).is_empty())
            {
                row["id"] = n["id"].clone();
                if let Some(parent) = first
                    && parent["id"] != n["id"]
                {
                    row["replyTo"] = parent["id"].clone()
                }
                row["path"] = json!(pos["new_path"].as_str().unwrap_or(text(&pos["old_path"])));
                let new = !pos["new_line"].is_null();
                row["line"] = pos[if new { "new_line" } else { "old_line" }].clone();
                row["side"] = json!(if new { "RIGHT" } else { "LEFT" });
                lines.push(row)
            } else {
                comments.push(row)
            }
        }
    }
    json!({"comments":comments,"reviews":reviews,"reviewComments":lines})
}
fn comments(v: &Value, reviews: bool) -> Value {
    list(v).iter().filter(|c|!reviews||!text(&c["body"]).trim().is_empty()||c["state"]!="COMMENTED").map(|c|{
        let mut out=json!({"id":id(&c["id"]),"author":c["author"]["login"].as_str().unwrap_or("ghost"),"body":text(&c["body"]),
            "createdAt":c["createdAt"].as_str().unwrap_or(text(&c["submittedAt"]))});
        some(&mut out,"url",&c["url"]);some(&mut out,"state",&c["state"]);out
    }).collect()
}
fn labels(v: &Value, lab: bool, description: bool) -> Value {
    list(v)
        .iter()
        .map(|l| {
            let color = if lab {
                let c = text(&l["color"]);
                if (4..=9).contains(&c.len())
                    && c.starts_with('#')
                    && c[1..].bytes().all(|b| b.is_ascii_hexdigit())
                {
                    c.to_owned()
                } else {
                    "#888888".into()
                }
            } else {
                format!("#{}", l["color"].as_str().unwrap_or("888888"))
            };
            let mut out =
                json!({"name":if lab&&!description{&l["title"]}else{&l["name"]},"color":color});
            if description && !text(&l["description"]).is_empty() {
                out["description"] = l["description"].clone()
            }
            out
        })
        .collect()
}
fn check_state(c: &Value, summary: bool) -> (&'static str, String, String) {
    let result = c["conclusion"]
        .as_str()
        .unwrap_or(text(&c["state"]))
        .to_ascii_uppercase();
    let status = text(&c["status"]).to_ascii_uppercase();
    let state = if matches!(
        result.as_str(),
        "FAILURE" | "ERROR" | "CANCELLED" | "TIMED_OUT" | "ACTION_REQUIRED"
    ) || !summary && result == "STARTUP_FAILURE"
    {
        "fail"
    } else if (!status.is_empty() && status != "COMPLETED")
        || (!summary && result.is_empty())
        || matches!(result.as_str(), "PENDING" | "EXPECTED")
    {
        "pending"
    } else if matches!(result.as_str(), "SKIPPED" | "NEUTRAL" | "STALE") {
        "skip"
    } else {
        "pass"
    };
    (state, result, status)
}
fn checks(v: &Value, lab: bool) -> &'static str {
    if lab {
        return match text(&v["headPipeline"]["status"]) {
            "" | "SKIPPED" => "none",
            "SUCCESS" => "pass",
            "FAILED" | "CANCELED" | "CANCELING" => "fail",
            _ => "pending",
        };
    }
    let all = list(&v["statusCheckRollup"]);
    if all.is_empty() {
        return "none";
    }
    let mut pending = false;
    for c in all {
        match check_state(c, true).0 {
            "fail" => return "fail",
            "pending" => pending = true,
            _ => {}
        }
    }
    if pending { "pending" } else { "pass" }
}
fn check(c: &Value, host: Option<&str>) -> Value {
    if let Some(host) = host {
        let state = match text(&c["status"]) {
            "SUCCESS" => "pass",
            "FAILED" if c["allowFailure"] == true => "skip",
            "FAILED" | "CANCELED" => "fail",
            "SKIPPED" | "MANUAL" => "skip",
            _ => "pending",
        };
        let stage = text(&c["stage"]["name"]);
        let name = text(&c["name"]);
        let mut out = json!({"name":if stage.is_empty(){name.to_owned()}else{format!("{stage} / {name}")},"state":state});
        if !text(&c["webPath"]).is_empty() {
            out["url"] = json!(format!("https://{host}{}", text(&c["webPath"])))
        }
        return out;
    }
    let (state, result, status) = check_state(c, false);
    let mut out = json!({"name":c["name"].as_str().or_else(||c["context"].as_str()).unwrap_or("check"),
        "state":state,"result":if result.is_empty(){&status}else{&result}});
    if state != "skip"
        && status == "COMPLETED"
        && let (Some(start), Some(end)) = (time_ms(&c["startedAt"]), time_ms(&c["completedAt"]))
        && end >= start
    {
        out["durationMs"] = json!(end - start)
    }
    for (key, field) in [
        ("workflow", "workflowName"),
        ("url", "targetUrl"),
        ("url", "detailsUrl"),
    ] {
        if !text(&c[field]).is_empty() {
            out[key] = c[field].clone()
        }
    }
    out
}
fn number(row: &Value, lab: bool) -> i64 {
    num(&row[if lab { "iid" } else { "number" }])
}
fn state(row: &Value, lab: bool, pull: bool) -> &str {
    if !lab {
        return text(&row["state"]);
    }
    match text(&row["state"]) {
        "closed" => "CLOSED",
        "merged" if pull => "MERGED",
        _ => "OPEN",
    }
}
fn decision(row: &Value, lab: bool) -> &str {
    if !lab {
        return text(&row["reviewDecision"]);
    }
    if list(&row["reviewers"]["nodes"])
        .iter()
        .any(|r| r["mergeRequestInteraction"]["reviewState"] == "REQUESTED_CHANGES")
    {
        "CHANGES_REQUESTED"
    } else if num(&row["approvalsLeft"]) > 0 {
        "REVIEW_REQUIRED"
    } else if !list(&row["approvedBy"]["nodes"]).is_empty() {
        "APPROVED"
    } else {
        ""
    }
}
fn body(row: &Value, lab: bool) -> &str {
    text(&row[if lab { "description" } else { "body" }])
}
fn pull_fields(out: &mut Value, row: &Value, lab: bool) {
    out["isDraft"] = json!(row[if lab { "draft" } else { "isDraft" }] == true);
    out["reviewDecision"] = json!(decision(row, lab));
    out["headRefName"] = row[if lab { "sourceBranch" } else { "headRefName" }].clone();
    out["baseRefName"] = row[if lab { "targetBranch" } else { "baseRefName" }].clone();
}
fn cards(p: &Value, lab: bool, pull: bool) -> Value {
    let mut seen = HashSet::new();
    list(&p["rows"]).iter().filter(|row|lab||!pull||seen.insert(number(row,lab))).map(|row|{
        let body=body(row,lab);
        let login=if lab{"username"}else{"login"};
        let nested=|key:&str|if lab{&row[key]["nodes"]}else{&row[key]};
        let mut out=json!({"number":number(row,lab),"title":row["title"],"state":state(row,lab,pull),
            "url":row[if lab{"webUrl"}else{"url"}],"author":text(&row["author"][login]),"labels":labels(nested("labels"),lab,false),
            "createdAt":row["createdAt"],"updatedAt":row["updatedAt"],"body":String::from_utf16_lossy(&body.encode_utf16().take(4000).collect::<Vec<_>>())});
        if pull{
            pull_fields(&mut out,row,lab);
            let oid=&row[if lab{"diffHeadSha"}else{"headRefOid"}];
            if oid.is_string(){out["headRefOid"]=oid.clone()}
            let stats=if lab{&row["diffStatsSummary"]}else{row};
            out["additions"]=json!(num(&stats["additions"]));out["deletions"]=json!(num(&stats["deletions"]));
            out["checks"]=json!(checks(row,lab));
            out["closes"]=if lab{closes(body,text(&p["project"]))}else{list(&row["closingIssuesReferences"]).iter().map(|i|num(&i["number"])).filter(|n|*n>0).map(Value::from).collect()};
        }else{
            out["assignees"]=list(nested("assignees")).iter().map(|a|a[login].clone()).collect();
            out["comments"]=json!(if lab{num(&row["userNotesCount"])}else{row["comments"].as_array().map_or_else(||num(&row["comments"]),|a|a.len() as i64)});
        }
        out
    }).collect()
}
fn detail(p: &Value, lab: bool, pull: bool) -> Value {
    let row = &p["row"];
    let mut out = json!({"number":number(row,lab),"state":state(row,lab,pull),"body":body(row,lab),"viewer":p["viewer"]});
    if !pull {
        out["comments"] = if lab {
            discussions(&json!([{"notes":p["notes"]}]), text(&p["url"]), true)["comments"].take()
        } else {
            comments(&row["comments"], false)
        };
        return out;
    }
    pull_fields(&mut out, row, lab);
    out["repo"] = p["repo"].clone();
    if lab {
        let mut status = merge(text(&row["detailedMergeStatus"]), row["conflicts"] == true);
        for key in ["mergeable", "mergeStateStatus", "blocked"] {
            if let Some(v) = status.get_mut(key) {
                out[key] = v.take()
            }
        }
        let mut notes = discussions(&p["discussions"], text(&p["url"]), false);
        for key in ["comments", "reviews", "reviewComments"] {
            out[key] = notes[key].take()
        }
        out["commits"] = json!(num(&row["commitCount"]));
        out["checks"] = list(&row["headPipeline"]["jobs"]["nodes"])
            .iter()
            .map(|c| check(c, Some(text(&p["host"]))))
            .collect();
    } else {
        for key in ["mergeable", "mergeStateStatus"] {
            out[key] = json!(row[key].as_str().unwrap_or("UNKNOWN"))
        }
        out["commits"] = json!(list(&row["commits"]).len());
        out["comments"] = comments(&row["comments"], false);
        out["reviews"] = comments(&row["reviews"], true);
        out["checks"] = list(&row["statusCheckRollup"])
            .iter()
            .map(|c| check(c, None))
            .collect();
        out["reviewComments"]=list(&p["lines"]).iter().map(|c|{
            let mut r=json!({"id":c["id"],"author":c["user"].as_str().unwrap_or("ghost"),"body":text(&c["body"]),
                "createdAt":c["created_at"],"url":c["html_url"],"path":c["path"],"line":c["line"],"side":if c["side"]=="LEFT"{"LEFT"}else{"RIGHT"}});
            some(&mut r,"replyTo",&c["in_reply_to_id"]);r
        }).collect()
    }
    out
}
pub(super) fn project(key: &str, p: Value) -> Result<Value, String> {
    let lab = p["forge"] == "gitlab";
    Ok(match key {
        "pulls" | "issues" => cards(&p, lab, key == "pulls"),
        "pullDetail" | "issueDetail" => detail(&p, lab, key == "pullDetail"),
        "comments" => comments(&p, false),
        "labels" => labels(&p["rows"], lab, p["description"] == true),
        "merge" => merge(text(&p["detailed"]), p["conflicts"] == true),
        "closes" => closes(text(&p["body"]), text(&p["project"])),
        "discussions" => discussions(&p["discussions"], text(&p["url"]), false),
        "repo" if lab => {
            let squash = text(&p["row"]["squash_option"]);
            let methods = match squash {
                "always" => vec!["squash"],
                "never" => vec!["merge"],
                "default_on" => vec!["squash", "merge"],
                _ => vec!["merge", "squash"],
            };
            json!({"nameWithOwner":p["row"]["path_with_namespace"].as_str().unwrap_or(text(&p["path"])),"methods":methods,"squashAlways":squash=="always"})
        }
        "repo" => {
            let mut methods = vec![];
            for (key, method) in [
                ("squashMergeAllowed", "squash"),
                ("mergeCommitAllowed", "merge"),
                ("rebaseMergeAllowed", "rebase"),
            ] {
                if p["row"][key] == true {
                    methods.push(method)
                }
            }
            if methods.is_empty() {
                methods = vec!["squash", "merge", "rebase"]
            }
            json!({"nameWithOwner":p["row"]["nameWithOwner"],"methods":methods})
        }
        _ => return Err(format!("Unknown provider action {key}")),
    })
}
