//! MCP commands share the ordinary office dispatcher. A read has both a
//! transport receipt and a typed response. Either one can arrive first.
use serde_json::{Value, json};

pub struct Owner {
    request: String,
    expect: Option<String>,
    notes: Vec<String>,
    receipt: Option<Value>,
    reply: Option<Value>,
    scheduled: bool,
    settled: bool,
}
fn text(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| !s.is_empty())
}

impl Owner {
    pub fn new(init: Value) -> Result<Self, String> {
        let mut bytes = [0u8; 8];
        getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
        let request = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
        Ok(Self {
            request,
            expect: text(&init["expect"]).map(str::to_owned),
            notes: vec![],
            receipt: None,
            reply: None,
            scheduled: false,
            settled: false,
        })
    }
    fn complete(&self) -> bool {
        self.receipt.as_ref().is_some_and(|r| {
            text(&r["error"]).is_some() || self.expect.is_none() || self.reply.is_some()
        })
    }
    fn delivered(&mut self, m: Value) -> Value {
        let mut effects = json!({});
        match m["t"].as_str() {
            Some("action.result") if m["requestId"] == self.request && self.receipt.is_none() => {
                self.receipt = Some(m)
            }
            Some("toast") => {
                if let Some(note) = m["text"].as_str() {
                    self.notes.push(note.to_owned());
                    if m["level"] != "info" {
                        effects["refused"] = json!(note)
                    }
                }
            }
            Some(t) if self.expect.as_deref() == Some(t) && self.reply.is_none() => {
                self.reply = Some(m)
            }
            _ => {}
        }
        if self.complete() && !self.scheduled {
            self.scheduled = true;
            effects["ready"] = json!(true);
        }
        effects
    }
    fn finish(&mut self, p: &Value) -> Value {
        let pending = p["timeout"] == true && !self.complete();
        let mut result = json!({});
        let receipt = self.receipt.as_ref().unwrap_or(&Value::Null);
        if let Some(id) = text(&receipt["workerId"]) {
            result["workerId"] = json!(id)
        }
        let failure =
            text(&receipt["error"]).or_else(|| self.reply.as_ref().and_then(|v| text(&v["error"])));
        if let Some(message) = failure {
            result["error"] = json!(message)
        }
        if pending {
            result["pending"] = true.into();
        }
        if failure.is_none()
            && !pending
            && self.reply.is_none()
            && self.notes.is_empty()
            && p["unconfirmed"] == true
        {
            result["unconfirmed"] = true.into();
        }
        if let Some(reply) = self.reply.take() {
            result["reply"] = reply;
        }
        result["notes"] = json!(std::mem::take(&mut self.notes));
        self.settled = true;
        result
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if self.settled {
            return Ok(Value::Null);
        }
        Ok(match action {
            "client" => {
                let floor = ["target", "selected", "requested", "home"]
                    .iter()
                    .find_map(|&field| p[field].as_str());
                json!({"requestId":self.request,"id":format!("mcp-{}",self.request),"floor":floor,"timeout":30_000})
            }
            "note" => {
                if let Some(s) = p.as_str() {
                    self.notes.push(s.to_owned())
                }
                Value::Null
            }
            "message" => self.delivered(p),
            "finish" => self.finish(&p),
            _ => return Err("Unexpected owner action".into()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn read_collects_both_parts_and_ignores_unrelated_receipts() {
        for reverse in [true, false] {
            let mut r = Owner::new(json!({"expect":"thread.snapshot"})).unwrap();
            r.delivered(json!({"t":"action.result","requestId":"unrelated","error":"bad"}));
            let mut pair = [
                json!({"t":"action.result","requestId":r.request,"workerId":"w"}),
                json!({"t":"thread.snapshot","entries":[]}),
            ];
            if reverse {
                pair.reverse();
            }
            assert_ne!(r.delivered(pair[0].take())["ready"], true);
            assert_eq!(r.delivered(pair[1].take())["ready"], true);
            r.delivered(json!({"t":"toast","text":"issued","level":"info"}));
            let out = r.finish(&Value::Null);
            assert_eq!(out["workerId"], "w");
            assert_eq!(out["notes"], json!(["issued"]));
            assert!(r.call("finish", json!({"timeout":true})).unwrap().is_null());
        }
    }
    #[test]
    fn a_timeout_does_not_replay_a_write_or_promise_success() {
        let mut r = Owner::new(Value::Null).unwrap();
        assert_eq!(
            r.finish(&json!({"timeout":true})),
            json!({"pending":true,"notes":[]})
        );
        assert!(
            r.call(
                "message",
                json!({"t":"action.result","requestId":r.request})
            )
            .unwrap()
            .is_null()
        );
    }
}
