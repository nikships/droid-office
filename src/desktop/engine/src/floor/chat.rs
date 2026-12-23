use super::text;
use serde_json::{Value, json};
use std::collections::VecDeque;

struct Member {
    client: String,
    guest: Option<Value>,
    typing: bool,
}

impl Member {
    fn person(&self, owner: &Value) -> Value {
        self.guest
            .clone()
            .unwrap_or_else(|| json!({"id":"owner","name":owner}))
    }
}

struct Batch {
    id: String,
    files: Vec<Value>,
}
impl Batch {
    fn bytes(&self) -> u64 {
        self.files
            .iter()
            .map(|f| f["size"].as_u64().unwrap_or_default())
            .sum()
    }
    fn release(self, drop: &mut Vec<Value>) {
        drop.extend(self.files.into_iter().map(|mut f| f["id"].take()));
    }
}

struct Limits {
    bytes: u64,
    files: usize,
    messages: usize,
    text: usize,
}

#[derive(Default)]
struct Batches(VecDeque<Batch>);
impl Batches {
    fn take(&mut self, id: &str) -> Option<Batch> {
        let index = self.0.iter().position(|b| b.id == id)?;
        self.0.remove(index)
    }
    // Keep a batch together, so an upload is either ready or wholly evicted.
    fn add(&mut self, batch: Batch, limits: &Limits, drop: &mut Vec<Value>) {
        let mut bytes = batch.bytes();
        let mut count = batch.files.len();
        for old in &self.0 {
            bytes += old.bytes();
            count += old.files.len();
        }
        while bytes > limits.bytes || count > limits.files {
            let Some(old) = self.0.pop_front() else { break };
            bytes -= old.bytes();
            count -= old.files.len();
            old.release(drop);
        }
        self.0.push_back(batch);
    }
}

pub(super) struct Chat {
    floor: String,
    members: Vec<Member>,
    messages: VecDeque<Value>,
    drafts: Batches,
    posted: Batches,
    uploading: usize,
    limits: Limits,
}
impl Chat {
    pub(super) fn new(init: &Value) -> Self {
        Self {
            floor: text(&init["floor"]).to_owned(),
            members: Vec::new(),
            messages: VecDeque::new(),
            drafts: Batches::default(),
            posted: Batches::default(),
            uploading: 0,
            limits: Limits {
                bytes: init["bytes"].as_u64().unwrap_or_default(),
                files: init["files"].as_u64().unwrap_or_default() as usize,
                messages: init["messages"].as_u64().unwrap_or_default() as usize,
                text: init["text"].as_u64().unwrap_or_default() as usize,
            },
        }
    }
    fn presence(&self, owner: &Value) -> Value {
        let mut roster = serde_json::Map::new();
        for member in &self.members {
            let mut person = member.person(owner);
            let id = text(&person["id"]).to_owned();
            person["typing"] = json!(
                member.typing || roster.get(&id).is_some_and(|p: &Value| p["typing"] == true)
            );
            roster.insert(id, person);
        }
        json!({"t":"chat.presence","floor":self.floor,"members":roster.values().collect::<Vec<_>>()})
    }
    fn post(&mut self, p: &Value) -> Value {
        let Some(member) = self.members.iter_mut().find(|m| m.client == p["client"]) else {
            return json!({"error":"Join this floor before chatting."});
        };
        let Some(msg) = p["text"]
            .as_str()
            .filter(|s| s.encode_utf16().count() <= self.limits.text)
        else {
            return json!({"error":format!("Use at most {} characters.",self.limits.text)});
        };
        let body = msg.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
        let mut message =
            json!({"id":p["id"],"at":p["at"],"from":member.person(&p["owner"]),"text":body});
        let mut drop = vec![];
        if let Some(id) = p.get("attachment") {
            let Some(mut batch) = self.drafts.take(text(id)) else {
                return json!({"error":"Those attachments are no longer available. Try sending again."});
            };
            batch.id = text(&p["id"]).to_owned();
            message["attachments"] = json!(batch.files);
            self.posted.add(batch, &self.limits, &mut drop);
        } else if body.is_empty() {
            return json!({"error":"Write a message or attach a file."});
        }
        self.messages.push_back(message.clone());
        if self.messages.len() > self.limits.messages
            && let Some(old) = self.messages.pop_front()
            && let Some(batch) = self.posted.take(text(&old["id"]))
        {
            batch.release(&mut drop);
        }
        let clear = std::mem::take(&mut member.typing);
        json!({"drop":drop,"presence":clear.then(||self.presence(&p["owner"])),"event":{"t":"chat.message","floor":self.floor,"message":message}})
    }
    pub(super) fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let client = text(&p["client"]);
        let owner = &p["owner"];
        Ok(match action {
            "join" => {
                let member = Member {
                    client: client.to_owned(),
                    guest: p.get("guest").cloned(),
                    typing: false,
                };
                let you = member.person(owner);
                if let Some(old) = self.members.iter_mut().find(|m| m.client == client) {
                    *old = member
                } else {
                    self.members.push(member)
                }
                json!({"snapshot":{"t":"chat.snapshot","floor":self.floor,"you":you,"messages":self.messages},"presence":self.presence(owner)})
            }
            "leave" => {
                let Some(i) = self.members.iter().position(|m| m.client == client) else {
                    return Ok(Value::Null);
                };
                self.members.remove(i);
                self.presence(owner)
            }
            "presence" => self.presence(owner),
            "typing" => {
                let Some(member) = self.members.iter_mut().find(|m| m.client == client) else {
                    return Ok(Value::Null);
                };
                let on = p["on"] == true;
                if std::mem::replace(&mut member.typing, on) != on {
                    self.presence(owner)
                } else {
                    Value::Null
                }
            }
            "stage" => {
                let files = p["files"]
                    .as_array()
                    .filter(|f| !f.is_empty())
                    .ok_or("Empty attachment batch")?;
                let mut drop = vec![];
                self.drafts.add(
                    Batch {
                        id: text(&files[0]["id"]).to_owned(),
                        files: files.clone(),
                    },
                    &self.limits,
                    &mut drop,
                );
                json!(drop)
            }
            "posted" => json!(
                self.posted
                    .0
                    .iter()
                    .any(|b| b.files.iter().any(|f| f["id"] == p))
            ),
            "post" => self.post(&p),
            "upload" => {
                if self.uploading >= 2 {
                    return Ok(json!(false));
                }
                self.uploading += 1;
                json!(true)
            }
            "uploaded" => {
                self.uploading = self.uploading.saturating_sub(1);
                Value::Null
            }
            _ => return Err(format!("Unknown floor chat action {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn batches_are_private_until_sent_and_evicted_as_a_unit() {
        let mut chat = Chat::new(&json!({"floor":"f","text":3,"files":2,"messages":2,"bytes":12}));
        let stage = |ids: &[&str]| json!({"files":ids.iter().map(|id|json!({"id":id,"size":4})).collect::<Vec<_>>()});
        let post = |id: &str, attachment: &str| json!({"client":"c","id":id,"text":"","attachment":attachment});
        chat.call("join", json!({"client":"c","owner":"N"}))
            .unwrap();
        chat.call("stage", stage(&["a", "b"])).unwrap();
        assert_eq!(chat.call("posted", json!("b")).unwrap(), false);
        assert_eq!(
            chat.call("stage", stage(&["c"])).unwrap(),
            json!(["a", "b"])
        );
        assert!(chat.call("post", post("1", "a")).unwrap()["error"].is_string());
        let posted = chat.call("post", post("2", "c")).unwrap();
        assert_eq!(posted["event"]["message"]["attachments"][0]["id"], "c");
        assert_eq!(chat.call("posted", json!("c")).unwrap(), true);
        assert!(chat.call("post", post("3", "c")).unwrap()["error"].is_string());
        chat.call("stage", stage(&["d", "e"])).unwrap();
        assert_eq!(
            chat.call("post", post("4", "d")).unwrap()["drop"],
            json!(["c"])
        );
        assert_eq!(chat.call("posted", json!("c")).unwrap(), false);
        assert!(
            chat.call("post", json!({"client":"c","text":"😄😄"}))
                .unwrap()["error"]
                .is_string()
        );
    }

    #[test]
    fn one_person_in_two_tabs_keeps_typing_until_both_stop() {
        let mut chat = Chat::new(&json!({"floor":"f"}));
        for id in ["one", "two"] {
            chat.call(
                "join",
                json!({"client":id,"guest":{"id":"alice","name":"Alice"}}),
            )
            .unwrap();
            chat.call("typing", json!({"client":id,"on":true})).unwrap();
        }
        let presence = chat.call("leave", json!({"client":"one"})).unwrap();
        assert_eq!(
            presence["members"],
            json!([{"id":"alice","name":"Alice","typing":true}])
        );
    }
}
