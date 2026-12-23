use super::{Provider, Value, http, json, persist, redact, rows, take_chars, text};
use base64::{Engine, engine::general_purpose::STANDARD};
use regex::Regex;
use std::{collections::HashSet, fs, sync::LazyLock};
use url::Url;
fn site(v: &Value) -> Option<String> {
    static HOST: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$").unwrap()
    });
    let raw = text(v).trim();
    if raw.is_empty() || raw.encode_utf16().count() > 300 {
        return None;
    }
    let lower = raw.to_ascii_lowercase();
    let parsed = if lower.starts_with("https://") || lower.starts_with("http://") {
        Url::parse(raw)
    } else {
        Url::parse(&format!("https://{raw}"))
    }
    .ok()?;
    let mut host = parsed.host_str()?.to_ascii_lowercase();
    if !host.contains('.') {
        host.push_str(".atlassian.net")
    }
    HOST.is_match(&host).then(|| format!("https://{host}"))
}
fn locale(raw: &str) -> String {
    static TAG: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$").unwrap());
    let base = raw
        .split('-')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if base == "en" || raw == "und" || !TAG.is_match(raw) {
        "en-US, en;q=0.9".into()
    } else if base == raw {
        format!("{raw}, en;q=0.5")
    } else {
        format!("{raw}, {base};q=0.9, en;q=0.5")
    }
}
fn cloud(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}
fn key(v: &Value) -> Option<String> {
    static VALID: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[A-Z][A-Z0-9_]*-[1-9][0-9]*$").unwrap());
    let key = text(v).trim().to_uppercase();
    (key.len() <= 40 && VALID.is_match(&key)).then_some(key)
}
fn validate(p: &Value) -> Value {
    static MAIL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[^\s@]+@[^\s@]+\.[^\s@]+$").unwrap());
    let Some(url) = site(&p["site"]) else {
        return json!({"error":"The site is your Jira Cloud address, like https://your-site.atlassian.net"});
    };
    let email = text(&p["email"]).trim();
    if !MAIL.is_match(email) || email.encode_utf16().count() > 254 {
        return json!({"error":"That email doesn't look right. Use the email of the account the token belongs to."});
    }
    let token = text(&p["token"]).trim();
    if !(8..=2000).contains(&token.encode_utf16().count()) || token.contains(char::is_whitespace) {
        return json!({"error":"That doesn't look like an Atlassian API token. Make one at https://id.atlassian.com/manage-profile/security/api-tokens"});
    }
    json!({"site":url,"email":email,"token":token})
}
pub(super) fn restore(raw: &Value, kind: &str, now: &Value) -> Value {
    let by = raw["by"].as_str().unwrap_or("?");
    let at = if raw["at"].is_number() {
        &raw["at"]
    } else {
        now
    };
    if kind == "floor" {
        let Some(key) = key(&raw["key"]) else {
            return Value::Null;
        };
        return json!({"key":key,"summary":text(&raw["summary"]),"by":by,"at":at});
    }
    let Some(url) = site(&raw["site"]) else {
        return Value::Null;
    };
    if !cloud(text(&raw["cloudId"])) || !raw["email"].is_string() || !raw["token"].is_string() {
        return Value::Null;
    }
    json!({"site":url,"cloudId":raw["cloudId"],"email":raw["email"],"token":raw["token"],"name":raw["name"].as_str().unwrap_or(text(&raw["email"])),"by":by,"at":at})
}
fn auth(p: &Value) -> String {
    STANDARD.encode(format!(
        "{}:{}",
        text(&p["creds"]["email"]),
        text(&p["creds"]["token"])
    ))
}
fn failure(status: u64, error: impl AsRef<str>) -> Value {
    json!({"error":error.as_ref(),"status":status})
}
fn prepare(p: &Value) -> Value {
    let mut req = json!({"headers":{"accept":"application/json"},"method":"GET","timeoutMs":20000,"limit":16*1024*1024});
    if let Some(raw) = p.get("site") {
        let Some(site) = site(raw) else {
            return failure(400, "Invalid Jira Cloud site.");
        };
        req["url"] = json!(format!("{site}/_edge/tenant_info"));
    } else {
        let cloud_id = text(&p["creds"]["cloudId"]);
        let api = text(&p["api"]);
        let method = text(&p["method"]);
        if !cloud(cloud_id) || !api.starts_with('/') || !matches!(method, "GET" | "POST") {
            return failure(400, "Invalid Jira request.");
        }
        req["method"] = json!(method);
        req["url"] = json!(format!("https://api.atlassian.com/ex/jira/{cloud_id}{api}"));
        req["headers"]["authorization"] = json!(format!("Basic {}", auth(p)));
        req["headers"]["accept-language"] = p["language"].clone();
        if let Some(body) = p.get("body") {
            req["headers"]["content-type"] = json!("application/json");
            req["body"] = json!(body.to_string());
        }
    }
    req
}
fn complete(p: &Value, res: &Value) -> Value {
    let clean = |s: &str| redact(s, &[text(&p["creds"]["token"]), &auth(p)]);
    let status = res["status"].as_u64().unwrap_or_default();
    if status == 0 {
        let why = if res["timeout"] == true {
            "it did not answer in time"
        } else if res["oversize"] == true {
            "response exceeded size limit"
        } else {
            res["error"].as_str().unwrap_or("request failed")
        };
        if let Some(site) = site(&p["site"]) {
            return failure(
                0,
                format!("Couldn't reach {site} ({why}). Check the site URL."),
            );
        }
        return failure(0, clean(&format!("Couldn't reach Jira ({why}).")));
    }
    let mut parsed = serde_json::from_str::<Value>(text(&res["raw"])).ok();
    let ok = (200..300).contains(&status);
    if let Some(site) = site(&p["site"]) {
        if ok
            && let Some(id) = parsed
                .as_ref()
                .and_then(|v| v["cloudId"].as_str())
                .filter(|id| cloud(id))
        {
            return json!({"value":id});
        }
        return failure(
            status,
            format!("{site} doesn't look like a Jira Cloud site. Check the site URL."),
        );
    }
    if ok {
        if p["api"] == "/rest/api/3/myself"
            && let Some(user) = parsed.as_mut()
            && let Some(name) = user["displayName"].as_str()
        {
            user["displayName"] = json!(clean(name));
        }
        return parsed.map_or_else(|| json!({}), |value| json!({"value":value}));
    }
    let body = parsed.unwrap_or_default();
    let messages = rows(&body["errorMessages"])
        .iter()
        .chain(
            body["errors"]
                .as_object()
                .into_iter()
                .flat_map(|v| v.values()),
        )
        .chain([&body["message"]])
        .filter_map(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let said = take_chars(&clean(&messages), 300);
    let suffix = if said.is_empty() || status == 401 && said == "Unauthorized" {
        String::new()
    } else {
        format!(": {said}")
    };
    match status {
        401 => failure(
            401,
            format!(
                "Jira didn't accept the email and API token (401){suffix}. Check both, and that the token hasn't expired or been revoked."
            ),
        ),
        403 => failure(
            403,
            format!("The office's Jira account has no access to that (403){suffix}"),
        ),
        429 => {
            let mut error = failure(
                429,
                "Jira is rate limiting the office (429). It tries again in a while.",
            );
            if res["retryAfter"].as_f64().is_some_and(|v| v > 0.) {
                error["retryAfter"] = res["retryAfter"].clone()
            }
            error
        }
        _ => failure(
            status,
            if said.is_empty() {
                format!("Jira answered {status}")
            } else {
                said
            },
        ),
    }
}

fn ticket(site: &str, raw: &Value) -> Value {
    let f = &raw["fields"];
    let category = match text(&f["status"]["statusCategory"]["key"]) {
        "done" => "done",
        "new" => "new",
        _ => "indeterminate",
    };
    let mut out = json!({"key":raw["key"],"summary":text(&f["summary"]),"type":text(&f["issuetype"]["name"]),"priority":text(&f["priority"]["name"]),
        "status":text(&f["status"]["name"]),"category":category,"url":format!("{site}/browse/{}",text(&raw["key"])),"updated":text(&f["updated"])});
    if let Some(name) = f["assignee"]["displayName"].as_str() {
        out["assignee"] = json!(name)
    }
    out
}

#[derive(Default)]
pub(super) struct Pages {
    items: Vec<Value>,
    tokens: HashSet<String>,
}
impl Pages {
    fn page(&mut self, p: &Value) -> Value {
        self.items.extend(
            rows(&p["issues"])
                .iter()
                .take(500 - self.items.len())
                .cloned(),
        );
        if let Some(token) = p["nextPageToken"].as_str().filter(|s| !s.is_empty())
            && self.items.len() < 500
            && self.tokens.len() < 500
            && self.tokens.insert(token.into())
        {
            return json!({"nextPageToken":token});
        }
        json!({"items":std::mem::take(&mut self.items)})
    }
}
#[derive(Default)]
pub(super) struct Floor {
    generation: u64,
    backoff_until: u64,
    strikes: u32,
    board: Value,
}
impl Floor {
    pub(super) fn reset(&mut self, epic: &Value, connected: bool) {
        self.generation += 1;
        self.strikes = 0;
        self.backoff_until = 0;
        self.board = if connected && epic.is_object() {
            json!({"epic":epic["key"],"items":[],"fetchedAt":0,"loading":false})
        } else {
            Value::Null
        }
    }
    fn start(&mut self, p: &Value) -> Value {
        let now = p["now"].as_u64().unwrap_or_default();
        if self.board.is_null()
            || self.board["loading"] == true
            || p["force"] != true && now < self.backoff_until
        {
            return Value::Null;
        }
        self.board["loading"] = json!(true);
        json!({"board":self.board,"generation":self.generation})
    }
    fn finish(&mut self, p: &Value) -> Value {
        if p["generation"] != self.generation || self.board["loading"] != true {
            return Value::Null;
        }
        let now = p["now"].as_u64().unwrap_or_default();
        if p["error"].is_string() {
            if p["status"] == 429 {
                self.strikes = (self.strikes + 1).min(5);
                let delay = (60000u64 << (self.strikes - 1)).min(600000);
                let retry = (p["retryAfter"].as_f64().unwrap_or_default() * 1000.) as u64;
                self.backoff_until = now.saturating_add(delay.max(retry));
            }
            self.board["loading"] = json!(false);
            self.board["error"] = p["error"].clone();
            self.board["fetchedAt"] = json!(now);
        } else {
            self.strikes = 0;
            self.backoff_until = 0;
            let items = rows(&p["items"])
                .iter()
                .map(|issue| ticket(text(&p["site"]), issue))
                .collect::<Vec<_>>();
            self.board =
                json!({"epic":self.board["epic"],"loading":false,"fetchedAt":now,"items":items});
        }
        self.board.clone()
    }
}
pub(super) fn call(service: &mut Provider, method: &str, p: &Value) -> Result<Value, String> {
    let saved = &mut service.saved;
    Ok(match method {
        "site" => json!(site(p)),
        "language" => json!(locale(text(p))),
        "redact" => json!(redact(
            text(&p["text"]),
            &rows(&p["secrets"])
                .iter()
                .map(text)
                .filter(|s| s.encode_utf16().count() >= 4)
                .collect::<Vec<_>>()
        )),
        "prepare" => prepare(p),
        "complete" => complete(p, &p["response"]),
        "send" => {
            let req = prepare(p);
            if req["error"].is_string() {
                req
            } else {
                complete(p, &http::request(&req))
            }
        }
        "page" => service.pages.page(p),
        "ticket" => ticket(text(&p["site"]), &p["raw"]),
        "validate" => validate(p),
        "saved" => saved.clone(),
        "connection" => {
            if saved.is_object() {
                json!({"site":saved["site"],"email":saved["email"],"name":saved["name"],"by":saved["by"],"at":saved["at"]})
            } else {
                Value::Null
            }
        }
        "save" => {
            if persist(&service.file, p).is_err() {
                return Ok(json!("Could not save Jira settings to disk."));
            }
            *saved = p.clone();
            Value::Null
        }
        "clear" => {
            if fs::remove_file(&service.file)
                .is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound)
            {
                let _ = persist(&service.file, &Value::Null);
            }
            *saved = Value::Null;
            Value::Null
        }
        "epic" => {
            let kind = &p["raw"]["fields"]["issuetype"];
            let key = text(&p["key"]);
            if kind["name"] != "Epic" && kind["hierarchyLevel"] != 1 {
                return Ok(
                    json!({"error":format!("{key} is a {}, not an epic",kind["name"].as_str().unwrap_or("ticket"))}),
                );
            }
            let epic = json!({"key":key,"summary":text(&p["raw"]["fields"]["summary"]),"by":p["by"],"at":p["now"]});
            if persist(&service.file, &epic).is_err() {
                return Ok(json!({"error":"Could not save Jira epic to disk."}));
            }
            *saved = epic.clone();
            json!({"epic":epic})
        }
        "reset" => {
            service.floor.reset(saved, *p == true);
            service.floor.board.clone()
        }
        "board" => service.floor.board.clone(),
        "start" => service.floor.start(p),
        "finish" => service.floor.finish(p),
        "parent" => {
            let key = text(&p["key"]);
            let epic = text(&saved["key"]);
            if saved.is_null() || p["epic"] != epic {
                return Ok(failure(
                    409,
                    "The floor's Jira epic changed while that was read. Open the ticket again.",
                ));
            }
            if p["parent"] != epic {
                return Ok(failure(403, format!("{key} isn't one of {epic}'s tickets")));
            }
            Value::Null
        }
        _ => return Err("Unknown Jira action".into()),
    })
}
