//! The host verifies hook provenance before calling this policy. Session
//! changes, idle prompts, and delayed stop observations use live worker state.
mod commands;
use super::{Reply, Value, json, number, rows, text};

pub(super) fn call(action: &str, p: Value) -> Reply {
    let status = text(&p["status"]);
    let event = text(&p["event"]);
    let session = &p["session"];
    let now = number(&p["now"]);
    let working = status == "working";
    let asking = status == "needs_input";
    let other = p["askingSession"].is_string() && p["askingSession"] != *session;
    Ok(match action {
        "enter" | "stop" | "tool" | "notify" | "outcome" | "todos" => {
            return commands::call(action, p);
        }
        "session" => {
            let source = text(&p["source"]);
            let rewind = p["rewind"] == true
                || (p["fork"].is_object()
                    && p["fork"]["from"] == p["current"]
                    && now < number(&p["fork"]["until"]));
            let clear = source == "clear"
                || (!rewind && !text(&p["current"]).is_empty() && p["current"] != *session);
            let idle =
                p["notification"] == "idle_prompt" && (working || (asking && p["blocked"] != true));
            let complete = p["toolInProgress"].is_string()
                && (text(&p["tool"]).is_empty() || p["toolInProgress"] == p["tool"]);
            let child_done = asking && other;
            json!({
            "endBackground":!matches!(event,"Notification"|"Stop"),
            "compact":event=="SessionStart" && source=="compact",
            "clear":clear,
            "explicitClear":source=="clear",
            "idle":idle,
            "complete":complete,
            "afterTask":p["legacy"]==true && child_done && p["tool"]=="Task",
            "childDone":child_done,
            "refresh":matches!(event,"SessionStart"|"UserPromptSubmit"|"Stop")
            })
        }
        "prompt" => {
            let task = text(&p["task"]);
            if p["lead"] == true
                && !p["activity"].as_bool().unwrap_or_default()
                && !task.is_empty()
                && text(&p["prompt"]).contains(task)
            {
                p["task"].clone()
            } else {
                p["prompt"].clone()
            }
        }
        "settle" => json!(
            matches!(status, "working" | "needs_input")
                && p["screen"] != "asking"
                && !(p["screen"] == "busy"
                    && now.saturating_sub(number(&p["outputAt"])) < number(&p["grace"]))
        ),
        "background" => {
            if !working || p["session"].is_null() || p["ssh"] == true || p["remote"] == true {
                return Ok(json!("ignore"));
            }
            if p["at"] == now {
                return Ok(json!("hold"));
            }
            if !p["pending"].is_boolean() {
                json!("probe")
            } else if p["pending"] == true {
                json!(if p["at"].is_null() { "first" } else { "extend" })
            } else if p["at"].is_number()
                && now.saturating_sub(number(&p["at"])) < number(&p["grace"])
            {
                json!("hold")
            } else {
                json!("clear")
            }
        }
        "working" => {
            if p["finished"] == true {
                json!(
                    asking
                        && p["askingSession"] == *session
                        && (p["askingTool"].is_null() || p["askingTool"] == p["tool"])
                )
            } else {
                json!(!asking || !other)
            }
        }
        "reply" => {
            let notes = rows(&p["notes"]);
            if notes.is_empty() {
                return Ok(Value::Null);
            }
            let mut note = notes.iter().map(text).collect::<Vec<_>>().join("\n\n");
            let prefix = text(&p["prefix"]);
            if !note.starts_with(prefix) {
                note = format!("{prefix} notice:\n{note}")
            }
            let reply = match event {
                "PreToolUse" => {
                    json!({"hookSpecificOutput":{"hookEventName":event,"permissionDecision":"deny","permissionDecisionReason":note}})
                }
                "Stop" => json!({"decision":"block","reason":note}),
                _ => json!({"hookSpecificOutput":{"hookEventName":event,"additionalContext":note}}),
            };
            json!(reply.to_string())
        }
        _ => return Err(format!("Unknown worker hook action {action}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unrelated_child_cannot_release_prompt() {
        let p = json!({"status":"needs_input","askingSession":"main","session":"child","finished":true,"tool":"AskUser"});
        assert_eq!(call("working", p).unwrap(), false);
    }
    #[test]
    fn background_completion_leaves_space_for_wake_turn() {
        let mut p = json!({"status":"working","session":"main","now":1250,"at":1000,"grace":500,"pending":false});
        assert_eq!(call("background", p.clone()).unwrap(), "hold");
        p["now"] = json!(1500);
        assert_eq!(call("background", p).unwrap(), "clear");
    }
}
