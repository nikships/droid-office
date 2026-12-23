//! Plans returned to the host are applied synchronously. Re-evaluate at
//! asynchronous boundaries to respect menu, queue, and provisioning races.
use super::{Value, json, rows, text};

pub fn call(action: &str, p: &Value) -> Result<Value, String> {
    let agent = p["kind"] == "agent";
    let status = text(&p["status"]);
    let working = status == "working";
    let interactive = working && agent && p["background"] != true;
    let busy = p["attached"] == true || p["preparing"] == true || p["provisioning"] == true;
    let session = !text(&p["session"]).is_empty();
    let name = text(&p["name"]);
    Ok(match action {
        "admit" => admit(p),
        "seat" => seat(p),
        "wake" => json!(!busy && p["remote"] != true),
        "resume" => {
            if p["ssh"] == true && p["pictures"] == true {
                json!({"error":"Pictures are not available to SSH workers yet"})
            } else if busy {
                json!({"error":"Worker is already running"})
            } else {
                json!({"carry":agent && session && p["interrupted"]==true && p["pictures"]!=true && p["prompt"]!=true,"brief":!session})
            }
        }
        "launch" => {
            let shell = p["kind"] == "shell";
            let ssh = p["ssh"] == true;
            let fork = p["fork"].is_string() && !ssh;
            let provision = !shell && !ssh && !session && !fork && p["provisioner"] == true;
            let mut args = vec![];
            if !shell {
                if session {
                    if p["hired"] == true {
                        args.extend([json!("--cwd"), p["cwd"].clone()]);
                    }
                    args.extend([json!("--resume"), p["session"].clone()]);
                } else if fork {
                    args.extend([
                        json!("--cwd"),
                        p["cwd"].clone(),
                        json!("--fork"),
                        p["fork"].clone(),
                    ]);
                }
            }
            json!({"provision":provision,"args":args,"shell":shell})
        }
        "prompt" => {
            let urgent = p["urgent"] == true;
            if !urgent && p["attached"] != true {
                json!("Worker is not running")
            } else if p["rewind"] == true {
                json!(format!("{name} is rewinding its conversation"))
            } else if p["changing"] == true {
                json!(format!(
                    "{name} is changing a setting. Try again in a moment."
                ))
            } else if urgent && status == "starting" {
                json!(format!(
                    "{name} is still starting up: try again in a few seconds"
                ))
            } else if urgent && status == "needs_input" {
                let activity = p["activity"].as_str().unwrap_or("a prompt");
                json!(format!(
                    "{name} is waiting on an answer in its own terminal ({activity}): someone has to answer it there"
                ))
            } else if p["avoidMenu"] == true && p["asking"] == true {
                json!(format!(
                    "{name} is waiting on an answer in its own terminal. Nothing was sent."
                ))
            } else {
                Value::Null
            }
        }
        "submit" => {
            let ctrl = agent && p["queue"] == true;
            let mut plan = json!({"ctrlEnter":ctrl,"queuedTurn":ctrl&&working});
            if interactive {
                plan["pendingGroup"] = if ctrl {
                    json!("queued")
                } else {
                    json!("steering")
                };
            }
            plan
        }
        "notice" => json!(
            interactive
                && p["attached"] == true
                && p["blocked"] != true
                && p["supported"] == true
                && p["content"] == true
        ),
        "flush" => {
            if p["waiting"] != true
                || p["launch"] == true
                || p["current"] != true
                || p["attached"] != true
            {
                Value::Null
            } else if p["rewind"] == true || p["changing"] == true {
                json!(250)
            } else if !matches!(status, "done" | "idle") {
                Value::Null
            } else {
                // Do not interrupt someone composing their next prompt.
                let last = p["lastInputAt"].as_i64().unwrap_or_default();
                let now = p["now"].as_i64().unwrap_or_default();
                json!(last.saturating_add(5000).saturating_sub(now).max(0))
            }
        }
        "promote" => promote(p),
        _ => return Err(format!("unknown worker action: {action}")),
    })
}

fn admit(p: &Value) -> Value {
    let agent = p["kind"] == "agent";
    let ssh = p["ssh"] == true;
    if p["closing"] == true {
        return json!("The office is closing");
    }
    if !p["resume"].is_null() && !p["fork"].is_null() {
        return json!("Choose either resume or fork, not both");
    }
    if let Some(id) = p["resume"].as_str().or_else(|| p["fork"].as_str())
        && (id.is_empty() || !agent || ssh || p["lead"] == true)
    {
        return json!("Only a local standalone Droid can resume or fork a saved session");
    }
    if ssh
        && (!agent
            || p["worktree"] == true
            || p["repositories"] != 0
            || p["lead"] == true
            || p["from"] == true
            || p["branch"] == true)
    {
        return json!(
            "An SSH worker uses one existing remote folder, without worktrees or subagents"
        );
    }
    if ssh && p["pictures"] == true {
        return json!(
            "Pictures are not available to SSH workers yet: send text, or paste the picture on the remote computer"
        );
    }
    Value::Null
}
fn seat(p: &Value) -> Value {
    let worktree = p["worktree"] == true;
    let lead = p["lead"] == true;
    let agent = p["kind"] == "agent";
    let repos = p["repositories"].as_u64().unwrap_or_default();
    let max = p["maximum"].as_u64().unwrap_or_default();
    if p["exists"] != true {
        return json!("Unknown desk");
    }
    if p["occupied"] == true {
        return if p["beanbag"] == true {
            json!("That bean bag is taken")
        } else {
            json!("That desk is taken")
        };
    }
    if p["plain"] == true && worktree {
        return json!(
            "This floor is a plain folder, not a git checkout, so workers can't have worktrees"
        );
    }
    if repos > 0 && (!agent || !worktree) {
        return json!("Only a worker in its own worktree can work in other repositories too");
    }
    if repos > max {
        return json!(format!(
            "A worker can take on at most {max} other repositories"
        ));
    }
    if p["from"] == true && (!lead || !worktree) {
        return json!("Only a subagent in its own worktree starts from a branch its lead picks");
    }
    if p["branch"] == true && (!lead || !worktree || repos > 0) {
        return json!("A named branch requires a subagent with one fresh worktree");
    }
    if lead {
        if p["boss"] != true {
            return json!("Its lead has left");
        }
        if p["nested"] == true {
            return json!("A subagent can't hire subagents of its own");
        }
        if !agent {
            return json!("A subagent is an agent at a desk or a bean bag");
        }
    }
    Value::Null
}

fn promote(p: &Value) -> Value {
    let items = rows(&p["items"]);
    if items.is_empty() {
        return json!([]);
    }
    if !p["index"].is_null() {
        return match p["index"].as_u64() {
            Some(i) if i > 0 && i <= items.len() as u64 => json!([i - 1]),
            _ => json!([]),
        };
    }
    let after = |i: usize| items[i]["delivery"] == "after_turn";
    let mut indices = 0..items.len();
    if p["all"] != true {
        return json!([indices.find(|&i| after(i)).unwrap_or_default()]);
    }
    let selected: Vec<_> = indices
        .clone()
        .filter(|&i| {
            p["urgent"] == true
                || after(i)
                || (items[i]["source"] == "outbox" && p["status"] != "working")
        })
        .collect();
    if selected.is_empty() {
        json!(indices.collect::<Vec<_>>())
    } else {
        json!(selected)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn attachments_supersede_carry_on_and_forks_do_not_provision() {
        let mut p = json!({"kind":"agent","session":"saved","interrupted":true,"pictures":true});
        assert_eq!(call("resume", &p).unwrap()["carry"], false);
        p["pictures"] = json!(false);
        assert_eq!(call("resume", &p).unwrap()["carry"], true);
        let launch = call(
            "launch",
            &json!({"kind":"agent","fork":"old","cwd":"/dir","provisioner":true}),
        )
        .unwrap();
        assert_eq!(launch["provision"], false);
        assert_eq!(launch["args"], json!(["--cwd", "/dir", "--fork", "old"]));
    }
    #[test]
    fn outbox_respects_typing_and_urgent_promotion_preserves_order() {
        let mut p = json!({"status":"idle","attached":true,"current":true,"waiting":true,"lastInputAt":10_000,"now":13_000});
        assert_eq!(call("flush", &p).unwrap(), 2000);
        p["status"] = json!("working");
        assert!(call("flush", &p).unwrap().is_null());
        p["items"] = json!([{"source":"outbox"},{"delivery":"steering"},{"delivery":"after_turn"}]);
        p["all"] = json!(true);
        assert_eq!(promote(&p), json!([2]));
        p["urgent"] = json!(true);
        assert_eq!(promote(&p), json!([0, 1, 2]));
    }
}
