//! PTY writes are split across a paste and a later submission. Recheck the
//! live process, prompt and queue after the delay, before allowing Enter.
mod delivery;
use super::{Reply, Value, json, number, rows, text};
use crate::workers::Workers;

pub fn call(action: &str, p: Value) -> Reply {
    Ok(match action {
        "edit" | "delete" | "clear" | "compose" | "hold" => return delivery::call(action, p),
        "cancel" => json!(
            p["attached"] == true
                && p["kind"] == "agent"
                && p["status"] == "working"
                && p["screen"] == "busy"
        ),
        "prepare" => {
            if !text(&p["question"]).is_empty() {
                return Ok(
                    json!({"body":p["question"],"queuedTurn":false,"submit":"\r","escape":false}),
                );
            }
            let mut plan = Workers::Turns.call("submit", p.clone())?;
            plan["submit"] = if plan["ctrlEnter"] == true {
                json!("\x1b[13;5u")
            } else {
                json!("\r")
            };
            if p["side"] == true {
                plan["escape"] = json!("\x1b");
                plan["delay"] = json!(150);
            }
            if plan["queuedTurn"] == true {
                plan["queued"] = json!(number(&p["queued"]) + 1)
            }
            plan["body"] = p["body"].clone();
            plan
        }
        "paste" => json!({"keys":format!("\x1b[200~{}\x1b[201~",text(&p["text"])),"delay":120}),
        "submit" => {
            if p["current"] != true {
                return Ok(Value::Null);
            }
            if p["asking"] == true {
                json!({"keys":"\x15","hold":true,"queued":number(&p["queued"]).saturating_sub(u64::from(p["pending"]==true))})
            } else {
                let mut plan = json!({"keys":p["submit"]});
                if p["group"].is_string() && p["status"] == "working" {
                    plan["sent"] = json!({"id":number(&p["seq"])+1,"text":p["text"],"group":p["group"],"at":p["now"]});
                    plan["trim"] = json!((number(&p["length"]) + 1).saturating_sub(32));
                }
                plan
            }
        }
        "interrupt" => {
            let active = p["kind"] == "agent" && p["status"] == "working";
            let busy = p["screen"] == "busy"
                || (p["activeTool"] == true && !matches!(text(&p["screen"]), "idle" | "asking"));
            json!({"active":active,"interrupt":active && busy,"deadline":number(&p["now"])+1200})
        }
        "interrupted" => {
            if p["status"] == "needs_input" || p["screen"] == "asking" {
                json!({"error":format!("{} opened an interactive prompt while stopping; check its terminal before sending",text(&p["name"]))})
            } else if p["current"] != true {
                json!({"error":"Worker is not running"})
            } else if p["status"] == "working"
                && p["screen"] != "idle"
                && number(&p["now"]) < number(&p["deadline"])
            {
                json!({"wait":40})
            } else {
                json!({})
            }
        }
        "queueGuard" => {
            let name = text(&p["name"]);
            if p["kind"] == "shell" {
                json!(format!(
                    "{name} is a shell: shells have no Droid message queue"
                ))
            } else if p["remote"] == true {
                json!(format!(
                    "{name} runs remotely and has no local message queue"
                ))
            } else {
                Value::Null
            }
        }
        "recover" => {
            let drained = number(&p["queued"]) < number(&p["before"]);
            let ended = p["wasWorking"] == true
                && (matches!(text(&p["status"]), "idle" | "done") || p["screen"] == "idle");
            let gone = p["present"] == true
                && p["review"] != true
                && p["matches"] != true
                && p["more"] == 0;
            if (drained || ended) && gone && p["held"] != true {
                json!({"delivered":true,"decrement":ended && !drained})
            } else if p["sent"] == true {
                json!({"refresh":p["status"]=="working" && !drained})
            } else {
                json!({"restore":p["preview"]!=true && p["present"]!=true && p["status"]=="working"})
            }
        }
        "launch" => {
            let mut args = vec![];
            if let Some(session) = p["provisioned"].as_str() {
                args.extend([
                    json!("resume"),
                    json!(session),
                    json!("--settings"),
                    p["settings"].clone(),
                ]);
            } else if p["shell"] == true {
                if p["login"] == true {
                    args.push(json!("-l"))
                }
            } else if p["provision"] != true {
                if p["ssh"] != true {
                    args.extend([json!("--settings"), p["settings"].clone()]);
                    if !text(&p["system"]).is_empty() {
                        args.extend([json!("--append-system-prompt-file"), p["system"].clone()])
                    }
                }
                args.extend([json!("--auto"), json!("high")])
            }
            if p["shell"] != true {
                args.extend_from_slice(rows(&p["args"]));
                args.extend_from_slice(rows(&p["session"]))
            }
            let mut out = json!({"args":args});
            if p["shell"] != true && !text(&p["first"]).is_empty() {
                out["prompt"] = json!({"text":p["first"],"at":p["now"]})
            }
            out
        }
        _ => return Err(format!("Unknown PTY effect {action}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_paste_is_never_submitted_to_a_replacement_process() {
        let mut p = json!({"current":false,"submit":"\r","pending":true,"queued":2});
        assert!(call("submit", p.clone()).unwrap().is_null());
        p["current"] = json!(true);
        p["asking"] = json!(true);
        let plan = call("submit", p).unwrap();
        assert_eq!(plan["keys"], "\x15");
        assert_eq!(plan["queued"], 1);
    }
}
