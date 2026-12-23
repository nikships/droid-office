use super::*;
use regex::Regex;
use std::sync::LazyLock;

// Use stable protocol fields only. Provider-specific redaction and sending
// happen in the Grok webhook service.
static PR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"https://(?:github\.com|gitlab\.com)/[^\s)<>]+/(?:pull|merge_requests)/[0-9]+")
        .unwrap()
});
fn notify(p: &V) -> V {
    let mut data = select(p, &["kind", "text", "images", "pushedSha"]);
    let mut lines = vec![
        format!("{}: {}", field(p, "name"), field(p, "kind")),
        field(p, "text").to_owned(),
    ];
    if !rows(&p["options"]).is_empty() {
        data["options"] = p["options"].clone();
        let options = strings(&p["options"])
            .enumerate()
            .map(|(i, opt)| format!("{}. {opt}", i + 1))
            .collect::<Vec<_>>();
        lines.push(format!("Options: {}", options.join(" | ")))
    }
    if let Some(url) = p["prUrl"]
        .as_str()
        .or_else(|| PR.find(field(p, "text")).map(|m| m.as_str()))
        .filter(|s| !s.is_empty())
    {
        lines.push(format!("PR: {url}"));
        data["prUrl"] = json!(url)
    }
    if let Some(sha) = p["pushedSha"].as_str().filter(|s| !s.is_empty()) {
        lines.push(format!("Commit: {sha}"))
    }
    lines.extend(strings(&p["lines"]).map(str::to_owned));
    let mut result = json!({"data":data});
    if p["kind"] != "test" {
        let mut units = 0;
        let body = lines
            .join("\n")
            .chars()
            .take_while(|c| {
                units += c.len_utf16();
                units <= 24_000
            })
            .collect::<String>();
        result["message"] = json!(body)
    }
    result
}
fn item(p: &V) -> Res<V> {
    let ack = p["ackId"].as_str();
    let mut data = p["data"].clone();
    let suffix = if ack.is_some() {
        " Acknowledge only this item's ackId once handled."
    } else {
        ""
    };
    if let Some(id) = ack {
        data["id"] = json!(id);
        data["ackId"] = json!(id)
    } else {
        data["id"] = json!(id("test")?)
    }
    for key in ["floor", "worker", "at"] {
        if let Some(value) = p.get(key) {
            data[key] = value.clone()
        }
    }
    if let Some(link) = p["workerLink"].as_str() {
        if data["worker"].is_object() {
            data["worker"]["deepLink"] = json!(link)
        }
        if data["kind"] != "test" {
            data["deepLink"] = if data["kind"] == "question" {
                p["questionLink"].clone()
            } else {
                json!(link)
            }
        }
    }
    data["actionHint"]=json!(match field(&data,"kind"){
        "test"=>"Connectivity verification ping from Droid Office; no action or acknowledgment required.".into(),
        "question"=>format!("Send an answer to this worker on this floor.{suffix}"),
        _=>format!("Check this worker's status or send guidance on this floor if needed.{suffix}")
    });
    Ok(data)
}
pub(super) fn call(queue: &mut Mission, action: &str, p: V) -> Res<V> {
    Ok(match action {
        "notify" => notify(&p),
        "item" => item(&p)?,
        "message" => {
            let mut item = select(&p, &["at", "id", "text", "floor", "images"]);
            item["ackId"] = p["id"].clone();
            item["kind"] = json!("message");
            item["actionHint"] =
                json!("Acknowledge only this item's ackId after handling this message.");
            item
        }
        "test" => json!({"id":id("test")?,"kind":"test","at":p["at"],
            "text":format!("{}\nPlease reply to the owner confirming you received this test ping and report all non-secret details you received.",field(&p,"note")),
            "actionHint":"Reply to the owner to acknowledge this connectivity test. Include all non-secret payload details: event, test flag, source, version, summary, lead id and name, sentAt, and every item field (including id, kind, at, text and actionHint). Include any request id or other non-secret request metadata you received; say when a request id is absent rather than inventing one. Never include Authorization headers, webhook keys, tokens or other secrets. This is a test, not a worker task; do not acknowledge it via office_inbox."}),
        "batch" => {
            let ids = strings(&p["ids"])
                .filter(|id| !id.is_empty())
                .collect::<Vec<_>>();
            if ids.is_empty() {
                return Ok(V::Null);
            }
            let delivery = id("whk")?;
            queue.call(
                "delivery",
                json!({"lead":p["lead"],"id":delivery,"ids":ids}),
            )?;
            json!(delivery)
        }
        "receipt" => {
            let mut receipt = select(&p, &["ackId", "images", "lead"]);
            if p["quiet"] == true && p["ackId"].is_string() {
                receipt["ok"] = json!(true);
                receipt["deferred"] = json!(true)
            } else {
                receipt["ok"] = json!(p["result"]["ok"] == true);
                if let Some(code) = p["result"].get("status") {
                    receipt["status"] = code.clone()
                }
                if !field(&p["result"], "error").is_empty() {
                    receipt["error"] = p["result"]["error"].clone()
                }
            }
            receipt
        }
        _ => return Err("Unknown remote delivery operation".into()),
    })
}
