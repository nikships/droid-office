//! Follow a changing transcript while suppressing backlog on call start.
//! A rebuild invalidates removed assistant turns before delivering new ones.
use super::*;
use std::collections::HashSet;
#[derive(Default)]
pub(super) struct Cursor {
    seen: HashSet<String>,
    request: Option<String>,
    arming: Option<Value>,
    captured: bool,
    started: i64,
}
impl Cursor {
    pub(super) fn call(&mut self, action: &str, p: &Value) -> Value {
        if action == "arm" {
            self.arming = Some(p["session"].clone());
            self.started = p["started"].as_i64().unwrap_or_default();
            return Value::Null;
        }
        if action == "reset" {
            self.captured = false;
            self.request = None;
            return Value::Null;
        }
        let prefix = format!("{}:", text(p, "session"));
        let records = list(&p["records"]);
        let mut result = json!({});
        let key = |r: &Value| format!("{prefix}{}", text(r, "id"));
        if p["rebuilt"] == true {
            let active = records
                .iter()
                .filter(|r| r["role"] == "assistant")
                .map(key)
                .collect::<HashSet<_>>();
            self.seen
                .retain(|id| !id.starts_with(&prefix) || active.contains(id));
            self.request = None;
            if self.captured {
                result["rewound"] = json!(self.seen);
            }
        }
        let arming = !self.captured
            && self
                .arming
                .as_ref()
                .is_some_and(|v| v.is_null() || v == &p["session"]);
        let mut messages = Vec::new();
        for record in records {
            if record["role"] == "user" {
                self.request = record["text"].as_str().map(str::to_owned);
                continue;
            }
            let id = key(record);
            if !self.seen.insert(id.clone())
                || arming
                || (!self.captured && record["at"].as_i64().is_some_and(|t| t < self.started))
            {
                continue;
            }
            let mut message = json!({"id":id,"text":record["text"]});
            if let Some(request) = &self.request {
                message["request"] = json!(request);
            }
            messages.push(message);
        }
        if arming {
            self.arming = None;
        }
        self.captured = true;
        result["messages"] = Value::Array(messages);
        result
    }
}
