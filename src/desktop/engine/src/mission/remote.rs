//! Ordered webhook batches and lead-scoped acknowledgements. Opaque handles
//! keep live floor and event references in the host until a batch is drained.
use super::{Value, json, rows, text};
use serde_json::Map;
use std::collections::{HashMap, HashSet};

const HISTORY: usize = 1000;
type Ordered = Map<String, Value>;
fn remember(map: &mut Ordered, id: String, value: Value) {
    map.insert(id, value);
    if map.len() > HISTORY
        && let Some(oldest) = map.keys().next().cloned()
    {
        map.shift_remove(&oldest);
    }
}

#[derive(Default)]
pub struct Remote {
    pending: HashMap<String, Ordered>,
    pushed: Ordered,
    deliveries: Ordered,
    next: u64,
}
impl Remote {
    fn lookup(&self, lead: &str, delivery: &str) -> Option<&Value> {
        self.deliveries
            .get(delivery)
            .filter(|d| d["lead"] == lead)
            .map(|d| &d["ids"])
    }
    fn scope(&self, lead: &str, p: &Value) -> Value {
        // An unknown or foreign delivery is an empty scope, never an unfiltered read.
        let mut ids = Vec::new();
        let mut seen = HashSet::new();
        let scoped = p["delivery"].is_string() || p["ids"].is_array();
        if scoped {
            if let Some(delivery) = p["delivery"].as_str().and_then(|id| self.lookup(lead, id)) {
                ids.extend_from_slice(rows(delivery))
            }
            ids.extend_from_slice(rows(&p["ids"]));
            ids.retain(|id| seen.insert(id.clone()));
        }
        let mut effective = vec![];
        let mut ignored = vec![];
        for raw in rows(&p["ack"]) {
            let id = text(raw).trim();
            let single = json!(id);
            let expanded = self
                .lookup(lead, id)
                .map(rows)
                .unwrap_or(std::slice::from_ref(&single));
            for id in expanded {
                if !scoped || seen.contains(id) {
                    effective.push(id.clone())
                } else {
                    ignored.push(id.clone())
                }
            }
        }
        json!({"only":scoped.then_some(ids),"effectiveAck":effective,"ignoredAck":ignored})
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let lead = text(&p["lead"]);
        let id = text(&p["id"]);
        match action {
            "stop" => self.pending.clear(),
            "queue" => {
                let team = p["kind"] == "team";
                if team
                    && (self.pushed.contains_key(id)
                        || p["waiting"] == true
                        || (p["gated"] == true && p["source"] == "event"))
                {
                    return Ok(Value::Null);
                }
                let pending = self.pending.entry(lead.into()).or_default();
                let entry = pending.entry(id).or_insert_with(|| {
                    self.next += 1;
                    json!({"token":self.next,"team":team})
                });
                let schedule = match text(&p["source"]) {
                    "gate" => p["traffic"] == "wake_immediately",
                    "manual" => false,
                    _ => true,
                };
                return Ok(json!({"token":entry["token"],"schedule":schedule}));
            }
            "clear" | "drain" => {
                let mut handles = vec![];
                for (key, entry) in self.pending.remove(lead).unwrap_or_default() {
                    handles.push(entry["token"].clone());
                    if action == "drain" && p["deliver"] == true {
                        remember(&mut self.pushed, key, Value::Bool(true))
                    }
                }
                if action == "clear" {
                    self.deliveries.retain(|_, rec| rec["lead"] != lead)
                }
                return Ok(json!(handles));
            }
            "delivery" => remember(
                &mut self.deliveries,
                id.into(),
                json!({"lead":lead,"ids":p["ids"]}),
            ),
            "lookup" => return Ok(self.lookup(lead, id).cloned().unwrap_or_default()),
            "scope" => return Ok(self.scope(lead, &p)),
            _ => return Err(format!("Unknown remote action {action}")),
        }
        Ok(Value::Null)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scoped_acks_do_not_cross_leads() {
        let mut queue = Remote::default();
        queue
            .call("delivery", json!({"lead":"a","id":"d","ids":["one","two"]}))
            .unwrap();
        let p = json!({"delivery":"d","ack":["d"," other "]});
        assert_eq!(queue.scope("a", &p)["effectiveAck"], json!(["one", "two"]));
        assert_eq!(queue.scope("b", &p)["effectiveAck"], json!([]));
        queue.call("clear", json!({"lead":"a"})).unwrap();
        assert_eq!(queue.scope("a", &p)["only"], json!([]));
    }
    #[test]
    fn held_event_is_drained_once() {
        let mut queue = Remote::default();
        let p = json!({"lead":"a","id":"team:f:1","kind":"team","source":"gate","traffic":"hold_for_batch"});
        let first = queue.call("queue", p.clone()).unwrap();
        assert_eq!(first["schedule"], false);
        assert_eq!(first, queue.call("queue", p.clone()).unwrap());
        assert_eq!(
            queue
                .call("drain", json!({"lead":"a","deliver":true}))
                .unwrap(),
            json!([first["token"]])
        );
        assert!(queue.call("queue", p).unwrap().is_null());
    }
}
