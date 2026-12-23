//! Worker label policy shared by the isolated SDK and custom endpoint.
use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;
mod runner;
pub use runner::run;

const RESPONSE_LIMIT: usize = 256 * 1024;
const OVERFLOW: &str = "The label endpoint exceeded its 256 KiB response limit.";
const INVALID: &str = "The label model returned invalid JSON.";
const MISSING: &str = "The label model did not return a subject and summary.";
const TEXT_UNITS: usize = 24_000;
type Reply = Result<Value, String>;

fn text<'a>(p: &'a Value, k: &str) -> &'a str {
    p[k].as_str().unwrap_or_default()
}
fn limited(chars: impl Iterator<Item = char>, mut remaining: usize) -> String {
    chars
        .take_while(|c| match remaining.checked_sub(c.len_utf16()) {
            Some(n) => {
                remaining = n;
                true
            }
            None => false,
        })
        .collect()
}
fn prompt(input: &Value, keep_empty: bool) -> String {
    let mut body = json!({});
    if let Some(previous) = input["previousSubject"]
        .as_str()
        .filter(|s| keep_empty || !s.is_empty())
    {
        body["previousSubject"] = json!(limited(previous.chars(), 60));
    }
    let suffix = limited(text(input, "text").chars().rev(), TEXT_UNITS);
    body["conversation"] = json!(suffix.chars().rev().collect::<String>());
    body.to_string()
}
fn task(v: &Value) -> Reply {
    static SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{Cc}\p{Cf}\s]+").unwrap());
    let line = |key, n| limited(SPACE.replace_all(text(v, key), " ").trim().chars(), n);
    let name = line("name", 60);
    let summary = line("summary", 140);
    if name.is_empty() || summary.is_empty() {
        return Err(MISSING.into());
    }
    Ok(json!({"name":name,"summary":summary,"generated":true}))
}
fn parse(s: &str) -> Reply {
    let raw = s.trim();
    let start = raw
        .strip_prefix("```json")
        .or_else(|| raw.strip_prefix("```"))
        .unwrap_or(raw);
    let body = start.strip_suffix("```").unwrap_or(start).trim();
    task(&serde_json::from_str(body).map_err(|_| INVALID)?)
}
fn extract(s: &str) -> Reply {
    static THINK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("(?is)<think\\b[^>]*>.*?</think>").unwrap());
    let clean = THINK.replace_all(s, "");
    parse(&clean).or_else(|err| match (clean.find('{'), clean.rfind('}')) {
        (Some(start), Some(end)) if start < end => parse(&clean[start..=end]),
        _ => Err(err),
    })
}
fn response(body: &str) -> Reply {
    if body.len() > RESPONSE_LIMIT {
        return Err(OVERFLOW.into());
    }
    let payload:Value=serde_json::from_str(body).map_err(|_|"The label endpoint did not return valid JSON. Check that the URL points to an OpenAI-compatible completions endpoint.")?;
    let error = &payload["error"];
    if !error.is_null() && error != false && error != 0 && error != "" {
        return Err(
            "The label endpoint returned an error response. Check the model slug and API key."
                .into(),
        );
    }
    let item = &payload["choices"][0];
    let content = &item["message"]["content"];
    let raw = match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter(|p| p.get("type").is_none() || p["type"] == "text")
            .filter_map(|p| p["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };
    if raw.trim().is_empty() {
        return Err(if item["finish_reason"] == "length" {
            "The label model ran out of output tokens before returning a label."
        } else {
            "The label endpoint returned an empty completion."
        }
        .into());
    }
    extract(&raw)
}
fn request(p: &Value) -> Reply {
    static CONTROL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{Cc}\p{Cf}]").unwrap());
    let cfg = &p["settings"];
    let model = text(cfg, "model").trim();
    if model.is_empty() {
        return Err("Enter a model slug for the label endpoint.".into());
    }
    let key = text(p, "apiKey");
    let mut headers = json!({"Accept":"application/json","Content-Type":"application/json"});
    if !key.is_empty() {
        if CONTROL.is_match(key) {
            return Err("Enter a valid API key without control characters.".into());
        }
        headers["Authorization"] = json!(format!("Bearer {key}"));
    }
    let system = format!(
        "{}\nUse only the supplied visible conversation text and previous subject. Never use tools. Return only a JSON object with string fields \"name\" and \"summary\".",
        text(p, "system")
    );
    let mut body = json!({"model":model,"messages":[{"role":"system","content":system},{"role":"user","content":prompt(&p["input"],false)}],"stream":false});
    if !text(cfg, "endpointEffort").is_empty() {
        body["reasoning_effort"] = cfg["endpointEffort"].clone();
    }
    Ok(
        json!({"headers":headers,"body":body.to_string(),"maxBytes":RESPONSE_LIMIT,"overflow":OVERFLOW}),
    )
}
fn status_error(p: &Value) -> String {
    let status = p["status"].as_u64().unwrap_or_default();
    match status {
        401 | 403 if p["hasKey"] == true => format!(
            "The label endpoint rejected the API key (HTTP {status}). Check the key in Settings."
        ),
        401 | 403 => {
            format!("The label endpoint requires an API key (HTTP {status}). Add one in Settings.")
        }
        404 => {
            "Endpoint or model not found (HTTP 404). Check the endpoint URL and model slug.".into()
        }
        400 | 422 if p["hasEffort"] == true => format!(
            "The label endpoint rejected the request (HTTP {status}). Check the model slug, or set Reasoning effort to Provider default."
        ),
        400 | 422 => format!(
            "The label endpoint rejected the request (HTTP {status}). Check the endpoint URL and model slug."
        ),
        429 => "The label endpoint rate-limited the request (HTTP 429). Worker labels will retry."
            .into(),
        500.. => format!(
            "The label endpoint returned a server error (HTTP {status}). Worker labels will retry."
        ),
        _ => format!("The label endpoint returned HTTP {status}."),
    }
}
pub fn label(action: &str, p: Value) -> Reply {
    match action {
        "value" => task(&p),
        "parse" => parse(p.as_str().unwrap_or_default()),
        "extract" => extract(p.as_str().unwrap_or_default()),
        "response" => response(p.as_str().unwrap_or_default()),
        "request" => request(&p),
        "status" => Err(status_error(&p)),
        "environment" => Ok(runner::environment(
            &p["base"],
            text(&p, "home"),
            text(&p, "key"),
        )),
        _ => Err("Unknown label request.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn truncate_by_utf16_unit_without_split_scalars() {
        let value = json!({"name":format!("{}😀","x".repeat(59)),"summary":"  A\u{200b}   B "});
        let out = task(&value).unwrap();
        assert_eq!(out["name"], "x".repeat(59));
        assert_eq!(out["summary"], "A B");
        let input = json!({"text":format!("😀{}","z".repeat(TEXT_UNITS-1))});
        let payload: Value = serde_json::from_str(&prompt(&input, false)).unwrap();
        assert_eq!(payload["conversation"], "z".repeat(TEXT_UNITS - 1));
    }
    #[test]
    fn do_not_forward_unrelated_secrets() {
        let env = runner::environment(
            &json!({"FACTORY_API_BASE_URL":"https://api.factory.ai","FACTORY_API_KEY":"saved","GITHUB_TOKEN":"private","NODE_OPTIONS":"--inspect","DROID_OFFICE_HOOK_TOKEN":"hook"}),
            "/scratch",
            "key",
        );
        assert_eq!(env["FACTORY_API_KEY"], "key");
        assert_eq!(env["FACTORY_API_BASE_URL"], "https://api.factory.ai");
        assert_eq!(env["NODE_OPTIONS"], "");
        assert_eq!(env["DROID_OFFICE_HOOK_TOKEN"], "");
        assert!(env.get("GITHUB_TOKEN").is_none());
    }
    #[test]
    fn endpoint_errors_do_not_expose_provider_responses() {
        assert_eq!(
            response(&"a".repeat(RESPONSE_LIMIT + 1)).unwrap_err(),
            OVERFLOW
        );
        assert!(
            !response(r#"{"error":"secret"}"#)
                .unwrap_err()
                .contains("secret")
        );
        assert!(request(&json!({"settings":{"model":"label"},"apiKey":"secret\nvalue"})).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn child_returns_only_the_sanitized_task_and_loses_its_home_before_completion() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("fixture");
        std::fs::write(
            &file,
            r#"set -eu
read -r request
test "$FACTORY_API_KEY" = selected
test -f "$HOME/.factory/settings.json"
printf '%s' "$HOME" > "$0.home"
printf '%s' '{"task":{"name":"  subject  ","summary":"summary","extra":"private"}}'
"#,
        )
        .unwrap();
        let task=run(json!({"node":"/bin/sh","entry":file,"droid":"/bin/true","key":"selected","settings":{"model":"model"},"input":{"text":"example"}}),&std::sync::atomic::AtomicBool::new(false)).unwrap();
        assert_eq!(
            task,
            json!({"name":"subject","summary":"summary","generated":true})
        );
        let home = std::fs::read_to_string(file.with_extension("home")).unwrap();
        assert!(!std::path::Path::new(&home).exists());
    }
}
