//! Stateless Streamable HTTP for Office's tools-only MCP server. A ticket
//! identifies one HTTP exchange, never a session, a client ID or a credential.
//! Keep no tool arguments, authorization headers or results in the pending map.
use super::{Reply, Value, json, text};
use std::collections::HashMap;
use url::Url;

const LEGACY: [&str; 5] = [
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
    "2024-10-07",
];
const MODERN: &str = "2026-07-28";
const REV: &str = "io.modelcontextprotocol/protocolVersion";
const INFO: &str = "io.modelcontextprotocol/clientInfo";
const CAPS: &str = "io.modelcontextprotocol/clientCapabilities";
const SERVER: &str = "io.modelcontextprotocol/serverInfo";
const MAX_BODY: usize = 4 * 1024 * 1024;
const MAX_ACTIVE: usize = 1024;
fn implementation() -> Value {
    json!({"name":"droid-office","version":"1.0.0"})
}
fn id(v: &Value) -> bool {
    v.is_string() || v.is_u64() || v.is_i64()
}
fn error(code: i32, message: &str) -> Value {
    json!({"code":code,"message":message})
}
fn response(status: u16, body: Value) -> Value {
    let mut headers = json!({"content-type":"application/json"});
    if status == 405 {
        headers["allow"] = json!("POST")
    }
    json!({"status":status,"headers":headers,"body":body.to_string()})
}
fn reject(status: u16, code: i32, message: &str) -> Value {
    response(
        status,
        json!({"jsonrpc":"2.0","id":null,"error":error(code,message)}),
    )
}
fn frame(value: Value, stream: bool) -> String {
    if stream {
        format!("event: message\ndata: {value}\n\n")
    } else {
        value.to_string()
    }
}
fn headers(stream: bool) -> Value {
    if stream {
        json!({"content-type":"text/event-stream","cache-control":"no-cache, no-transform","connection":"keep-alive","x-accel-buffering":"no"})
    } else {
        json!({"content-type":"application/json"})
    }
}

fn allowed_host(p: &Value) -> bool {
    let authority = text(&p["host"]);
    if authority.is_empty()
        || authority.contains(['@', '/', '?', '#', '\\', '%', ','])
        || authority.chars().any(char::is_whitespace)
    {
        return false;
    }
    let Ok(host) = Url::parse(&format!("http://{authority}")) else {
        return false;
    };
    let Some(name) = host.host_str() else {
        return false;
    };
    if let Some(expected) = p["expected"].as_str() {
        return name.eq_ignore_ascii_case(expected);
    }
    if !matches!(name, "localhost" | "127.0.0.1" | "[::1]") {
        return false;
    }
    if let Some(origin) = p["origin"].as_str() {
        return Url::parse(origin).is_ok_and(|url| url.origin() == host.origin());
    }
    true
}

#[derive(Default)]
pub(super) struct Wire {
    next: u64,
    pending: HashMap<u64, Exchange>,
}
struct Exchange {
    id: Value,
    scope: Value,
    method: String,
    progress: Value,
    stream: bool,
    modern: bool,
}
impl Exchange {
    fn failure(&self, code: i32, message: &str) -> Value {
        let body = json!({"jsonrpc":"2.0","id":self.id,"error":error(code,message)});
        if self.modern {
            return response(if code == -32601 { 404 } else { 400 }, body);
        }
        json!({"status":200,"headers":headers(self.stream),"body":frame(body,self.stream)})
    }
    fn complete(&self, mut result: Value) -> String {
        if self.modern {
            result["resultType"] = json!("complete");
            result["_meta"][SERVER] = implementation();
            if matches!(self.method.as_str(), "tools/list" | "server/discover") {
                result["cacheScope"] = json!("private");
                result["ttlMs"] = json!(0);
            }
        }
        frame(
            json!({"result":result,"jsonrpc":"2.0","id":self.id}),
            self.stream,
        )
    }
}

impl Wire {
    pub(super) fn call(&mut self, action: &str, mut p: Value) -> Reply {
        let ticket = p["ticket"].as_u64().unwrap_or_default();
        Ok(match action {
            "limit" => json!(MAX_BODY),
            "host" => {
                if allowed_host(&p) {
                    Value::Null
                } else {
                    reject(403, -32000, "Invalid Host or Origin header")
                }
            }
            "open" => self.open(&p),
            "progress" => {
                let Some(exchange) = self.pending.get(&ticket) else {
                    return Ok(Value::Null);
                };
                if !exchange.stream || !id(&exchange.progress) || !p["value"].is_number() {
                    return Ok(Value::Null);
                }
                let mut params = json!({"progressToken":exchange.progress,"progress":p["value"]});
                if !text(&p["message"]).is_empty() {
                    params["message"] = p["message"].take()
                }
                json!(frame(
                    json!({"jsonrpc":"2.0","method":"notifications/progress","params":params}),
                    true
                ))
            }
            "finish" => {
                let exchange = self
                    .pending
                    .remove(&ticket)
                    .ok_or("MCP exchange already closed")?;
                if !p["result"].is_object() {
                    json!(frame(
                        json!({"jsonrpc":"2.0","id":exchange.id,"error":error(-32603,"The office could not answer this MCP request.")}),
                        exchange.stream
                    ))
                } else {
                    json!(exchange.complete(p["result"].take()))
                }
            }
            "drop" => {
                self.pending.remove(&ticket);
                Value::Null
            }
            _ => return Err("Unknown MCP exchange operation".into()),
        })
    }

    fn open(&mut self, p: &Value) -> Value {
        if p["method"] != "POST" {
            return reject(405, -32000, "Method not allowed.");
        }
        let raw = text(&p["raw"]);
        if p["tooLarge"] == true || raw.len() > MAX_BODY {
            return reject(413, -32000, "Request body too large");
        }
        if !text(&p["contentType"])
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .eq_ignore_ascii_case("application/json")
        {
            return reject(
                415,
                -32000,
                "Unsupported Media Type: Content-Type must be application/json",
            );
        }
        let Ok(body) = serde_json::from_str::<Value>(raw) else {
            return reject(400, -32700, "Parse error");
        };
        if body["jsonrpc"] != "2.0"
            || body.get("id").is_some_and(|v| !id(v))
            || body.get("params").is_some_and(|v| !v.is_object())
        {
            return reject(400, -32600, "Bad Request: invalid JSON-RPC message");
        }
        let method = text(&body["method"]);
        let params = &body["params"];
        let meta = &params["_meta"];
        let version = text(&p["version"]);
        let envelope = text(&meta[REV]);
        let modern = version == MODERN || !envelope.is_empty();
        if modern {
            if version != MODERN || envelope != MODERN {
                return reject(
                    400,
                    -32602,
                    "Invalid MCP-Protocol-Version or protocol version envelope",
                );
            }
            if !meta[CAPS].is_object()
                || !meta[INFO]["name"].is_string()
                || !meta[INFO]["version"].is_string()
            {
                return reject(400, -32602, "Missing client information or capabilities");
            }
            if !p["rpcMethod"].is_string()
                || (method == "tools/call" && p["rpcName"] != params["name"])
            {
                return reject(
                    400,
                    -32602,
                    "Missing or mismatched MCP method or name header",
                );
            }
        } else if !version.is_empty() && !LEGACY.contains(&version) {
            return reject(400, -32000, "Unsupported protocol version");
        }
        if p["rpcMethod"].is_string() && p["rpcMethod"] != method {
            return reject(400, -32602, "MCP method header does not match request");
        }
        let accept = text(&p["accept"]).to_ascii_lowercase();
        let accepts = |mime: &str| {
            accept
                .split(',')
                .any(|item| item.split(';').next().unwrap_or_default().trim() == mime)
        };
        if !accept.is_empty()
            && !accepts("application/json")
            && !accepts("application/*")
            && !accepts("*/*")
        {
            return reject(
                406,
                -32000,
                "Not Acceptable: client must accept application/json",
            );
        }
        if method.is_empty() {
            if id(&body["id"]) && (body.get("result").is_some() || body["error"].is_object()) {
                return json!({"status":202});
            }
            return reject(400, -32600, "Bad Request: method required");
        }
        let scope = &p["scope"];
        if body.get("id").is_none() {
            let mut ack = json!({"status":202});
            if method == "notifications/cancelled" && id(&params["requestId"]) && !scope.is_null() {
                // Separate clients can reuse IDs. Do not guess across two matching streams.
                let mut matches = self
                    .pending
                    .iter()
                    .filter(|(_, e)| e.scope == *scope && e.id == params["requestId"]);
                if let Some((ticket, _)) = matches.next()
                    && matches.next().is_none()
                {
                    ack["cancel"] = json!(ticket)
                }
            }
            return ack;
        }
        let stream = if modern {
            id(&meta["progressToken"])
        } else {
            accepts("text/event-stream")
        };
        let exchange = Exchange {
            id: body["id"].clone(),
            scope: scope.clone(),
            method: method.into(),
            progress: meta["progressToken"].clone(),
            stream,
            modern,
        };
        if params.get("_meta").is_some_and(|v| !v.is_object())
            || meta.get("progressToken").is_some_and(|v| !id(v))
        {
            return exchange.failure(-32602, "Invalid request metadata");
        }
        let inline = match method {
            "initialize" if !modern => {
                if !params["protocolVersion"].is_string()
                    || !params["clientInfo"]["name"].is_string()
                    || !params["clientInfo"]["version"].is_string()
                    || !params["capabilities"].is_object()
                {
                    return exchange.failure(-32602, "Invalid initialization parameters");
                }
                let requested = text(&params["protocolVersion"]);
                let negotiated = if LEGACY.contains(&requested) {
                    requested
                } else {
                    LEGACY[0]
                };
                json!({"protocolVersion":negotiated,"capabilities":{"tools":{}},"serverInfo":implementation(),"instructions":p["instructions"]})
            }
            "server/discover" if modern => {
                json!({"supportedVersions":[MODERN],"capabilities":{"tools":{}},"instructions":p["instructions"]})
            }
            "ping" if !modern => json!({}),
            "tools/list" => {
                if params.get("cursor").is_some_and(|v| !v.is_string()) {
                    return exchange.failure(-32602, "Invalid tools/list cursor");
                }
                Value::Null
            }
            "tools/call" => {
                if !params["name"].is_string()
                    || params.get("arguments").is_some_and(|v| !v.is_object())
                {
                    return exchange.failure(-32602, "Invalid tools/call parameters");
                }
                Value::Null
            }
            _ => return exchange.failure(-32601, "Method not found"),
        };
        if !inline.is_null() {
            return json!({"status":200,"headers":headers(stream),"body":exchange.complete(inline)});
        }
        if self.pending.len() >= MAX_ACTIVE {
            return reject(503, -32000, "Too many active Office MCP requests");
        }
        self.next += 1;
        self.pending.insert(self.next, exchange);
        json!({"status":200,"headers":headers(stream),"ticket":self.next,"stream":stream,"method":method,"params":params})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn open(w: &mut Wire, scope: &str, body: Value) -> Value {
        w.open(&json!({"scope":scope,"method":"POST","contentType":"application/json","raw":body.to_string(),"accept":"application/json, text/event-stream"}))
    }
    #[test]
    fn cancellation_must_match_one_live_exchange_in_credential_scope() {
        let mut wire = Wire::default();
        let body = json!({"jsonrpc":"2.0","method":"tools/call","id":7,"params":{"name":"wait"}});
        let cancel =
            json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":7}});
        let a = open(&mut wire, "key1", body.clone());
        assert!(open(&mut wire, "key2", cancel.clone())["cancel"].is_null());
        let b = open(&mut wire, "key2", body.clone());
        assert_eq!(
            open(&mut wire, "key1", cancel.clone())["cancel"],
            a["ticket"]
        );
        assert_eq!(
            open(&mut wire, "key2", cancel.clone())["cancel"],
            b["ticket"]
        );
        let duplicate = open(&mut wire, "key1", body);
        assert!(open(&mut wire, "key1", cancel.clone())["cancel"].is_null());
        wire.call("drop", duplicate).unwrap();
        wire.call("drop", a).unwrap();
        assert!(open(&mut wire, "key1", cancel)["cancel"].is_null());
        wire.call("drop", b).unwrap();
        assert!(wire.pending.is_empty());
    }
    #[test]
    fn request_limits_and_host_checks_fail_before_dispatch() {
        let mut wire = Wire::default();
        for host in [
            "localhost.evil",
            "localhost@evil",
            "evil@localhost",
            "localhost:3000/path",
            "127.0.0.1,evil",
            "",
        ] {
            assert!(!allowed_host(&json!({"host":host})));
        }
        assert!(allowed_host(&json!({"host":"[::1]:8080"})));
        assert!(!allowed_host(
            &json!({"host":"localhost:1234","origin":"https://foreign.test"})
        ));
        assert_eq!(
            wire.open(&json!({"method":"POST","tooLarge":true}))["status"],
            413
        );
        assert_eq!(
            open(
                &mut wire,
                "a",
                json!([{"id":1,"method":"tools/list","jsonrpc":"2.0"}])
            )["status"],
            400
        );
        assert_eq!(wire.open(&json!({"method":"GET"}))["status"], 405);
        assert!(wire.pending.is_empty());
    }
}
