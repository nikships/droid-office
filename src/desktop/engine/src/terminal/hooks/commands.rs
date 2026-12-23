//! Hook sequencing is common to live hooks and spool replay. Only a live
//! command with a supported version may consume a pending message or reply.
use super::{Reply, Value, json, number, rows, text};
use crate::{terminal::clip, workers::Workers};
use regex::Regex;
use std::{path::Path, sync::LazyLock};

fn enter(p: Value) -> Reply {
    let event = text(&p["event"]);
    if p["kind"] != "agent" || p["reported"] != event || !rows(&p["events"]).contains(&p["event"]) {
        return Ok(Value::Null);
    }
    let route = Workers::Turns.call("hook", p.clone())?;
    if route.is_null() {
        return Ok(Value::Null);
    }
    let sub = route["sub"] == true;
    let mut inputs = p.clone();
    inputs["fork"] = p["rewindFork"].clone();
    let mut plan = super::call("session", inputs)?;
    let live = p["version"].is_number();
    plan["child"] = route["child"].clone();
    plan["sub"] = json!(sub);
    plan["replies"] = json!(!sub && live && number(&p["version"]) >= number(&p["supported"]));
    plan["hookAt"] = if live {
        p["now"].clone()
    } else {
        p["at"].clone()
    };
    if !sub {
        let path = Path::new(text(&p["transcript"]));
        let file = format!("{}.jsonl", text(&p["session"]));
        if path.is_absolute() && path.file_name().and_then(|n| n.to_str()) == Some(&file) {
            plan["transcript"] = p["transcript"].clone()
        }
    } else {
        plan["refresh"] = json!(false);
        plan["endBackground"] = json!(false);
    }
    let op = match event {
        "PreToolUse" => "startTool",
        "PostToolUse" => "finishTool",
        "Stop" if sub => "endTool",
        "Notification" if !sub && plan["idle"] == true => "idle",
        "Notification" => "notify",
        "SessionStart" | "UserPromptSubmit"
            if sub && matches!(text(&p["status"]), "done" | "idle") =>
        {
            "working"
        }
        _ if sub => "ignore",
        "SessionStart" if plan["compact"] == true => "compacted",
        "SessionStart" => "start",
        "UserPromptSubmit" => "prompt",
        "Stop" => "stop",
        "SubagentStop" => "childDone",
        "PreCompact" => "compacting",
        _ => "ignore",
    };
    plan["operation"] = json!(op);
    plan["refreshAfter"] = json!(!sub || live);
    if event == "SessionStart" && plan["replies"] == true && p["hired"] == true {
        plan["identity"] = json!(format!(
            "You are now {}, a standalone worker. Use your current working directory and Office identity, not any previous worker, team or checkout from this conversation.",
            text(&p["name"])
        ))
    }
    if op == "childDone" && (plan["childDone"] == true || p["status"] == "working") {
        let task = p["taskName"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("A subagent");
        let error = if text(&p["taskError"]).is_empty() {
            ""
        } else {
            " with an error"
        };
        plan["activity"] = json!(clip(&format!("{task} finished{error}"), 80))
    }
    Ok(plan)
}
fn stop(p: Value) -> Reply {
    let mut plan = Workers::Turns.call("stop", p.clone())?;
    let mut sent = rows(&p["sent"]).to_vec();
    if plan["cleared"] == true {
        sent.retain(|s| s["group"] != "queued")
    } else if plan["advance"] == true
        && let Some(i) = sent.iter().position(|s| s["group"] == "queued")
    {
        sent.remove(i);
    }
    plan["sent"] = Value::Array(sent);
    Ok(plan)
}
fn tool(p: &Value) -> Reply {
    let sub = p["sub"] == true;
    let tool = &p["tool"];
    if p["isAsk"] == true {
        let questions = rows(&p["questions"]);
        let mut result = json!({"asking":{"session":p["session"],"tool":tool}});
        if let Some(first) = questions.first() {
            let mut message = text(&first["question"]).to_owned();
            if questions.len() > 1 {
                message.push_str(&format!(" (+{} more)", questions.len() - 1))
            }
            result["activity"] = json!(clip(&message, 80));
            result["ask"] = json!({"kind":"question","questions":questions});
            if sub {
                result["ask"]["sub"] = json!(true)
            }
        }
        return Ok(result);
    }
    let mut plan = json!({"working":super::call("working",p.clone())?});
    if !sub {
        plan["current"] =
            json!({"name":tool.as_str().unwrap_or("tool"),"summary":p["summary"],"at":p["now"]})
    }
    Ok(plan)
}
fn notify(p: &Value) -> Value {
    if !matches!(
        text(&p["notification"]),
        "permission_prompt" | "elicitation_dialog"
    ) {
        return Value::Null;
    }
    let mut plan = json!({"asking":{"session":p["session"]}});
    if p["tool"].is_string() {
        plan["asking"]["tool"] = p["tool"].clone()
    }
    let label = if p["notification"] == "permission_prompt" && p["permission"].is_object() {
        plan["ask"] = p["permission"].clone();
        text(&p["line"])
    } else if p["status"] == "needs_input" && p["question"] == true && p["activity"].is_string() {
        text(&p["activity"])
    } else {
        p["message"].as_str().unwrap_or("Waiting for input")
    };
    plan["activity"] = json!(clip(label, 80));
    plan
}
fn todos(input: &Value) -> Value {
    static LINE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)^\s*[0-9]+[.)]\s*\[\s*([a-z _-]+?)\s*\]\s*(.*)$").unwrap()
    });
    let mut all = vec![];
    let mut push = |status: &str, content: &str| {
        let content = content.trim();
        if content.is_empty() {
            return;
        }
        let status = match status
            .trim()
            .to_lowercase()
            .replace('-', " ")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join("_")
            .as_str()
        {
            "completed" => "completed",
            "in_progress" => "in_progress",
            _ => "pending",
        };
        all.push((status, content.to_string()))
    };
    if let Some(raw) = input.as_str() {
        for line in raw.lines() {
            if let Some(m) = LINE.captures(line) {
                push(&m[1], &m[2])
            }
        }
    } else {
        for todo in rows(input) {
            push(text(&todo["status"]), text(&todo["content"]))
        }
    }
    if all.is_empty() {
        return Value::Null;
    }
    let short = |content: &str, n: usize| {
        if content.encode_utf16().count() <= n {
            return content.to_owned();
        }
        let head =
            String::from_utf16_lossy(&content.encode_utf16().take(n - 1).collect::<Vec<_>>());
        format!("{}…", head.trim_end())
    };
    let mut progress =
        json!({"done":all.iter().filter(|(s,_)|*s=="completed").count(),"total":all.len()});
    if let Some((_, current)) = all.iter().find(|(s, _)| *s == "in_progress") {
        progress["current"] = json!(short(current, 120))
    }
    let steps = all
        .iter()
        .take(50)
        .map(|(s, v)| json!({"status":s,"content":short(v,200)}))
        .collect::<Vec<_>>();
    json!({"todos":progress,"steps":steps})
}
pub(super) fn call(action: &str, p: Value) -> Reply {
    Ok(match action {
        "enter" => return enter(p),
        "stop" => return stop(p),
        "tool" => return tool(&p),
        "notify" => notify(&p),
        "outcome" => {
            if p["interrupted"] == true || p["action"] != "test" {
                return Ok(Value::Null);
            }
            let streak = if p["failed"] == true {
                number(&p["streak"]) + 1
            } else {
                0
            };
            json!({"streak":streak,"failing":streak>=number(&p["threshold"])&&p["display"]!="failing"})
        }
        "todos" => todos(&p),
        _ => return Err("Unknown hook operation".into()),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn child_stop_and_spooled_stop_never_consume_a_reply() {
        let mut p = json!({"events":["Stop"],"kind":"agent","event":"Stop","reported":"Stop","session":"child","knownSub":true,"version":2,"supported":2,"now":4});
        let child = enter(p.clone()).unwrap();
        assert_eq!(child["operation"], "endTool");
        assert_eq!(child["replies"], false);
        p["knownSub"] = json!(false);
        p["version"] = Value::Null;
        p["at"] = json!(2);
        let replay = enter(p).unwrap();
        assert_eq!(replay["hookAt"], 2);
        assert_eq!(replay["replies"], false);
    }
    #[test]
    fn clearing_droid_queue_preserves_steering() {
        let plan =
            stop(json!({"sent":[{"group":"queued"},{"group":"steering"}],"queued":2,"empty":true}))
                .unwrap();
        assert_eq!(plan["sent"], json!([{"group":"steering"}]));
        let state = todos(&json!("1. [completed] one\n2) [IN-PROGRESS] current"));
        assert_eq!(
            state["todos"],
            json!({"done":1,"total":2,"current":"current"})
        );
    }
}
