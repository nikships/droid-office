//! One authoritative cloud worker store per floor. Commands return only
//! changed worker projections and the data needed for the next I/O step.
//! Session events and REST polls share a revision so a late read can never
//! replace a new turn, a pending question, or a newer stream notification.
use super::*;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
};
mod ask;
mod hire;
mod poll;
mod store;
mod stream;
#[cfg(test)]
mod tests;
const FAST: i64 = 4000;
const SKEW: i64 = 2000;
const SETTLE: i64 = 90000;
fn trim(s: &str, max: usize) -> String {
    let mut left = max;
    s.chars()
        .take_while(|c| {
            if let Some(n) = left.checked_sub(c.len_utf16()) {
                left = n;
                true
            } else {
                false
            }
        })
        .collect()
}
fn clip(s: &str, n: usize) -> String {
    let line = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.encode_utf16().count() > n {
        format!("{}…", trim(&line, n - 1))
    } else {
        line
    }
}
fn remove(v: &mut Value, k: &str) {
    if let Some(obj) = v.as_object_mut() {
        obj.shift_remove(k);
    }
}
fn effort(s: &str) -> bool {
    matches!(s, "low" | "medium" | "high" | "xhigh" | "max")
}
fn random_hex<const N: usize>() -> Result<String, String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
struct Undo {
    token: u64,
    turn: Value,
    status: String,
    intro: bool,
    catch_up: bool,
}
#[derive(Default)]
struct Worker {
    info: Value,
    turn: Value,
    seen: Value,
    polled: i64,
    screen: Value,
    subscribers: HashSet<String>,
    revision: u64,
    accepted: Option<i64>,
    due: bool,
    paint: bool,
    ask: Option<ask::Entry>,
    question: u64,
    wait: bool,
    send: Option<Undo>,
}
impl Worker {
    fn status(&mut self, status: &str, now: i64) {
        if self.info["status"] == status {
            return;
        }
        let i = &mut self.info;
        if status == "working" {
            if !i["workingSince"].is_number() {
                i["workingSince"] = json!(now);
            }
        } else if let Some(start) = i["workingSince"].as_i64() {
            let work = i["workedMs"]
                .as_i64()
                .unwrap_or_default()
                .saturating_add(now.saturating_sub(start).max(0));
            if work > 0 {
                i["workedMs"] = json!(work);
            }
            remove(i, "workingSince");
        }
        i["status"] = json!(status);
        if !matches!(status, "working" | "needs_input") {
            remove(i, "action");
        }
        if matches!(status, "done" | "needs_input") {
            i["acked"] = json!(status == "done" && i["open"] == true);
            i["waitingSince"] = json!(now);
        } else {
            i["acked"] = json!(true);
        }
    }
    fn detach(&mut self, client: &str) -> bool {
        if !self.subscribers.remove(client) || !self.subscribers.is_empty() {
            return false;
        }
        self.info["open"] = json!(false);
        true
    }
    fn busy(&self, now: i64) -> bool {
        matches!(text(&self.info, "status"), "working" | "starting")
            || self.turn["replyBy"].as_i64().is_some_and(|t| t > now)
    }
    fn command(&mut self, a: &str, p: &Value, now: i64, wall: i64) -> Reply {
        Ok(match a {
            "status" => {
                self.status(text(p, "status"), wall);
                Value::Null
            }
            "update" => {
                self.info = p["info"].clone();
                if self.turn != p["turn"] {
                    self.revision += 1;
                }
                self.turn = p["turn"].clone();
                self.seen = p["seen"].clone();
                Value::Null
            }
            "polled" => {
                self.polled = now;
                if p["seen"].is_object() {
                    self.seen = p["seen"].clone();
                }
                self.turn = p["turn"].clone();
                Value::Null
            }
            "attach" => {
                if p["watch"] == true {
                    self.subscribers.insert(text(p, "client").to_owned());
                    self.info["open"] = json!(true);
                    self.info["acked"] = json!(true);
                }
                json!(true)
            }
            "detach" => json!(self.detach(text(p, "client"))),
            "startSend" => {
                let message = text(p, "message");
                if message.is_empty() {
                    return Ok(json!({"error":"Type something to send"}));
                }
                if !text(&self.info["cloud"], "error").is_empty() {
                    return Ok(
                        json!({"error":format!("{} can't take prompts right now: {}",text(&self.info,"name"),text(&self.info["cloud"],"error"))}),
                    );
                }
                self.revision += 1;
                let token = self.revision;
                let intro = self.info["cloud"]["intro"] == true;
                let catch_up = self.info["cloud"]["catchUp"] == true;
                self.send = Some(Undo {
                    token,
                    turn: self.turn.clone(),
                    status: text(&self.info, "status").into(),
                    intro,
                    catch_up,
                });
                remove(&mut self.info["cloud"], "intro");
                remove(&mut self.info["cloud"], "catchUp");
                self.turn = json!({"sentAt":now,"countAtSend":self.seen["count"].as_u64().unwrap_or_default()});
                self.info["activity"] = json!(clip(message, 80));
                self.info["lastInputAt"] = json!(now);
                if !self.info["task"].is_object() {
                    self.info["task"] = p["task"].clone();
                }
                if text(&self.info, "prompt").is_empty() {
                    self.info["prompt"] = json!(message);
                }
                self.status("working", wall);
                json!({"token":token,"intro":intro,"catchUp":catch_up})
            }
            "endSend" => {
                if self.send.as_ref().is_some_and(|u| p["token"] == u.token)
                    && let Some(u) = self.send.take()
                {
                    if let Some(error) = p["error"].as_str() {
                        self.revision += 1;
                        self.turn = u.turn;
                        if u.intro {
                            self.info["cloud"]["intro"] = json!(true);
                        }
                        if u.catch_up {
                            self.info["cloud"]["catchUp"] = json!(true);
                        }
                        self.info["activity"] = json!(clip(&format!("Couldn't send: {error}"), 80));
                        self.status(
                            if u.status == "starting" {
                                "idle"
                            } else {
                                &u.status
                            },
                            wall,
                        );
                    } else {
                        self.due = true;
                    }
                }
                Value::Null
            }
            op if op.starts_with("ask.") => return self.ask_command(op, p, wall),
            op if op.starts_with("stream.") => return self.stream_command(op, p, now, wall),
            op if op.starts_with("poll.") => return self.poll_command(op, p, now, wall),
            _ => return Err("Unknown cloud worker operation".into()),
        })
    }
}
#[derive(Default)]
pub(in crate::factory) struct Cloud {
    workers: Vec<Worker>,
    desks: HashMap<String, bool>,
    held: HashSet<String>,
    stopped: bool,
    path: Option<PathBuf>,
    saved: Vec<u8>,
    cols: u64,
    rows: u64,
}
impl Cloud {
    pub(in crate::factory) fn new(p: &Value) -> Self {
        let mut cloud = Self {
            desks: list(&p["desks"])
                .iter()
                .map(|v| (text(v, "id").into(), v["beanbag"] == true))
                .collect(),
            path: p["cloudFile"].as_str().map(PathBuf::from),
            cols: p["cols"].as_u64().unwrap_or(136),
            rows: p["rows"].as_u64().unwrap_or(39),
            ..Default::default()
        };
        cloud.restore();
        cloud
    }
    fn taken(&self, desk: &str) -> bool {
        self.held.contains(desk) || self.workers.iter().any(|w| w.info["deskId"] == desk)
    }
    pub(in crate::factory) fn call(&mut self, a: &str, p: &Value) -> Reply {
        let now = p["now"].as_i64().unwrap_or_default();
        let wall = p["wall"].as_i64().unwrap_or(now);
        let desk = text(p, "desk");
        let id = text(p, "id");
        match a {
            op if op.starts_with("policy.") => return hire::policy(op, p),
            op if op.starts_with("question.") => return ask::policy(op, p),
            "list" => {
                return Ok(json!(
                    self.workers.iter().map(|w| &w.info).collect::<Vec<_>>()
                ));
            }
            "hiring" => return Ok(json!(!self.held.is_empty())),
            "taken" => return Ok(json!(self.taken(desk))),
            "busy" => return Ok(json!(self.workers.iter().any(|w| w.busy(now)))),
            "screens" => {
                return Ok(Value::Array(
                    self.workers
                        .iter()
                        .filter(|w| w.screen.is_object())
                        .map(|w| json!({"workerId":w.info["id"],"frame":w.screen}))
                        .collect(),
                ));
            }
            "reserve" => {
                let Some(beanbag) = self.desks.get(desk) else {
                    return Ok(json!("Unknown desk"));
                };
                if self.taken(desk) || p["occupied"] == true {
                    return Ok(json!(if *beanbag {
                        "That bean bag is taken"
                    } else {
                        "That desk is taken"
                    }));
                }
                if p["hold"] == true {
                    self.held.insert(desk.into());
                }
                return Ok(Value::Null);
            }
            "release" => {
                self.held.remove(desk);
                return Ok(Value::Null);
            }
            "stop" => {
                self.stopped = true;
                self.workers.clear();
                self.held.clear();
                return Ok(Value::Null);
            }
            "add" => return self.add(p, wall),
            "detachAll" => {
                let mut updates = vec![];
                for w in &mut self.workers {
                    if w.detach(text(p, "client")) {
                        updates.push(w.info.clone());
                    }
                }
                return Ok(Value::Array(updates));
            }
            "paint" => {
                let mut ids = vec![];
                for w in &mut self.workers {
                    if std::mem::take(&mut w.paint) {
                        ids.push(w.info["id"].clone());
                    }
                }
                return Ok(Value::Array(ids));
            }
            _ => {}
        }
        let Some(idx) = self.workers.iter().position(|w| w.info["id"] == id) else {
            return Ok(Value::Null);
        };
        if a == "remove" {
            let removed = self.workers.remove(idx).info;
            self.persist();
            return Ok(removed);
        }
        let w = &mut self.workers[idx];
        match a {
            "turn" => return Ok(w.turn.clone()),
            "seen" => return Ok(w.seen.clone()),
            "polledAt" => return Ok(json!(w.polled)),
            "waiting" => return Ok(json!(w.wait || w.ask.is_some())),
            "recheck" => {
                w.due = true;
                return Ok(Value::Null);
            }
            "screen" => {
                if w.screen == p["frame"] {
                    return Ok(json!(false));
                }
                w.screen = p["frame"].clone();
                return Ok(json!(true));
            }
            _ => {}
        }
        // Deltas only schedule a paint and advance the revision. Avoid copying
        // long prompts and turn metadata on each token.
        if a == "stream.event"
            && matches!(
                text(p, "type"),
                "assistant_text_delta" | "thinking_text_delta"
            )
        {
            w.revision += 1;
            w.paint = true;
            return Ok(json!({"result":{"changed":true}}));
        }
        let before = w.info.clone();
        let old = w.turn.clone();
        let result = w.command(a, p, now, wall)?;
        let changed = before != w.info;
        let dirty = changed || old != w.turn;
        let mut reply = json!({"result":result});
        if changed {
            reply["update"] = w.info.clone();
        }
        if dirty {
            self.persist();
        }
        Ok(reply)
    }
}
