//! Admission, routing, flow control and per-connection request history.
//! The caller holds the actual sockets and supplies only current observations.
mod board;
mod commands;
mod hire;
mod host;
mod http;
mod mcp;
mod office;
mod state;
mod websocket;
use serde_json::{Value, json};
use std::collections::HashSet;

#[derive(Default)]
pub struct Dispatch {
    requests: HashSet<String>,
    host: host::Host,
    office: office::Office,
    state: state::State,
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}
fn clip(value: &str, limit: usize) -> &str {
    let mut n = 0;
    for (off, ch) in value.char_indices() {
        n += ch.len_utf16();
        if n > limit {
            return &value[..off];
        }
    }
    value
}

impl Dispatch {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            state: state::State::new(&init)?,
            ..Self::default()
        })
    }

    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            s if s.starts_with("host.") => return self.host.call(&s[5..], &p),
            s if s.starts_with("mcp.") => return mcp::call(&s[4..], &p),
            s if s.starts_with("command.") => return commands::plan(&s[8..], &p),
            "board" => board::plan(&p),
            "hire" => hire::plan(&p),
            "checkHire" => hire::check(&p),
            "http" => http::route(&p),
            "body" => http::body(&p),
            "floorPath" => json!(http::floor_path(text(&p["path"]), text(&p["method"]))),
            "update" => http::update(&p),
            "upgrade" => websocket::upgrade(&p),
            "connect" => return self.office.connect(&p),
            s if s.starts_with("office.") => return self.office.call(&s[7..], p),
            "decode" => serde_json::from_str::<Value>(text(&p))
                .ok()
                .filter(|m| m["t"].is_string())
                .unwrap_or_default(),
            "admit" => self.admit(&p),
            "queue" => websocket::queue(&p),
            "answer" => websocket::answer(&p),
            "delivery" => websocket::delivery(&p),
            "summary" => state::status(&p),
            "waiting" => json!(state::waiting(&p)),
            _ => return self.state.call(action, p),
        })
    }
}
