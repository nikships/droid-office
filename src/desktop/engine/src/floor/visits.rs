//! Worker visits. Opening an ask and holding the sender busy have separate
//! lifetimes. Delivery runs outside the engine, with a receipt tied to the
//! specific note, so terminal callbacks can safely report status or departure.
use super::text;
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
mod requests;

const ASK_REPLY: i64 = 30 * 60_000;
const SEND_WAIT: i64 = 12_000;
const URGENT_WAIT: i64 = 5_000;
const KEEP: i64 = 10 * 60_000;
const GAP: i64 = 2_000;
const SETTLE: i64 = 15_000;
const TYPING: i64 = 5_000;
const URGENT_LINE: &str = "Delivery: urgent. The sender requested cancellation of your running turn. Handle promptly without overriding the owner's task.";

#[derive(Clone)]
struct Run {
    id: String,
    kind: String,
    visitor: String,
    visitor_name: String,
    host: String,
    host_name: String,
    since: i64,
    sending: bool,
    delivered: bool,
    deadline: Option<i64>,
}

struct Ended {
    run: Run,
    at: i64,
    error: Option<String>,
}
struct Note {
    id: String,
    from: String,
    name: String,
    desk: String,
    kind: String,
    urgent: bool,
    text: String,
    title: String,
    interrupted: Option<i64>,
    question: Option<Run>,
}
struct Inbox {
    host: String,
    notes: VecDeque<Note>,
}
struct Last {
    at: i64,
    saw_work: bool,
}
#[derive(Default)]
pub(super) struct Visits {
    open: HashMap<String, Run>,
    ended: HashMap<String, Ended>,
    inbox: Vec<Inbox>,
    last: HashMap<String, Last>,
}

fn wait_words(ms: f64) -> String {
    let seconds = (ms / 1000.).round().max(0.);
    if seconds < 90. {
        format!("{seconds} seconds")
    } else {
        format!("about {} minutes", (seconds / 60.).round())
    }
}
fn ok(body: Value) -> Value {
    json!({"status":200,"body":body})
}
fn no(status: u16, error: impl AsRef<str>) -> Value {
    json!({"status":status,"body":{"error":error.as_ref()}})
}

impl Visits {
    fn queue(&mut self, target: &str, note: Note) {
        if let Some(q) = self.inbox.iter_mut().find(|q| q.host == target) {
            if note.urgent
                && let Some(i) = q.notes.iter().position(|n| !n.urgent)
            {
                q.notes.insert(i, note)
            } else {
                q.notes.push_back(note)
            }
        } else {
            self.inbox.push(Inbox {
                host: target.into(),
                notes: VecDeque::from([note]),
            })
        }
    }
    fn close(&mut self, id: &str, error: String, now: i64) {
        if let Some(run) = self.open.remove(id) {
            self.inbox.retain_mut(|q| {
                if q.host == run.host {
                    q.notes.retain(|n| n.id != id)
                }
                !q.notes.is_empty()
            });
            if run.kind == "ask" {
                self.ended.insert(
                    run.id.clone(),
                    Ended {
                        run,
                        at: now,
                        error: Some(error),
                    },
                );
            }
        }
    }
    fn gone(&mut self, id: &str, now: i64) {
        let cancel: Vec<_> = self
            .open
            .values()
            .filter(|r| r.visitor == id || r.host == id)
            .map(|r| {
                let name = if r.visitor == id {
                    &r.visitor_name
                } else {
                    &r.host_name
                };
                (r.id.clone(), format!("{name} left the floor"))
            })
            .collect();
        for (key, reason) in cancel {
            self.close(&key, reason, now)
        }
        self.inbox.retain_mut(|q| {
            q.notes.retain(|n| n.from != id);
            q.host != id && !q.notes.is_empty()
        });
        self.last.remove(id);
    }
    fn tick(&mut self, on: bool, now: i64) -> Value {
        let expired: Vec<_> = self
            .open
            .values()
            .filter(|r| !on || r.deadline.is_some_and(|t| now >= t))
            .map(|r| r.id.clone())
            .collect();
        let reason = if on {
            "This ask expired: questions stay open for 30 minutes after delivery. Use visit_message to ask again or send a tell."
        } else {
            "Visits were turned off in this office"
        };
        for id in expired {
            self.close(&id, reason.into(), now);
        }
        if !on {
            self.inbox.clear()
        }
        self.ended.retain(|_, e| now - e.at <= KEEP);
        json!(self.inbox.iter().map(|q| &q.host).collect::<Vec<_>>())
    }
    fn prepare(&mut self, p: &Value, now: i64) -> Value {
        let host = text(&p["id"]);
        let Some(note) = self
            .inbox
            .iter_mut()
            .find(|q| q.host == host)
            .and_then(|q| q.notes.front_mut())
        else {
            return Value::Null;
        };
        let mode = if p["remote"] == true {
            "prompt"
        } else {
            let last = self.last.get(host);
            if last.is_some_and(|l| {
                now - l.at < GAP || (!note.urgent && !l.saw_work && now - l.at < SETTLE)
            }) {
                return Value::Null;
            }
            if let Some(at) = p["lastInputAt"].as_i64()
                && now - at < TYPING
                && last.is_none_or(|l| at > l.at + 1000)
            {
                return Value::Null;
            }
            if p["screen"] == "asking" {
                return Value::Null;
            }
            match text(&p["status"]) {
                "starting" | "needs_input" => return Value::Null,
                "working" if note.urgent => {
                    let Some(at) = note.interrupted else {
                        note.interrupted = Some(now);
                        return json!({"mode":"cancel"});
                    };
                    if p["screen"] != "idle" && now - at < URGENT_WAIT {
                        return Value::Null;
                    }
                    "prompt"
                }
                "exited" | "offline" => "resume",
                _ if !note.urgent => "tell",
                _ => "prompt",
            }
        };
        json!({"mode":mode,"kind":note.kind,"title":note.title,
            "vars":{"visit":note.id,"from":note.name,"desk":note.desk,"text":note.text,
            "urgent":if note.urgent{URGENT_LINE}else{""},
            "title":if note.title.is_empty(){String::new()}else{format!("Task: {}",note.title)},
            "wait":if note.kind=="ask"{wait_words(ASK_REPLY as f64)}else{String::new()}}})
    }
    fn receipt(&mut self, p: &Value, now: i64) -> Value {
        let host = text(&p["id"]);
        let Some(index) = self.inbox.iter().position(|q| {
            q.host == host
                && q.notes
                    .front()
                    .is_some_and(|n| p["visit"] == n.id && p["kind"] == n.kind)
        }) else {
            return Value::Null;
        };
        let note = self.inbox[index]
            .notes
            .pop_front()
            .expect("matched front note");
        if self.inbox[index].notes.is_empty() {
            self.inbox.remove(index);
        }
        if let Some(err) = p["error"].as_str().filter(|e| !e.is_empty()) {
            if let Some(run) = note.question {
                let warning = format!(
                    "Couldn't get {}'s answer to {}: {err}. The question is open again.",
                    note.name, run.visitor_name
                );
                let reason = format!(
                    "Couldn't deliver your answer to {}: {err}. Retry visit_reply when its session is available",
                    run.visitor_name
                );
                self.ended.remove(&note.id);
                self.open.insert(note.id.clone(), run);
                return json!({"visit":note.id,"error":reason,"warning":{"text":warning,"from":note.from,"to":host}});
            }
            let reason = format!("Couldn't get it to {}: {err}", text(&p["name"]));
            self.close(&note.id, reason.clone(), now);
            return json!({"visit":note.id,"error":reason});
        }
        self.last.insert(
            host.into(),
            Last {
                at: now,
                saw_work: false,
            },
        );
        if note.question.is_none()
            && let Some(mut run) = self.open.remove(&note.id)
            && run.kind == "ask"
        {
            run.sending = false;
            run.delivered = true;
            run.deadline = Some(now + ASK_REPLY);
            self.open.insert(note.id.clone(), run);
        }
        json!({"visit":note.id})
    }
    pub(super) fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let now = p["now"].as_i64().unwrap_or_default();
        Ok(match action {
            "timing" => {
                json!({"ASK_REPLY_MS":ASK_REPLY,"SEND_WAIT_MS":SEND_WAIT,"URGENT_WAIT_MS":URGENT_WAIT})
            }
            "wait" => json!(wait_words(p.as_f64().unwrap_or_default())),
            "cannot" => self.cannot(&p),
            "request" => self.request(&p, now)?,
            "look" => {
                if p["text"].is_string() {
                    ok(json!({"host":p["name"],"text":p["text"]}))
                } else {
                    no(
                        409,
                        format!(
                            "{} has no terminal yet: it's {}",
                            text(&p["name"]),
                            text(&p["status"])
                        ),
                    )
                }
            }
            "gone" => {
                self.gone(text(&p["id"]), now);
                Value::Null
            }
            "working" => {
                if let Some(last) = self.last.get_mut(text(&p)) {
                    last.saw_work = true
                }
                Value::Null
            }
            "tick" => self.tick(p["on"] == true, now),
            "settle" => {
                self.open.retain(|_, r| {
                    if now - r.since >= SEND_WAIT {
                        r.sending = false
                    }
                    r.sending || r.kind == "ask"
                });
                Value::Null
            }
            "active" => {
                json!(!self.inbox.is_empty() || !self.open.is_empty() || !self.ended.is_empty())
            }
            "prepare" => self.prepare(&p, now),
            "receipt" => self.receipt(&p, now),
            "result" => {
                let mut body = p["body"].clone();
                let result = &p["receipt"];
                if result["visit"] == body["visit"] {
                    if let Some(err) = result["error"].as_str() {
                        return Ok(no(409, err));
                    }
                    body["delivered"] = json!(true)
                } else {
                    body["queued"] = json!(true)
                }
                ok(body)
            }
            _ => return Err(format!("Unknown visits action {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn late_receipts_cannot_consume_the_next_note() {
        let mut visits = Visits::default();
        let ask = |id: &str| {
            json!({"caller":{"id":id,"kind":"agent","name":id},"on":true,"now":50,
            "raw":{"action":"visit","kind":"ask","worker":"host","text":"Is it done?"},
            "workers":[{"id":"host","kind":"agent","name":"Host"}]})
        };
        let first = visits.call("request", ask("a")).unwrap();
        let next = visits.call("request", ask("b")).unwrap();
        visits.call("gone", json!({"id":"a","now":51})).unwrap();
        assert!(
            visits
                .call(
                    "receipt",
                    json!({"id":"host","now":52,"visit":first["body"]["visit"],"kind":"ask"})
                )
                .unwrap()
                .is_null()
        );
        let pending = visits
            .call("prepare", json!({"id":"host","status":"idle","now":53}))
            .unwrap();
        assert_eq!(pending["vars"]["visit"], next["body"]["visit"]);
    }
}
