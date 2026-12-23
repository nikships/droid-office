//! Per-worker stream subscribers and user-visible viewers differ: an observer
//! can receive raw output without acknowledging a pending question.
mod runtime;
use super::{Reply, Value, json, number, rows, text};
use std::collections::HashMap;

#[derive(Default)]
struct Audience {
    streams: Vec<String>,
    viewers: Vec<String>,
}
#[derive(Default)]
pub(super) struct Live {
    runtime: runtime::Runtime,
    audiences: HashMap<String, Audience>,
}

fn add(list: &mut Vec<String>, client: &str) {
    if !list.iter().any(|s| s == client) {
        list.push(client.to_owned())
    }
}
fn size(value: &Value, min: u64, max: u64) -> u64 {
    (value.as_f64().unwrap_or_default() as u64).clamp(min, max)
}

impl Live {
    fn open(&mut self, p: &Value, stream: bool) -> Value {
        let worker = text(&p["id"]);
        let client = text(&p["client"]);
        let a = self.audiences.entry(worker.into()).or_default();
        let shared = a.streams.iter().any(|s| s != client);
        if stream {
            add(&mut a.streams, client)
        } else {
            a.streams.retain(|s| s != client)
        }
        let watch = p["watch"] == true;
        if watch {
            add(&mut a.viewers, client)
        }
        if a.streams.is_empty() && a.viewers.is_empty() {
            self.audiences.remove(worker);
        }
        json!({"shared":shared,"open":watch,"ack":watch && p["status"]!="needs_input"})
    }
    fn detach(&mut self, p: &Value) -> Value {
        let mut changed = vec![];
        let client = text(&p["client"]);
        self.audiences.retain(|id, a| {
            if p["id"].is_string() && p["id"] != *id {
                return true;
            }
            let before = a.streams.len() + a.viewers.len();
            a.streams.retain(|s| s != client);
            a.viewers.retain(|s| s != client);
            let after = a.streams.len() + a.viewers.len();
            if before != after {
                changed.push(json!({"id":id,"open":!a.viewers.is_empty()}))
            }
            after > 0
        });
        json!(changed)
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        let id = text(&p["id"]);
        Ok(match action {
            s if s.starts_with("runtime.") => return self.runtime.call(&s[8..], p),
            "open" | "attach" => self.open(&p, action == "attach"),
            "detach" => self.detach(&p),
            "remove" => {
                self.audiences.remove(id);
                self.runtime.remove(id);
                Value::Null
            }
            "subscribers" => self
                .audiences
                .get(id)
                .map_or_else(|| json!([]), |a| json!(a.streams)),
            "resize" => {
                let cols = size(&p["cols"], 20, 400);
                let rows = size(&p["rows"], 5, 200);
                if (p["attached"] != true && p["preparing"] != true)
                    || (p["current"]["cols"] == cols && p["current"]["rows"] == rows)
                {
                    Value::Null
                } else {
                    json!({"cols":cols,"rows":rows})
                }
            }
            "exit" => {
                if !text(&p["error"]).is_empty() {
                    json!({"action":"failed"})
                } else if p["lost"] == true && p["closing"] != true {
                    json!({"action":"resume","interrupt":p["midTurn"]==true})
                } else {
                    let hint = if p["kind"] == "shell" {
                        " — press R to restart"
                    } else if p["session"] == true {
                        " — press R to resume"
                    } else {
                        ""
                    };
                    let msg = format!(
                        "\r\n\x1b[2m[{} exited with code {}{hint}]\x1b[0m\r\n",
                        text(&p["name"]),
                        p["code"]
                    );
                    json!({"action":"exit","message":msg})
                }
            }
            "boot" => {
                let limit = number(&p["limit"]);
                let left = if p["setup"] == true {
                    limit
                } else {
                    number(&p["doneAt"])
                        .saturating_add(limit)
                        .saturating_sub(number(&p["now"]))
                };
                if left > 0 {
                    json!({"wait":left.min(3000)})
                } else {
                    json!({"blocked":p["kind"]=="agent"})
                }
            }
            "bootAsk" => {
                let m = &p["menu"];
                let options = rows(&m["choices"]);
                let question = text(&m["question"]).trim();
                let ask = if !options.is_empty() && m["multiSelect"] != true {
                    let labels: Vec<_> = options.iter().map(|c| &c["label"]).collect();
                    let label = if question.is_empty() {
                        "Droid asks before it starts"
                    } else {
                        question
                    };
                    json!({"kind":"question","questions":[{"question":label,"options":labels,"multiSelect":false}]})
                } else {
                    Value::Null
                };
                if p["previous"] == ask {
                    Value::Null
                } else {
                    let activity = if ask.is_null() {
                        text(&p["blocked"]).to_owned()
                    } else if question.is_empty() {
                        "Droid asks something before it starts".into()
                    } else {
                        format!("Droid asks: {}", super::clip(question, 60))
                    };
                    json!({"ask":ask,"activity":activity})
                }
            }
            "steer" => json!(
                p["rewind"] != true
                    && p["boot"] != true
                    && p["inFlight"] != true
                    && p["queued"] != true
                    && p["asking"] != true
                    && p["status"] != "needs_input"
                    && p["steeredAt"] != p["epoch"]
                    && p["empty"] == true
                    && p["side"] != true
                    && !text(&p["screen"]).is_empty()
                    && p["screen"] != "asking"
                    && !rows(&p["queue"])
                        .iter()
                        .any(|item| text(&item["text"]).starts_with("Droid Office notice:"))
            ),
            _ => return Err(format!("Unknown terminal event {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stream_and_view_are_independent() {
        let mut state = Live::default();
        let mut p = json!({"id":"w","client":"reader","watch":false});
        let first = state.open(&p, true);
        assert_eq!(first["open"], false);
        p = json!({"id":"w","client":"operator","watch":true,"status":"needs_input"});
        let second = state.open(&p, true);
        assert_eq!(second["shared"], true);
        assert_eq!(second["ack"], false);
        state.open(&p, false);
        assert_eq!(
            state.call("subscribers", p.clone()).unwrap(),
            json!(["reader"])
        );
        assert_eq!(state.detach(&p)[0]["open"], false);
    }
}
