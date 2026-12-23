use super::{Provider, Value, http, json, persist, redact, rows, take_chars, text};
use regex::Regex;
use std::{sync::LazyLock, time::Instant};
const ENDPOINT: &str = "https://generativelanguage.googleapis.com/v1beta/decisions";

fn scrub(input: &str, secrets: &[&str]) -> String {
    static RULES: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
        [
        (r"(?i)Bearer\s+\S+","Bearer [redacted]"),
        (r"(?i)(x-goog-api-key\s*[:=]\s*)\S+","${1}[redacted]"),
        (r"(?-u:\b)(?:(?:AIza|fk-|sk-|rk-|glpat-|lin_api_)[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,}|crsr_[A-Za-z0-9_-]{12,})","[redacted]")
    ].into_iter().map(|(r,replacement)|(Regex::new(r).unwrap(),replacement)).collect()
    });
    let mut out = redact(input, secrets);
    for (re, replacement) in RULES.iter() {
        if let std::borrow::Cow::Owned(s) = re.replace_all(&out, *replacement) {
            out = s
        }
    }
    out
}
fn clean(input: &str, key: &str) -> String {
    take_chars(
        &scrub(input, &[key])
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" "),
        220,
    )
}
fn valid(key: &str) -> bool {
    static INVALID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\s\p{Cc}\p{Cf}]").unwrap());
    (16..=512).contains(&key.encode_utf16().count()) && !INVALID.is_match(key)
}
pub(super) fn restore(raw: &Value) -> Value {
    let mut out = json!({"wakeFilterOn":raw["wakeFilterOn"].as_bool().unwrap_or(true)});
    let key = text(&raw["apiKey"]).trim();
    if valid(key) {
        out["apiKey"] = json!(key)
    }
    for name in ["at", "checkedAt"] {
        if raw[name].is_number() {
            out[name] = raw[name].clone()
        }
    }
    if !text(&raw["by"]).is_empty() {
        out["by"] = raw["by"].clone()
    }
    if !text(&raw["rejected"]).is_empty() {
        out["rejected"] = json!(clean(text(&raw["rejected"]), key))
    }
    out
}
fn failure(status: u64, error: &str) -> Value {
    json!({"ok":false,"status":status,"error":error})
}
fn prepare(p: &Value) -> Value {
    let Some(questions) = p["questions"]
        .as_object()
        .filter(|q| (1..=1000).contains(&q.len()))
    else {
        return failure(
            400,
            "Gemini Decisions requires between 1 and 1,000 questions per request.",
        );
    };
    for name in questions.keys() {
        if !(1..=64).contains(&name.len())
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        {
            return failure(
                400,
                &format!(
                    "Invalid Gemini Decisions question key: {}",
                    take_chars(&scrub(name, &[text(&p["apiKey"])]), 32)
                ),
            );
        }
    }
    let body = json!({"model":p["model"],"input":p["input"],"questions":questions});
    json!({"url":ENDPOINT,"method":"POST","headers":{"content-type":"application/json","x-goog-api-key":p["apiKey"]},
    "body":body.to_string(),"timeoutMs":p["timeoutMs"],"limit":256*1024})
}
fn answer(a: &Value) -> Option<Value> {
    let confidence = a["confidence"].as_f64().unwrap_or_default().clamp(0., 1.);
    match text(&a["type"]) {
        "noul" => Some(
            json!({"type":"noul","noul":a["noul"].as_f64()?.clamp(0.,1.),"confidence":confidence}),
        ),
        "choice" => {
            let mut probabilities = json!({});
            if let Some(fields) = a["probabilities"].as_object() {
                for (k, v) in fields {
                    if let Some(n) = v.as_f64() {
                        probabilities[k] = json!(n.clamp(0., 1.))
                    }
                }
            }
            Some(
                json!({"type":"choice","choice":a["choice"].as_str()?,"probabilities":probabilities,"confidence":confidence}),
            )
        }
        _ => None,
    }
}
fn complete(key: &str, res: &Value, latency: u64) -> Value {
    if res["cancelled"] == true {
        return failure(0, "Cancelled.");
    }
    if res["timeout"] == true {
        return failure(0, "Gemini Decisions timed out.");
    }
    if res["oversize"] == true {
        return failure(0, "Gemini response exceeded size limit.");
    }
    if let Some(msg) = res["error"].as_str() {
        let msg = clean(msg, key);
        return failure(
            0,
            if msg.is_empty() {
                "Could not reach Gemini Decisions."
            } else {
                &msg
            },
        );
    }
    let status = res["status"].as_u64().unwrap_or_default();
    let parsed: Value = serde_json::from_str(text(&res["raw"])).unwrap_or_default();
    if !(200..300).contains(&status) {
        let err = &parsed["error"];
        let raw = text(&err["message"]);
        let message = clean(raw, key);
        let reason = format!("{} {raw}", text(&err["status"])).to_ascii_lowercase();
        let mut result = failure(
            status,
            &if message.is_empty() {
                format!("HTTP {status}")
            } else {
                message
            },
        );
        if matches!(status, 401 | 403)
            || ["api_key_invalid", "api key not valid", "permission_denied"]
                .iter()
                .any(|s| reason.contains(s))
        {
            result["keyRejected"] = json!(true)
        }
        return result;
    }
    if !parsed.is_object() {
        return failure(502, "Gemini Decisions returned malformed JSON.");
    }
    let field = |names: &[&str]| {
        names
            .iter()
            .find_map(|n| parsed.get(n).filter(|v| !v.is_null()))
            .unwrap_or(&Value::Null)
    };
    let feedback = field(&["prompt_feedback", "promptFeedback"]);
    let usage = field(&["usage", "usage_metadata", "usageMetadata"]);
    let tokens = [
        "total_input_tokens",
        "totalInputTokens",
        "prompt_token_count",
        "promptTokenCount",
        "total_tokens",
    ]
    .iter()
    .find_map(|n| usage[n].as_f64())
    .unwrap_or_default() as u64;
    let mut answers = json!({});
    if let Some(fields) = parsed["answers"].as_object() {
        for (k, v) in fields {
            if let Some(item) = answer(v) {
                answers[k] = item
            }
        }
    }
    let mut result = json!({"ok":true,"answers":answers,"inputTokens":tokens,"latencyMs":latency});
    if let Some(reason) = feedback["block_reason"]
        .as_str()
        .or_else(|| feedback["blockReason"].as_str())
        .filter(|r| !r.is_empty())
    {
        result["blockedReason"] = json!(clean(reason, key))
    }
    result
}
fn probe(response: &Value) -> Value {
    if response["ok"] != true {
        let mut out = json!({"ok":false,"error":response["error"]});
        if response["keyRejected"] == true {
            out["keyRejected"] = json!(true)
        }
        return out;
    }
    if let Some(reason) = response["blockedReason"].as_str() {
        return json!({"ok":false,"error":format!("Blocked by safety filter ({reason}).")});
    }
    if response["answers"]["ready"].is_null() {
        return json!({"ok":false,"error":"Gemini Decisions returned no answer."});
    }
    json!({"ok":true,"latencyMs":response["latencyMs"]})
}

pub(super) fn call(service: &mut Provider, method: &str, p: &Value) -> Result<Value, String> {
    let s = &mut service.saved;
    let key = text(&s["apiKey"]);
    match method {
        "redact" => {
            return Ok(json!(scrub(
                text(&p["text"]),
                &rows(&p["secrets"]).iter().map(text).collect::<Vec<_>>()
            )));
        }
        "probe" => return Ok(probe(p)),
        "prepare" => return Ok(prepare(p)),
        "complete" => {
            return Ok(complete(
                text(&p["apiKey"]),
                p,
                p["latencyMs"].as_u64().unwrap_or(0),
            ));
        }
        "send" => {
            let req = prepare(p);
            if req["ok"] == false {
                return Ok(req);
            }
            let start = Instant::now();
            let res = http::request(&req);
            return Ok(complete(
                text(&p["apiKey"]),
                &res,
                start.elapsed().as_millis() as u64,
            ));
        }
        "connected" => return Ok(json!(!key.is_empty())),
        "fingerprint" => {
            return Ok(if key.is_empty() {
                Value::Null
            } else {
                let end = key.chars().count().saturating_sub(4);
                json!(format!(
                    "{}…{}",
                    key.chars().take(4).collect::<String>(),
                    key.chars().skip(end).collect::<String>()
                ))
            });
        }
        "apiKey" | "wakeFilterOn" | "at" | "checkedAt" | "rejected" => return Ok(s[method].clone()),
        _ => (),
    }
    let mut next = s.clone();
    match method {
        "save" => {
            let key = text(&p["key"]).trim();
            if !valid(key) {
                return Ok(json!("Enter a valid Gemini API key."));
            }
            next = json!({"apiKey":key,"at":p["now"],"by":p["by"],"checkedAt":p["now"],"wakeFilterOn":s["wakeFilterOn"]})
        }
        "disconnect" => next = json!({"wakeFilterOn":s["wakeFilterOn"]}),
        "toggle" => {
            if s["wakeFilterOn"] == *p {
                return Ok(Value::Null);
            }
            next["wakeFilterOn"] = p.clone();
        }
        "checked" => {
            next["checkedAt"] = p["now"].clone();
            next["rejected"] = p["rejected"].clone();
            *s = restore(&next);
            if s["apiKey"].is_string() {
                let _ = persist(&service.file, s);
            }
            return Ok(Value::Null);
        }
        _ => return Err("Unknown Gemini action".into()),
    }
    let next = restore(&next);
    if persist(&service.file, &next).is_err() {
        return Ok(json!("Could not save Gemini settings to disk."));
    }
    *s = next;
    Ok(Value::Null)
}
