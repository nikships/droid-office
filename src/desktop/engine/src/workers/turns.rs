use super::{Value, json, text};

const CANCEL_MS: i64 = 3000;
const TYPED_REFRESH_MS: i64 = 15_000;

pub fn call(action: &str, p: Value) -> Result<Value, String> {
    let now = p["now"].as_i64().unwrap_or_default();
    let status = text(&p["status"]);
    let active = matches!(status, "working" | "needs_input");
    let age = |key: &str| {
        p[key]
            .as_i64()
            .map(|at| now.saturating_sub(at))
            .unwrap_or(i64::MAX)
    };
    Ok(match action {
        "transition" => {
            let next = text(&p["next"]);
            if status == next {
                return Ok(Value::Null);
            }
            let rested = matches!(next, "idle" | "done");
            let mut effect = json!({
                "clearTool":next!="working",
                "clearAsk":next!="needs_input",
                "clearQueue":!matches!(next,"working"|"needs_input"),
                "clearTodos":rested&&p["todos"]["done"].is_number()&&p["todos"]["done"].as_u64()>=p["todos"]["total"].as_u64(),
                "rested":rested,
                "acked":next!="needs_input"&&(next!="done"||p["open"]==true)
            });
            if matches!(next, "done" | "needs_input") {
                effect["waitingSince"] = json!(now);
            }
            if status == "needs_input" {
                effect["leftNeedsInputAt"] = json!(now);
            }
            effect
        }
        "input" => {
            json!({"typed":age("lastInputAt")>=TYPED_REFRESH_MS,"ack":status=="needs_input"&&p["acked"]==false})
        }
        "stop" => {
            let queued = p["queued"].as_u64().unwrap_or_default();
            let cleared = queued > 0 && p["empty"] == true;
            let advance = queued > 0 && !cleared;
            json!({"cleared":cleared,"advance":advance,"queued":if cleared{0}else{queued.saturating_sub(1)},
                "remind":!advance&&active&&p["replies"]==true&&p["stopActive"]!=true&&age("cancelAt")>=CANCEL_MS,
                "settle":!advance&&active&&(status=="working"||p["bootBlocked"]!=true)})
        }
        "hook" => hook(&p),
        "queue" => super::queue::resolve(&p),
        "blocking" => super::queue::blocking(&p),
        _ => return super::dispatch::call(action, &p),
    })
}

// Select the owner before changing hook timestamps or consuming any pending fork.
fn hook(p: &Value) -> Value {
    let event = text(&p["event"]);
    let session = text(&p["session"]);
    let caller = text(&p["caller"]);
    let current = text(&p["current"]);
    let start = event == "SessionStart";
    if session.is_empty() {
        return Value::Null;
    }
    if p["hired"] == true {
        if let Some(fork) = p["fork"].as_str() {
            if !start || !caller.is_empty() || p["source"] == "compact" || session == fork {
                return Value::Null;
            }
        } else if (p["status"] == "starting" || p["blocked"] == true) && session != current {
            return Value::Null;
        }
    }
    let child = start && !caller.is_empty();
    if child && !current.is_empty() && current != caller && p["knownCaller"] != true {
        return Value::Null;
    }
    let sub = child || p["knownSub"] == true;
    if !sub && !start && !current.is_empty() && session != current {
        return Value::Null;
    }
    json!({"child":child,"sub":sub})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pending_fork_rejects_parent_compaction_and_subsessions() {
        let mut p = json!({"event":"SessionStart","session":"parent","fork":"parent","hired":true});
        assert!(hook(&p).is_null());
        p["session"] = json!("new");
        p["source"] = json!("compact");
        assert!(hook(&p).is_null());
        p["source"] = json!("startup");
        assert_eq!(hook(&p)["sub"], false);
        p["caller"] = json!("parent");
        assert!(hook(&p).is_null());
    }
}
