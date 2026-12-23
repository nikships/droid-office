//! A loopback preview holds two distinct random capabilities. Only the host
//! may report diagnostics. Frame and asset URLs never carry the host key.
use super::*;
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use std::collections::VecDeque;
use subtle::ConstantTimeEq;
const PATH: &str = "/office/preview/";
const LIFETIME: u64 = 600_000;
const MAX: usize = 16;

pub(super) fn key() -> Result<String, String> {
    let mut bytes = [0; 24];
    getrandom::fill(&mut bytes).map_err(|_| "Preview capability unavailable")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
pub(super) fn decode(raw: &str) -> Option<String> {
    let mut chars = raw.bytes();
    let mut out = vec![];
    while let Some(b) = chars.next() {
        if b == b'%' {
            let hi = char::from(chars.next()?).to_digit(16)?;
            let lo = char::from(chars.next()?).to_digit(16)?;
            out.push((hi * 16 + lo) as u8)
        } else {
            out.push(b)
        }
    }
    String::from_utf8(out).ok()
}
struct Lease {
    id: u64,
    owner: Value,
    created: Value,
    rev: Value,
    host: String,
    assets: String,
    expires: u64,
    connected: bool,
    errors: Vec<String>,
}
impl Lease {
    fn current(&self, p: &Value) -> Option<bool> {
        let card = &p["card"];
        if card["app"] != true
            || card["created"] != self.created
            || p["active"] != true
            || p["now"].as_u64()? >= self.expires
        {
            return None;
        }
        Some(card["rev"] != self.rev || card["status"] != "ok" || card["state"] != "ok")
    }
    fn page(&self, p: &Value, stale: bool) -> Result<Value, String> {
        let nonce = key()?;
        let url = format!("{PATH}{}/{}", self.assets, http::encode(text(p, "entry")?));
        let config=json!({"card":p["public"],"state":p["state"],"src":url,"stale":stale,"expiresAt":self.expires}).to_string().replace('<',"\\u003c");
        let frame = &p["frame"];
        let width = p["width"]
            .as_u64()
            .ok_or("Missing preview width")?
            .to_string();
        let mut buttons = String::new();
        for name in ["Fit", "360", "640", &width] {
            buttons.push_str(&format!(
                r#"<button aria-pressed="{}">{name}</button>"#,
                name == "Fit"
            ))
        }
        // Substitute serialized, untrusted card state last. It must never become
        // HTML, or participate in another round of template expansion.
        let page = include_str!("preview.html")
            .replace("{{WIDTH}}", &width)
            .replace("{{REV}}", &self.rev.to_string())
            .replace("{{BUTTONS}}", &buttons)
            .replace("{{SANDBOX}}", text(frame, "sandbox")?)
            .replace("{{ALLOW}}", text(frame, "allow")?)
            .replace("{{REFERRER}}", text(frame, "referrerpolicy")?)
            .replace("{{CHANNEL}}", text(p, "channel")?)
            .replace("{{MAX_ERRORS}}", &p["maxErrors"].to_string())
            .replace("{{MAX_MESSAGE}}", &p["maxMessage"].to_string())
            .replace("{{NONCE}}", &nonce)
            .replace("{{CONFIG}}", &config);
        Ok(json!({"page":page,"headers":{
        "content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff",
        "content-security-policy":format!("default-src 'none'; frame-ancestors 'none'; base-uri 'none'; frame-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-{nonce}'")
        }}))
    }
}
#[derive(Default)]
pub(super) struct Previews {
    leases: VecDeque<Lease>,
    next: u64,
}
impl Previews {
    fn open(&mut self, p: &Value) -> Result<Value, String> {
        let card = &p["card"];
        if !card.is_object() {
            return Ok(json!("No such card. Use whiteboard_read to list cards."));
        }
        if card["app"] != true {
            return Ok(json!(
                "Preview needs an app card. Use whiteboard_card action \"init\" with template \"app\"."
            ));
        }
        if card["status"] != "ok"
            || card["state"] != "ok"
            || card["sig"].as_str().is_none_or(str::is_empty)
            || card["format"] != "app"
        {
            return Ok(json!(
                "Preview needs a successful build. Check whiteboard_read for build status and errors, then retry."
            ));
        }
        if apps::call("signature", &json!({"dir":card["path"]}))? != card["sig"] {
            return Ok(json!(
                "The app changed since its last build. Wait for the rebuild, then request a new preview."
            ));
        }
        let now = p["now"].as_u64().ok_or("Missing preview time")?;
        let expires = now.saturating_add(LIFETIME);
        let host = key()?;
        let assets = key()?;
        let url = format!("{}{PATH}{host}", text(p, "hookUrl")?);
        let mut released = vec![];
        self.leases.retain(|lease| {
            if lease.owner == p["owner"] || lease.expires <= now {
                released.push(lease.id);
                false
            } else {
                true
            }
        });
        if self.leases.len() >= MAX
            && let Some(old) = self.leases.pop_front()
        {
            released.push(old.id)
        }
        self.next += 1;
        self.leases.push_back(Lease {
            id: self.next,
            owner: p["owner"].clone(),
            created: card["created"].clone(),
            rev: card["rev"].clone(),
            host,
            assets,
            expires,
            connected: false,
            errors: vec![],
        });
        Ok(
            json!({"id":self.next,"released":released,"lifetime":LIFETIME,"previewUrl":url,"expiresAt":expires,"contentRev":card["rev"]}),
        )
    }
    fn route(&self, p: &Value) -> Value {
        let origin = format!("http://127.0.0.1:{}", p["port"]);
        if format!("http://{}", p["host"].as_str().unwrap_or_default()) != origin {
            return json!({"status":403,"body":{"error":"Local previews only"}});
        }
        let Some(raw) = p["path"].as_str().and_then(|s| s.strip_prefix(PATH)) else {
            return Value::Null;
        };
        let (token, asset) = raw
            .split_once('/')
            .map_or((raw, None), |(a, b)| (a, Some(b)));
        let Some(lease) = self.leases.iter().find(|s| {
            let expected = if asset.is_some() { &s.assets } else { &s.host };
            bool::from(expected.as_bytes().ct_eq(token.as_bytes()))
        }) else {
            return Value::Null;
        };
        let id = lease.id;
        if asset.is_none() && p["method"] == "POST" {
            if p["origin"] != origin || p["contentType"] != "application/json" {
                return json!({"id":id,"status":403,"body":{}});
            }
            return json!({"id":id,"action":"diagnostic"});
        }
        if p["method"] != "GET" && p["method"] != "HEAD" {
            return json!({"id":id,"status":405,"body":{}});
        }
        if let Some(raw) = asset {
            let Some(rel) = decode(raw) else {
                return json!({"id":id,"status":400,"body":{"error":"Invalid preview request"}});
            };
            return json!({"id":id,"action":"asset","rel":rel});
        }
        json!({"id":id,"action":if p["status"]==true{"status"}else{"page"}})
    }
    pub(super) fn call(&mut self, action: &str, p: &Value) -> Result<Value, String> {
        match action {
            "path" => return Ok(json!(PATH)),
            "open" => return self.open(p),
            "route" => return Ok(self.route(p)),
            "lookup" => {
                return Ok(json!(
                    self.leases.iter().find(|s| s.owner == *p).map(|s| s.id)
                ));
            }
            "drop" => {
                self.leases
                    .retain(|s| s.id != p.as_u64().unwrap_or_default());
                return Ok(Value::Null);
            }
            _ => {}
        }
        let Some(lease) = self.leases.iter_mut().find(|s| p["id"] == s.id) else {
            return Ok(Value::Null);
        };
        let Some(stale) = lease.current(p) else {
            return Ok(Value::Null);
        };
        match action {
            "report" => Ok(
                json!({"contentRev":lease.rev,"stale":stale,"connected":lease.connected,"errors":lease.errors}),
            ),
            "page" => lease.page(p, stale),
            "diagnostic" => {
                let data = &p["report"];
                lease.connected |= data["connected"] == true;
                if lease.errors.len() < 12
                    && let Some(message) = data["error"].as_str()
                {
                    lease.errors.push(String::from_utf16_lossy(
                        &message.encode_utf16().take(480).collect::<Vec<_>>(),
                    ));
                }
                Ok(json!({"stale":stale}))
            }
            "status" => Ok(json!({"stale":stale})),
            _ => Err("Unknown preview operation".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_host_and_frame_capabilities() {
        let mut service = Previews::default();
        let lease = Lease {
            id: 1,
            owner: Value::Null,
            created: json!(1),
            rev: json!(3),
            host: "host".into(),
            assets: "frame".into(),
            expires: 100,
            connected: false,
            errors: vec![],
        };
        let page=lease.page(&json!({"entry":"hello world","width":360,"frame":{"sandbox":"","allow":"","referrerpolicy":""},"channel":"test","public":{"title":"</script>{{NONCE}}"}}),false).unwrap();
        let html = page["page"].as_str().unwrap();
        assert!(html.contains("frame/hello%20world"));
        assert!(html.contains(r"\u003c/script>{{NONCE}}"));
        service.leases.push_back(lease);
        let get = |s: &str| {
            service.route(&json!({"method":"GET","host":"127.0.0.1:3000","port":3000,"path":format!("{PATH}{s}")}))
        };
        assert!(get("frame").is_null());
        assert!(get("host/test").is_null());
        assert_eq!(get("frame/s%20t")["rel"], "s t");
        assert_eq!(get("host")["action"], "page");
        assert_eq!(service.route(&json!({"method":"POST","host":"127.0.0.1:3000","port":3000,"path":format!("{PATH}host"),"origin":"null","contentType":"application/json"}))["status"],403);
        assert_eq!(service.route(&json!({"method":"GET","host":"127.0.0.1:3001","port":3000,"path":format!("{PATH}host")}))["status"],403);
        assert!(
            service
                .call(
                    "status",
                    &json!({"id":1,"card":{"app":true,"created":1},"now":100,"active":true})
                )
                .unwrap()
                .is_null()
        );
    }
}
