//! Grok Bot webhook construction and delivery. No raw credentials, remote
//! diagnostics or private URLs may escape the outgoing request boundary.
mod item;
mod scrub;
use serde_json::{Value, json};
use url::Url;
type Reply = Result<Value, String>;
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn trim(s: &str, mut left: usize) -> String {
    s.chars()
        .take_while(|c| {
            if c.len_utf16() > left {
                false
            } else {
                left -= c.len_utf16();
                true
            }
        })
        .collect()
}
fn compact(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn priority(v: &Value) -> u8 {
    match text(v, "kind") {
        "question" => 7,
        "blocker" => 6,
        "needs_input" => 5,
        "stopped" | "report" | "pr" => 4,
        "progress" | "update" | "message" => 3,
        "sent_home" | "left" => 2,
        "done" => 1,
        _ => 0,
    }
}
fn headline(v: &Value, lead: &str) -> String {
    let worker = &v["worker"];
    let floor = &v["floor"];
    let who = match (worker["name"].as_str(), floor["name"].as_str()) {
        (Some(w), Some(f)) => format!("{w} ({f})"),
        (Some(w), None) => w.into(),
        (None, Some(f)) => f.into(),
        _ => "Droid Office".into(),
    };
    let kind = text(v, "kind");
    let outcome = if kind == "question" {
        v["text"].as_str()
    } else {
        v["result"]["summary"]
            .as_str()
            .or(v["text"].as_str())
            .or(v["terminalAsk"]["question"].as_str())
    }
    .map(compact)
    .unwrap_or_default();
    if !outcome.is_empty() && kind != "test" {
        let label = match kind {
            "report" => "Completed",
            "progress" => "Progress",
            "question" => "Question",
            "pr" => "PR",
            k => k,
        };
        let mut title = format!("{label}: {outcome}");
        if title.encode_utf16().count() > 180 {
            title = format!("{}…", trim(&title, 179).trim_end());
        }
        let name = worker["name"]
            .as_str()
            .or(floor["name"].as_str())
            .unwrap_or(lead);
        return format!("{title} ({name})");
    }
    match kind {
        "question" => format!("{who} asked {lead} a question."),
        "blocker" => format!("{who} reported a blocker to {lead}."),
        "report" => format!("{who} sent a final report to {lead}."),
        "pr" => format!(
            "{who} updated a pull request{}.",
            parenthesize(text(v, "prUrl"))
        ),
        "progress" => format!("{who} reported progress to {lead}; the task is not finished."),
        "needs_input" => format!("{who} needs terminal input."),
        "stopped" => format!("{who} stopped."),
        "done" if worker["watched"] == true => format!("{who} finished its turn."),
        "done" => format!("{who} finished its turn without reporting."),
        "sent_home" => format!("{who} was sent home by the owner."),
        "left" => format!("{who} left the floor."),
        "update" => format!("{who} sent an update to {lead}."),
        "message" => format!(
            "Message for {lead}{}.",
            floor["name"]
                .as_str()
                .map(|s| format!(" from {s}"))
                .unwrap_or_default()
        ),
        _ => format!("[TEST] Droid Office webhook verification for {lead}."),
    }
}
fn parenthesize(s: &str) -> String {
    if s.is_empty() {
        String::new()
    } else {
        format!(" ({s})")
    }
}
fn payload(p: &Value) -> Reply {
    let items = list(&p["items"]);
    // Reverse so the earliest equally urgent item wins.
    let primary = items
        .iter()
        .rev()
        .max_by_key(|v| priority(v))
        .ok_or("Missing webhook items")?;
    let mut summary = headline(primary, text(&p["lead"], "name"));
    if items.len() > 1 {
        summary.push_str(&format!(" (+{} more updates)", items.len() - 1));
    }
    let ids = items
        .iter()
        .map(|v| text(v, "ackId"))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>();
    let mut out = json!({"source":"droid-office","version":1,"event":primary["kind"],"summary":summary,"sentAt":p["sentAt"],"lead":p["lead"],"items":items});
    if items.len() == 1 && primary["kind"] == "test" {
        out["test"] = json!(true);
    }
    if !ids.is_empty() {
        out["ackIds"] = json!(ids);
    }
    if !text(p, "deliveryId").is_empty() {
        out["deliveryId"] = p["deliveryId"].clone();
    }
    Ok(out)
}
fn plan(p: &Value) -> Reply {
    let target = &p["target"];
    let url = text(target, "webhookUrl");
    let key = text(target, "webhookToken");
    let valid = Url::parse(url).is_ok_and(|u| {
        u.username().is_empty()
            && u.password().is_none()
            && (u.scheme() == "https"
                || u.scheme() == "http"
                    && matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")))
    });
    if !valid
        || url.encode_utf16().count() > 2000
        || key.is_empty()
        || key.len() > 4000
        || key.chars().any(char::is_control)
    {
        return Err("Invalid webhook settings".into());
    }
    let mut safe = p["payload"].clone();
    scrub::Secrets::new(target).payload(&mut safe, "");
    // Redact before constructing a potentially truncated headline.
    safe["summary"] = payload(&safe)?["summary"].take();
    Ok(
        json!({"url":url,"headers":{"Authorization":format!("Bearer {key}"),"Content-Type":"application/json","Accept":"application/json","User-Agent":"droid-office/1.0"},"body":safe.to_string()}),
    )
}
fn result(target: &Value, status: Option<u64>, body: &str) -> Value {
    if let Some(code @ 200..=299) = status {
        return json!({"ok":true,"status":code});
    }
    let clean = scrub::Secrets::new(target).error(body);
    match status {
        Some(code) => {
            json!({"ok":false,"status":code,"error":if clean.is_empty(){format!("HTTP {code}")}else{format!("HTTP {code}: {clean}")}})
        }
        None => {
            json!({"ok":false,"error":if clean.is_empty(){"Webhook request failed"}else{&clean}})
        }
    }
}
pub fn call(action: &str, p: Value) -> Reply {
    match action {
        "worker" => Ok(item::worker(&p)),
        "item" => Ok(item::build(&p)),
        "payload" => payload(&p),
        "redact" => Ok(json!(scrub::Secrets::new(&p).error(text(&p, "text")))),
        "plan" => plan(&p),
        "result" => Ok(result(&p["target"], p["status"].as_u64(), text(&p, "body"))),
        "send" => {
            let plan = plan(&p)?;
            let timeout = p["timeoutMs"].as_u64().unwrap_or(15_000);
            Ok(
                match crate::voice::Job::default().post(&plan, timeout, 256 * 1024) {
                    Ok((code, body)) => result(&p["target"], Some(code.into()), &body),
                    Err(e) if e == "timeout" => json!({"ok":false,"error":"Webhook timed out"}),
                    Err(_) => json!({"ok":false,"error":"Webhook request failed"}),
                },
            )
        }
        _ => Err("Unknown Grok webhook operation".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn report_becomes_a_blocker_and_does_not_override_a_question() {
        let mut p = json!({"floor":{"id":"alpha"},"event":{"seq":1,"kind":"report","result":{"status":"blocked","summary":"Build failed"}},"fallback":{"id":"w","name":"Byte"}});
        let blocker = item::build(&p);
        assert_eq!(blocker["kind"], "blocker");
        assert_eq!(blocker["taskComplete"], false);
        p["event"]["kind"] = json!("question");
        p["event"]["text"] = json!("Build failed");
        p["event"]["seq"] = json!(2);
        let q = item::build(&p);
        assert_eq!(q["questionId"], "team:alpha:2");
        assert!(q.get("result").is_none());
        let batch = payload(&json!({"items":[blocker,q],"lead":{"name":"Lead"}})).unwrap();
        assert_eq!(batch["event"], "question");
        assert_eq!(batch["ackIds"], json!(["team:alpha:1", "team:alpha:2"]));
        assert_eq!(
            batch["summary"],
            "Question: Build failed (Byte) (+1 more updates)"
        );
    }
    #[test]
    fn delivery_never_includes_raw_or_encoded_url_in_headline() {
        let req = json!({"target":{"webhookToken":"t+secret","webhookUrl":"https://example.com/t+secret/private"},"payload":{"items":[{"kind":"report","id":"event","text":"https%3A%2F%2Fexample.com%2Ft%2Bsecret%2Fprivate t+secret"}]}});
        let p = plan(&req).unwrap();
        assert!(!text(&p, "body").contains("secret"));
        assert!(!text(&p, "body").contains("private"));
        assert_eq!(p["headers"]["Authorization"], "Bearer t+secret");
        assert!(
            plan(&json!({"target":{"webhookToken":"test","webhookUrl":"http://public.example"}}))
                .is_err()
        );
    }
}
