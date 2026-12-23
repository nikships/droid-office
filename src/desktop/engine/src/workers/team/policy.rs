//! Team commands produce a validated plan before the host touches a live worker.
//! Missing fields and explicit JSON null have different semantics for mutations.
use super::{HashSet, Value, json, rows, text};

fn no(status: u16, error: impl AsRef<str>) -> Value {
    json!({"status":status,"body":{"error":error.as_ref()}})
}
fn invalid(error: &str) -> Value {
    no(400, error)
}
fn watch(p: &Value) -> Value {
    let lead = &p["lead"];
    let b = &p["args"];
    if lead["lead"].is_string() {
        return no(
            403,
            "Subagents cannot watch floor workers; only leads and building agents use team_watch.",
        );
    }
    if b.get("watch").is_some_and(|v| !v.is_boolean()) {
        return invalid("watch takes true or false.");
    }
    let enable = b["watch"] != false;
    let all = rows(&p["workers"]);
    let candidates = || {
        all.iter()
            .filter(|w| w["id"] != lead["id"] && w["remote"] != true)
    };
    let exclusive = "Choose exactly one of worker, workers, or all: true.";
    let refs: Vec<Value> = if b["all"] == true {
        if b.get("worker").is_some() || b.get("workers").is_some() {
            return invalid(exclusive);
        }
        if enable {
            candidates()
                .filter(|w| !w["lead"].is_string() && w["cloud"] != true)
                .map(|w| w["id"].clone())
                .collect()
        } else {
            rows(&p["watched"]).to_vec()
        }
    } else if let Some(items) = b["workers"].as_array() {
        if items.is_empty() || b.get("worker").is_some() {
            return invalid(exclusive);
        }
        items.clone()
    } else if !text(&b["worker"]).trim().is_empty() {
        vec![b["worker"].clone()]
    } else {
        return invalid("Choose worker, workers, or all: true for team_watch.");
    };
    let mut seen = HashSet::new();
    let mut results = vec![];
    for item in refs {
        let raw = item.as_str().map(str::to_owned).unwrap_or_else(|| {
            if item.is_object() {
                "[object Object]".into()
            } else {
                item.to_string()
            }
        });
        let want = text(&item).trim().to_lowercase();
        if want.is_empty() {
            results.push(json!({"id":raw,"error":"Empty worker reference."}));
            continue;
        }
        if want == text(&lead["id"]).to_lowercase() {
            results.push(
                json!({"id":lead["id"],"name":lead["name"],"error":"You cannot watch yourself."}),
            );
            continue;
        }
        let mut matches = candidates().filter(|w| {
            let name = text(&w["name"]);
            text(&w["id"]).to_lowercase() == want
                || name.to_lowercase() == want
                || name
                    .strip_suffix(" 🐚")
                    .is_some_and(|n| n.to_lowercase() == want)
        });
        let Some(w) = matches.next() else {
            results
                .push(json!({"id":raw,"error":format!("No worker called {raw} on this floor.")}));
            continue;
        };
        if matches.next().is_some() {
            results.push(json!({"id":raw,"error":format!("{raw} matches multiple workers on this floor; use the worker id.")}));
            continue;
        }
        let id = text(&w["id"]);
        if !seen.insert(id) {
            continue;
        }
        let name = text(&w["name"]);
        let mut result = json!({"id":id,"name":name});
        if w["lead"] == lead["id"] {
            if enable {
                result["watching"] = json!(true);
                result["note"] = json!("Already reporting to you as your subagent.");
            } else {
                result["error"] = json!(format!(
                    "{name} is your hired subagent, not a watched independent worker. You cannot unwatch a hire."
                ));
            }
        } else if w["lead"].is_string() && enable {
            let boss = all
                .iter()
                .chain([lead])
                .find(|v| v["id"] == w["lead"])
                .map(|v| text(&v["name"]))
                .unwrap_or(text(&w["lead"]));
            result["error"] = json!(format!(
                "{name} is a subagent of {boss}, not an independent floor worker."
            ));
        } else {
            result["watching"] = json!(enable);
        }
        results.push(result);
    }
    if results.is_empty() {
        return json!({"watch":enable,"results":[],"note":if enable {"No independent workers on this floor to watch."}else{"You were not watching any workers on this floor."}});
    }
    if results.iter().all(|v| v["error"].is_string()) {
        if results.len() == 1 {
            let msg = text(&results[0]["error"]);
            return no(
                if msg.starts_with("No worker called") {
                    404
                } else {
                    409
                },
                msg,
            );
        }
        return no(
            409,
            results
                .iter()
                .map(|r| {
                    format!(
                        "{}: {}",
                        r["name"].as_str().unwrap_or(text(&r["id"])),
                        text(&r["error"])
                    )
                })
                .collect::<Vec<_>>()
                .join("\n"),
        );
    }
    json!({"watch":enable,"results":results})
}

fn cannot_hire(p: &Value) -> Value {
    if p["subagent"] == true {
        let boss = p["boss"].as_str().unwrap_or("your lead");
        return json!(format!(
            "You're a subagent of {boss}, and subagents can't hire their own: do your task yourself, or ask {boss} with team_report and question: true"
        ));
    }
    if p["ssh"] == true {
        return json!(
            "SSH workers cannot hire office subagents: do the focused task itself in the remote checkout, or ask the owner to hire a local worker"
        );
    }
    if p["building"] == true {
        return Value::Null;
    }
    if p["on"] != true {
        return json!("Subagents are turned off in this office (⚙️ Settings → Subagents & visits)");
    }
    if p["kind"] != "agent" {
        return json!("Only agents hire subagents");
    }
    Value::Null
}

fn merge(b: &Value, p: &Value) -> Value {
    if p["git"] != true {
        return invalid("Integration requires a Git floor.");
    }
    if b.get("mode")
        .is_some_and(|m| m != "merge" && m != "cherry-pick")
    {
        return invalid("mode takes merge or cherry-pick.");
    }
    let target = text(&b["target"]).trim();
    if b.get("target").is_some() && target.is_empty() {
        return invalid("target takes an existing local branch.");
    }
    if let Some(v) = b.get("commits") {
        let commits = rows(v);
        if !(1..=1000).contains(&commits.len())
            || commits
                .iter()
                .any(|c| !(1..=200).contains(&text(c).encode_utf16().count()))
        {
            return invalid("commits takes 1–1000 commit revisions in application order.");
        }
        if b["mode"] != "cherry-pick" {
            return invalid("commits requires mode: cherry-pick.");
        }
    }
    if p["building"] == true && target.is_empty() {
        return invalid(
            "Building agents have no branch: name the target local branch to integrate into.",
        );
    }
    let mut plan = json!({"mode":b.get("mode").unwrap_or(&json!("merge"))});
    if !target.is_empty() {
        plan["target"] = json!(target)
    }
    if let Some(commits) = b.get("commits") {
        plan["commits"] = commits.clone()
    }
    plan
}

pub(super) fn plan(action: &str, p: &Value) -> Value {
    let b = &p["args"];
    let name = text(&p["name"]);
    let state = text(&p["state"]);
    let mine = p["mine"] == true;
    if matches!(action, "merge" | "pr" | "send") && !mine && p["control"] != true {
        let permission = match action {
            "send" => format!(
                "only a building agent can message it directly. To reach {name}, use visit_message if Visits are on for you, or ask the owner."
            ),
            "merge" => "only its lead or a building agent can integrate it.".into(),
            _ => "only its lead or a building agent can open PRs for it.".into(),
        };
        return no(
            403,
            format!(
                "{name} is an independent floor worker: floor peers can watch and inspect it, while {permission}"
            ),
        );
    }
    match action {
        // A path identifies a worker only by the canonical checkout. A missing
        // match may be a retained worktree: the caller still checks Git registration.
        "handoffOwner" => {
            let Ok(path) = std::fs::canonicalize(text(&p["path"])) else {
                return Value::Null;
            };
            rows(&p["workers"])
                .iter()
                .find(|w| std::fs::canonicalize(text(&w["cwd"])).is_ok_and(|v| v == path))
                .map(|w| w["id"].clone())
                .unwrap_or_default()
        }
        "hireRefs" => {
            let invalid_ref = |s: &str| {
                s.is_empty()
                    || s.starts_with('-')
                    || s.chars().any(|c| c.is_whitespace() || c == '\u{feff}')
            };
            if let Some(branch) = p["branch"].as_str()
                && (p["worktree"] != true
                    || branch.encode_utf16().count() > 200
                    || invalid_ref(branch))
            {
                return invalid("branch requires a fresh worktree and a valid local branch name");
            }
            if let Some(from) = p["from"].as_str() {
                if p["worktree"] != true {
                    return invalid(
                        "from is where a subagent’s own worktree starts: hire it with a worktree, or leave from out",
                    );
                }
                if from.encode_utf16().count() as u64 > p["max"].as_u64().unwrap_or_default()
                    || invalid_ref(from)
                {
                    return invalid(&format!(
                        "from takes a branch, tag or commit (got {})",
                        text(&p["preview"])
                    ));
                }
            }
            Value::Null
        }
        "watch" => watch(p),
        "cannotHire" => cannot_hire(p),
        "hire" => {
            if p["building"] != true
                && p["max"]
                    .as_u64()
                    .is_some_and(|max| p["count"].as_u64().unwrap_or_default() >= max)
            {
                return no(
                    409,
                    format!(
                        "You have {} subagents, the most one lead has at once in this office. {}",
                        p["count"],
                        text(&p["finish"])
                    ),
                );
            }
            if b["worktree"] == true && p["git"] != true {
                return invalid(
                    "This floor's project isn't a git checkout, so subagents can't have worktrees: set worktree: false in team_hire",
                );
            }
            json!({"worktree":p["git"]==true && b["worktree"].as_bool().unwrap_or(b["structured"]==true||p["worktree"]==true)})
        }
        "merge" => merge(b, p),
        "pr" => {
            if p["git"] != true || p["pulls"] != true {
                return invalid("This floor cannot open pull requests.");
            }
            if text(&p["title"]).is_empty() {
                return invalid("Provide the pull request title.");
            }
            let base = text(&b["base"]).trim();
            let err = "base takes a target branch without a leading dash.";
            if b.get("base").is_some() && base.is_empty() {
                return invalid(err);
            }
            let Some(raw) = (!base.is_empty())
                .then_some(base)
                .or_else(|| p["fallback"].as_str())
            else {
                return json!({});
            };
            let clean = raw.strip_prefix("origin/").unwrap_or(raw);
            if clean.starts_with('-') {
                return invalid(err);
            }
            json!({"base":clean})
        }
        "diff" => {
            if p["git"] != true {
                return invalid(
                    "Worker diffs require a Git floor; plain folders cannot inspect an enclosing checkout.",
                );
            }
            if b.get("commits")
                .is_some_and(|v| !matches!(v.as_u64(), Some(1..=1000)))
            {
                return invalid("commits takes the last 1–1000 commits through HEAD.");
            }
            if b.get("base").is_some_and(|v| !v.is_string()) {
                return invalid("base takes a branch, tag or commit.");
            }
            if b.get("base").is_some() && b.get("commits").is_some() {
                return invalid("Choose base or commits, not both.");
            }
            b.clone()
        }
        "dismiss" => {
            if !mine {
                return no(
                    409,
                    format!(
                        "{name} is a watched floor worker, not your hired subagent. Call team_watch with watch: false to stop watching, or office_send_home only when the owner asks to dismiss it."
                    ),
                );
            }
            for key in ["pruneWorktree", "keepBranch"] {
                if b.get(key).is_some_and(|v| !v.is_boolean()) {
                    return invalid(&format!("{key} takes true or false."));
                }
            }
            if b["keepBranch"] == false && b["pruneWorktree"] != true {
                return invalid("keepBranch: false requires pruneWorktree: true.");
            }
            let safe = b.get("keepBranch").is_some() || b.get("pruneWorktree").is_some();
            if safe && p["available"] != true {
                return no(
                    409,
                    "Safe worktree cleanup is unavailable on this floor; no worker was dismissed",
                );
            }
            json!({"safe":safe,"prune":b["pruneWorktree"]==true,"keep":b["keepBranch"]!=false})
        }
        "send" => match state {
            "starting" => no(
                409,
                format!("{name} is still starting up: try again in a few seconds"),
            ),
            "needs_input" => no(
                409,
                format!(
                    "{name} is waiting on an answer in its own terminal ({}): someone has to answer it there, so tell the person",
                    p["activity"].as_str().unwrap_or("a prompt")
                ),
            ),
            "working" if p["urgent"] == true => json!("interrupt"),
            "working" => json!("notice"),
            "offline" | "exited" => json!("resume"),
            _ => json!("prompt"),
        },
        "siblings" => {
            let mut notify = vec![];
            let mut skipped = vec![];
            for w in rows(&p["team"]) {
                if w["id"] == p["sender"] || w["status"] != "working" || w["spoke"] == true {
                    continue;
                }
                if p["allow"].is_array() && !rows(&p["allow"]).contains(&w["id"]) {
                    skipped.push(&w["id"])
                } else {
                    notify.push(&w["id"])
                }
            }
            json!({"notify":notify,"skipped":skipped})
        }
        "nudge" => {
            if !matches!(state, "idle" | "done") && !(state == "working" && p["background"] == true)
            {
                return json!("held");
            }
            if let (Some(now), Some(at), Some(delay)) =
                (p["now"].as_i64(), p["at"].as_i64(), p["typing"].as_i64())
                && now.saturating_sub(at) < delay
            {
                return json!("retry");
            }
            json!("deliver")
        }
        "report" => {
            if let Some(sha) = b.get("pushedSha") {
                let sha = text(sha);
                if !(40..=64).contains(&sha.len())
                    || !sha
                        .bytes()
                        .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
                {
                    return invalid("pushedSha takes a full hexadecimal commit SHA.");
                }
            }
            if let Some(url) = b.get("prUrl")
                && (text(url).encode_utf16().count() > 2000 || url::Url::parse(text(url)).is_err())
            {
                return invalid("prUrl takes a valid URL of at most 2000 characters.");
            }
            let question = b["question"] == true;
            let progress = b["progress"] == true;
            if b.get("options").is_some() && !question {
                return invalid(
                    "options are only for a question: add question: true, or leave options out of a report.",
                );
            }
            if b.get("progress").is_some_and(|v| !v.is_boolean()) {
                return invalid("progress takes true or false.");
            }
            if question && progress {
                return invalid(
                    "A question already ends your turn waiting on an answer: leave progress out, or send the progress report separately.",
                );
            }
            json!({"question":question,"progress":progress,"resultStatus":if question{"blocked"}else if progress{"partial"}else{"ok"}})
        }
        _ => unreachable!(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn controls_are_narrower_than_watch_permissions() {
        let workers = json!([{"id":"a","name":"Mine","lead":"me"},{"id":"b","name":"Independent 🐚"},{"id":"c","name":"Cloud","cloud":true},{"id":"d","name":"Other","lead":"x"}]);
        let p = json!({"workers":workers,"lead":{"id":"me"},"args":{"all":true}});
        assert_eq!(
            plan("watch", &p)["results"],
            json!([{"id":"b","name":"Independent 🐚","watching":true}])
        );
        let mut refs = p;
        refs["args"] = json!({"workers":["a","Independent","b","d"]});
        let watched = plan("watch", &refs);
        assert_eq!(rows(&watched["results"]).len(), 3);
        assert!(watched["results"][0]["note"].is_string());
        assert!(watched["results"][2]["error"].is_string());
        for action in ["send", "merge", "pr"] {
            assert_eq!(
                plan(action, &json!({"name":"B","mine":false}))["status"],
                403
            );
        }
        assert_eq!(
            plan("dismiss", &json!({"name":"B","control":true}))["status"],
            409
        );
    }
    #[test]
    fn reject_unsafe_or_partial_mutations() {
        let mut input =
            json!({"mine":true,"git":true,"pulls":true,"available":true,"title":"Review"});
        for (action, args) in [
            ("dismiss", json!({"pruneWorktree":null})),
            ("dismiss", json!({"keepBranch":false})),
            ("pr", json!({"base":"origin/-bad"})),
            ("merge", json!({"commits":["a"]})),
            ("merge", json!({"mode":"cherry-pick","commits":["a",false]})),
            ("diff", json!({"commits":5,"base":"main"})),
            ("report", json!({"progress":true,"question":true})),
        ] {
            input["args"] = args;
            assert_eq!(plan(action, &input)["status"], 400);
        }
        input["args"] = json!({"pruneWorktree":true});
        assert_eq!(
            plan("dismiss", &input),
            json!({"safe":true,"prune":true,"keep":true})
        );
    }
    #[test]
    fn urgent_does_not_answer_a_waiting_terminal() {
        assert_eq!(
            plan(
                "send",
                &json!({"mine":true,"urgent":true,"state":"needs_input"})
            )["status"],
            409
        );
        assert_eq!(
            plan(
                "send",
                &json!({"mine":true,"urgent":true,"state":"working"})
            ),
            "interrupt"
        );
        assert_eq!(
            plan("send", &json!({"mine":true,"state":"offline"})),
            "resume"
        );
        assert_eq!(
            plan(
                "nudge",
                &json!({"state":"done","at":45,"now":60,"typing":20})
            ),
            "retry"
        );
    }
}
