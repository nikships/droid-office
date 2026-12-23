//! Extract only complete public messages in two bounded windows. Hidden tool
//! traffic and attachments never enter the search index.
use super::super::{list, privacy, stamp, text};
use super::{Entry, read_window};
use crate::catalog::short;
use regex::Regex;
use serde_json::{Value, json};
use std::{fs::File, sync::LazyLock, time::UNIX_EPOCH};
const HEAD: u64 = 96 * 1024;
const TAIL: u64 = 32 * 1024;
static UUID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new("(?i)^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$").unwrap()
});
pub(super) fn valid_id(s: &str) -> bool {
    UUID.is_match(s)
}
fn visible(row: &Value) -> bool {
    row.get("visibility")
        .is_none_or(|v| v == "both" || v == "user_only")
        && row
            .as_object()
            .is_some_and(|o| !o.keys().any(|k| k.starts_with("hook")))
}
pub(super) fn clean(raw: &str) -> String {
    static LINK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"!?\[([^\]\n]{1,256})\]\([^\s)]+\)").unwrap());
    static DATA: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)data:[^\s"'<>]*;base64,[a-z0-9+/=]+|[a-z0-9+/]{256,}={0,2}"#).unwrap()
    });
    static HIDDEN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)^(?:Droid Office (?:notice|delivery|role)\b|Skill "[^"]+" activated$|<system_instructions>|\[Request interrupted)"#).unwrap()
    });
    let hidden = privacy::reminders(raw, true);
    let label = LINK.replace_all(&hidden, "$1");
    let text = DATA
        .replace_all(&label, "[attachment]")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if valid_id(&text) || HIDDEN.is_match(&text) {
        String::new()
    } else {
        short(&text, 320).into()
    }
}
fn header(raw: &str, id: &str) -> Option<Value> {
    let row: Value = serde_json::from_str(raw.split('\n').next()?).ok()?;
    let dir = row["cwd"].as_str()?;
    if !std::path::Path::new(dir).is_absolute()
        || dir.contains('\0')
        || row["type"] != "session_start"
        || row["id"] != id
        || (!row["callingSessionId"].is_null()
            && row["callingSessionId"] != ""
            && row["callingSessionId"] != false)
    {
        return None;
    }
    Some(row)
}
fn outcome(v: &str) -> Option<&'static str> {
    Some(match v {
        "completed" | "stop" => "Finished",
        "cancelled" => "You stopped it",
        "process_exit" => "Left mid-task",
        "model_provider_unreachable" => "Provider unreachable",
        "model_request_rejected" => "Request rejected",
        "model_authentication_failed" => "Authentication failed",
        "model_rate_limited" => "Rate limited",
        "model_usage_exhausted" => "Usage exhausted",
        "error" => "Turn failed",
        _ => return None,
    })
}
pub(super) fn cwd(handle: &mut File, entry: &Entry) -> Option<String> {
    let mut data = read_window(handle, 0, 4096)?;
    if !data.contains('\n') {
        data = read_window(handle, 0, HEAD)?;
    }
    Some(header(&data, &entry.id)?["cwd"].as_str()?.to_owned())
}
#[derive(Clone)]
pub(super) struct Item {
    pub session: Value,
    pub search: String,
}
pub(super) fn preview(handle: &mut File, entry: &Entry, names: &Value) -> Option<Item> {
    static REVIEW: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^Review only\b").unwrap());
    static AGENT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"^(?:Droid Office role: [^\n]+, subagent of [^\n]+ \(|# Task Tool Invocation\b)",
        )
        .unwrap()
    });
    static COMMAND: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(?:/[a-zA-Z0-9_-]+\s+)+").unwrap());
    let size = entry.stat.len();
    let split = size > HEAD + TAIL;
    let head = read_window(handle, 0, if split { HEAD } else { size })?;
    let start = header(&head, &entry.id)?;
    let mut lines: Vec<_> = head.split('\n').skip(1).collect();
    let end;
    let mut tail_start = 0;
    if split {
        lines.pop();
        tail_start = lines.len();
        end = read_window(handle, size - TAIL - 1, TAIL + 1)?;
        lines.extend(end.split('\n').skip(1));
    }
    let title = clean(text(&start, "title"));
    let mut started = stamp(&start);
    let mut updated = entry
        .stat
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    let mut crew = REVIEW.is_match(&title);
    let mut ended = None;
    let (mut request, mut last_request, mut reply) = (String::new(), String::new(), String::new());
    let mut tail = std::collections::VecDeque::new();
    let mut complete = !split;
    let mut texts = vec![];
    for (i, line) in lines.into_iter().enumerate() {
        if line.is_empty() {
            continue;
        }
        let Some(row) = serde_json::from_str::<Value>(line)
            .ok()
            .filter(|r| r["type"].is_string())
        else {
            complete = false;
            ended = None;
            continue;
        };
        let in_head = !split || i < tail_start;
        let in_tail = i >= tail_start;
        if row["type"] == "agent_turn_outcome" && in_tail && visible(&row) {
            ended = outcome(text(&row, "reason"));
        }
        if row["type"] != "message" {
            continue;
        }
        if in_head && started.is_none() {
            started = stamp(&row);
        }
        let msg = &row["message"];
        let role = text(msg, "role");
        if !visible(&row)
            || !visible(msg)
            || !matches!(role, "assistant" | "user")
            || msg
                .get("userMessageSource")
                .is_some_and(|s| !s.is_null() && s != "" && s != "cli_tui" && s != "desktop")
        {
            continue;
        }
        let parts: Vec<_> = if let Some(raw) = msg["content"].as_str() {
            vec![raw]
        } else {
            list(&msg["content"])
                .iter()
                .filter(|p| p["type"] == "text" && visible(p))
                .filter_map(|p| p["text"].as_str())
                .collect()
        };
        if in_head
            && request.is_empty()
            && role == "user"
            && parts.iter().any(|s| AGENT.is_match(s.trim_start()))
        {
            crew = true;
        }
        let content = parts
            .into_iter()
            .map(clean)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        let value = short(&content, 320);
        if !value.is_empty() || role == "assistant" {
            ended = None;
        }
        if value.is_empty() {
            continue;
        }
        texts.push(value.to_string());
        if in_tail {
            updated = stamp(&row).unwrap_or(updated);
            if tail.len() == 4 {
                tail.pop_front();
            }
            tail.push_back(json!({"role":role,"text":value}));
        }
        if role == "user" {
            if in_head && request.is_empty() {
                request = value.into();
            }
            if in_tail {
                last_request = value.into();
            }
        } else if in_tail {
            reply = value.into();
        }
    }
    if request.is_empty()
        && last_request.is_empty()
        && reply.is_empty()
        && (!split || title.is_empty())
    {
        return None;
    }
    let prompt = COMMAND.replace(&request, "");
    let prompt = prompt.trim();
    let folded = title.to_lowercase();
    let generic = list(names).iter().any(|s| *s == title)
        || matches!(folded.as_str(), "new session" | "untitled");
    let prefer = start["isSessionTitleManuallySet"] != true
        && (generic || prompt.to_lowercase().starts_with(&folded));
    let name = if prefer && !prompt.is_empty() {
        short(prompt, 100)
    } else if !title.is_empty() {
        &title
    } else {
        short(
            [&request, &last_request, &reply]
                .into_iter()
                .find(|s| !s.is_empty())?,
            100,
        )
    };
    let mut session = json!({"id":entry.id,"cwd":start["cwd"],"title":name,"updatedAt":updated,"request":request,"reply":reply});
    if crew || REVIEW.is_match(&request) {
        session["crew"] = true.into();
    }
    if !tail.is_empty() {
        session["tail"] = json!(tail);
    }
    if let Some(at) = started {
        session["startedAt"] = at.into();
    }
    if !last_request.is_empty() {
        session["lastRequest"] = json!(last_request);
    }
    if complete {
        session["messages"] = texts.len().into();
    }
    if let Some(status) = ended {
        session["outcome"] = status.into();
    }
    let search = format!("{} {} {}", name, text(&start, "cwd"), texts.join(" "))
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    Some(Item { session, search })
}
