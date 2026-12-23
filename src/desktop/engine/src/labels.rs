//! One fair scheduler per office. A pending request occupies a slot until
//! cancellation has drained, even if the worker is replaced in the meantime.
use crate::catalog::{model_id, plain, read, save, text};
use regex::Regex;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::PathBuf,
    sync::LazyLock,
};
use url::Url;
mod preferences;

fn busy(status: &Value) -> bool {
    matches!(text(status), "starting" | "working" | "needs_input")
}
fn identity(w: &Value) -> Value {
    json!([
        w["sessionId"],
        w["cwd"],
        w["epoch"],
        w.get("since").and_then(Value::as_i64).unwrap_or_default()
    ])
}
#[derive(Default)]
struct Record {
    session: Value,
    busy: bool,
    hash: Option<String>,
    stamp: Option<String>,
    digest: Option<String>,
    attempt: Option<i64>,
    retry: i64,
    failures: u32,
    final_until: i64,
}
struct Job {
    id: String,
    input: Value,
    hash: String,
}
struct Active {
    session: Value,
    hash: String,
}
#[derive(Default)]
pub struct Labels {
    records: HashMap<String, Record>,
    queue: VecDeque<Job>,
    running: HashMap<String, Active>,
    updated: Option<i64>,
    error: Option<String>,
    preferences: preferences::Preferences,
}
impl Labels {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            preferences: preferences::Preferences::new(init),
            ..Self::default()
        })
    }
    fn observe(&mut self, p: &Value) -> Value {
        let w = &p["worker"];
        let id = text(&w["id"]);
        let status = busy(&w["status"]);
        let now = now(p);
        let session = identity(w);
        let record = self.records.entry(id.into()).or_default();
        let replaced = record.session != session;
        if replaced {
            self.queue.retain(|j| j.id != id);
            *record = Record {
                session,
                busy: status,
                hash: w["task"]["textHash"]
                    .as_str()
                    .filter(|_| w["task"]["generated"] == true)
                    .map(String::from),
                ..Record::default()
            };
        }
        if record.busy && !status {
            record.final_until = now + 15000;
        }
        record.busy = status;
        let running = self.running.contains_key(id);
        json!({"abort":replaced&&running,"read":!running&&now>=record.retry})
    }
    fn schedule(&mut self, p: &Value) {
        let id = text(&p["id"]);
        let content = text(&p["text"]);
        let Some(record) = self.records.get_mut(id) else {
            return;
        };
        if content.is_empty() || self.running.contains_key(id) {
            return;
        }
        let stamp = p["stamp"].as_str().filter(|s| !s.is_empty());
        if stamp.is_none() || stamp != record.stamp.as_deref() {
            record.digest = Some(format!("{:x}", Sha256::digest(content.as_bytes())));
            record.stamp = stamp.map(String::from);
        }
        let Some(digest) = record.digest.as_ref() else {
            return;
        };
        if Some(digest) == record.hash.as_ref() {
            self.queue.retain(|j| j.id != id);
            return;
        }
        let now = now(p);
        if now > record.final_until
            && record.attempt.is_some_and(|t| {
                now.saturating_sub(t)
                    < p["intervalSeconds"]
                        .as_i64()
                        .unwrap_or(60)
                        .saturating_mul(1000)
            })
        {
            return;
        }
        let mut input = json!({"text":content});
        if p["task"]["generated"] == true && p["task"]["name"].is_string() {
            input["previousSubject"] = p["task"]["name"].clone();
        }
        let job = Job {
            id: id.into(),
            input,
            hash: digest.clone(),
        };
        if let Some(queued) = self.queue.iter_mut().find(|j| j.id == id) {
            *queued = job;
        } else {
            self.queue.push_back(job);
        }
    }
    fn drain(&mut self, p: &Value) -> Value {
        let mut result = vec![];
        while self.running.len() < 2 {
            let Some(job) = self.queue.pop_front() else {
                break;
            };
            let Some(r) = self.records.get_mut(&job.id) else {
                continue;
            };
            let current = crate::catalog::list(&p["workers"])
                .iter()
                .find(|w| w["id"] == job.id);
            if !current.is_some_and(|w| identity(w) == r.session)
                || self.running.contains_key(&job.id)
            {
                continue;
            }
            r.attempt = Some(now(p));
            result.push(json!({"id":job.id,"input":job.input}));
            self.running.insert(
                job.id,
                Active {
                    session: r.session.clone(),
                    hash: job.hash,
                },
            );
        }
        Value::Array(result)
    }
    fn finish(&mut self, p: &Value) -> Value {
        let id = text(&p["id"]);
        let Some(job) = self.running.remove(id) else {
            return Value::Null;
        };
        let Some(r) = self.records.get_mut(id) else {
            return Value::Null;
        };
        if p["cancelled"] == true || job.session != r.session {
            return Value::Null;
        }
        let now = now(p);
        if let Some(error) = p["error"].as_str() {
            self.error = Some(error.into());
            r.failures = (r.failures + 1).min(5);
            r.retry = now + (60_000i64 << (r.failures - 1)).min(600_000);
            return Value::Null;
        }
        if identity(&p["worker"]) != job.session || !p["task"].is_object() {
            return Value::Null;
        }
        let mut task = p["task"].clone();
        task["textHash"] = json!(job.hash);
        task["updatedAt"] = now.into();
        task["generated"] = true.into();
        r.hash = Some(job.hash);
        r.failures = 0;
        r.retry = 0;
        self.error = None;
        self.updated = Some(now);
        task
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            "readError" => {
                self.error = Some(
                    "The local conversation could not be read. Worker labels will retry.".into(),
                );
                Value::Null
            }
            "label" => label(&p),
            "state" => {
                let mut state = json!({"running":self.running.len(),"queued":self.queue.len()});
                if let Some(t) = self.updated {
                    state["updatedAt"] = t.into();
                }
                if let Some(e) = &self.error {
                    state["error"] = json!(e);
                }
                state
            }
            "reset" => {
                self.error = None;
                self.records.clear();
                self.queue.clear();
                Value::Null
            }
            "retain" => {
                let ids: HashSet<_> = crate::catalog::list(&p)
                    .iter()
                    .filter_map(Value::as_str)
                    .collect();
                self.records.retain(|k, _| ids.contains(k.as_str()));
                self.queue.retain(|j| ids.contains(j.id.as_str()));
                json!(
                    self.running
                        .keys()
                        .filter(|id| !ids.contains(id.as_str()))
                        .collect::<Vec<_>>()
                )
            }
            "observe" => self.observe(&p),
            "schedule" => {
                self.schedule(&p);
                Value::Null
            }
            "drain" => self.drain(&p),
            "finish" => self.finish(&p),
            _ => return self.preferences.call(action, p),
        })
    }
}
fn now(p: &Value) -> i64 {
    p["now"].as_i64().unwrap_or_default()
}
fn label(p: &Value) -> Value {
    match (plain(&p["name"], 60), plain(&p["summary"], 140)) {
        (Some(name), Some(summary)) => json!({"name":name,"summary":summary,"generated":true}),
        _ => Value::Null,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_job_does_not_label_a_different_session() {
        let mut scheduler = Labels::default();
        let w = json!({"id":"worker","sessionId":"A"});
        scheduler.observe(&json!({"worker":w}));
        scheduler.schedule(&json!({"id":"worker","text":"task"}));
        assert_eq!(scheduler.drain(&json!({"workers":[w]}))[0]["id"], "worker");
        assert!(scheduler.finish(&json!({"id":"worker","worker":{"id":"worker","sessionId":"B"},"task":{"name":"x"}})).is_null());
        assert!(scheduler.updated.is_none());
        assert!(scheduler.running.is_empty());
    }
}
