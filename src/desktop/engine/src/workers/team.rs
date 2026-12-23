//! Floor-local coordination journal. A message can be read, delivered to a
//! lead, and checked at Stop independently. Keep these cursors separate.
mod events;
mod git;
mod policy;
use super::{Value, json, read_json, rows, text, write_json};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
};

#[derive(Default, Serialize, Deserialize)]
struct FinishCheck {
    #[serde(skip_serializing_if = "Option::is_none")]
    ready: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    checked: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    wait: Option<String>,
}

pub struct Team {
    waits: events::Waits,
    file: PathBuf,
    max: usize,
    seq: i64,
    log: Vec<Value>,
    cursors: HashMap<String, i64>,
    nudged: HashMap<String, i64>,
    pending: HashSet<i64>,
    checks: HashMap<String, FinishCheck>,
}

fn seq(e: &Value) -> i64 {
    e["seq"].as_i64().unwrap_or_default()
}
fn field_matches(filter: &Value, field: &Value) -> bool {
    filter.is_null() || rows(filter).contains(field)
}
fn resting(status: &Value) -> bool {
    status == "done" || status == "idle"
}
fn matches_news(e: &Value, p: &Value) -> bool {
    e["lead"] == p["lead"]
        && seq(e) > p["after"].as_i64().unwrap_or_default()
        && (p["unread"] != true || e["seen"] != true)
        && field_matches(&p["kinds"], &e["kind"])
        && field_matches(&p["workers"], &e["worker"])
}
fn observe(p: &Value) -> Value {
    let previous = &p["previous"];
    let status = &p["status"];
    let changed = previous.is_string() && status != previous;
    let rested = resting(status);
    let mut effect = json!({
        "changed":changed,
        "resting":rested,
        "nextTurn":changed&&status=="working"&&resting(previous),
        "nudge":rested&&p["opening"]==true&&p["stillOpening"]!=true,
    });
    if changed && previous != "offline" {
        if status == "done" && (previous == "working" || previous == "needs_input") {
            effect["kind"] = json!("done");
        } else if status == "needs_input" {
            effect["kind"] = json!("needs_input");
        } else if status == "exited" {
            effect["kind"] = json!("stopped");
        }
    }
    effect
}
fn pull_state(p: &Value) -> Value {
    if p["previous"] == p["state"] {
        return json!("same");
    }
    if p["previous"].is_null() {
        let open = p["state"] == "open";
        let worker_at = p["workerAt"].as_i64().unwrap_or_default();
        if p["initial"] == true
            && (!open || worker_at < p["startedAt"].as_i64().unwrap_or_default())
        {
            return json!("remember");
        }
        if !open && p["createdAt"].as_i64().is_none_or(|at| at < worker_at) {
            return json!("remember");
        }
    }
    json!("announce")
}

impl Team {
    pub fn new(init: Value) -> Self {
        Self {
            waits: events::Waits::default(),
            file: PathBuf::from(text(&init["file"])),
            max: init["max"].as_u64().unwrap_or(400).clamp(1, 400) as usize,
            seq: 0,
            log: vec![],
            cursors: HashMap::new(),
            nudged: HashMap::new(),
            pending: HashSet::new(),
            checks: HashMap::new(),
        }
    }
    pub fn call(&mut self, action: &str, mut p: Value) -> Result<Value, String> {
        let lead = text(&p["lead"]);
        Ok(match action {
            a if a.starts_with("git.") => git::call(action, &p)?,
            "handoffOwner" | "hireRefs" | "watch" | "cannotHire" | "hire" | "merge" | "pr"
            | "dismiss" | "diff" | "send" | "siblings" | "nudge" | "report" => {
                policy::plan(action, &p)
            }
            "cursor" | "kinds" | "wait.open" | "wait.check" | "wait.close" | "menuHash" => {
                self.waits.call(action, &p)?
            }
            "read" => read_json(&self.file),
            "restore" => {
                self.log = rows(&p["events"]).to_vec();
                self.log.drain(..self.log.len().saturating_sub(self.max));
                self.cursors =
                    serde_json::from_value(p["statusCursors"].take()).unwrap_or_default();
                self.nudged = serde_json::from_value(p["nudged"].take()).unwrap_or_default();
                self.checks = serde_json::from_value(p["finishChecks"].take()).unwrap_or_default();
                self.seq = self
                    .log
                    .iter()
                    .map(seq)
                    .chain(self.cursors.values().copied())
                    .fold(seq(&p), i64::max);
                self.pending.clear();
                Value::Null
            }
            "save" => {
                if !p.is_object() {
                    return Err("expected team metadata".into());
                }
                p["events"] = json!(self.log);
                p["seq"] = json!(self.seq);
                p["nudged"] = json!(self.nudged);
                p["statusCursors"] = json!(self.cursors);
                if !self.checks.is_empty() {
                    p["finishChecks"] = json!(self.checks);
                }
                json!(write_json(&self.file, &p).is_ok())
            }
            "log" => json!(self.log),
            "latest" => json!(self.seq),
            "event" => json!(self.log.iter().find(|e| e["seq"] == p)),
            "hasNews" => json!(self.log.iter().any(|e| e["lead"] == p && e["seen"] != true)),
            "news" => Value::Array(
                self.log
                    .iter()
                    .filter(|e| matches_news(e, &p))
                    .cloned()
                    .collect(),
            ),
            "statusNews" => self.status_news(p),
            "reports" => {
                let query = text(&p["ref"]).trim().to_lowercase();
                Value::Array(
                    self.log
                        .iter()
                        .filter(|e| {
                            if e["lead"] != lead
                                || !matches!(text(&e["kind"]), "question" | "report")
                            {
                                return false;
                            }
                            let name = text(&e["name"]);
                            query.is_empty()
                                || e["worker"] == query
                                || name.to_lowercase() == query
                                || name
                                    .strip_suffix(" 🐚")
                                    .is_some_and(|s| s.to_lowercase() == query)
                        })
                        .cloned()
                        .collect(),
                )
            }
            "seen" => {
                let ids: HashSet<_> = rows(&p["ids"]).iter().filter_map(Value::as_i64).collect();
                let mut changed = false;
                for e in &mut self.log {
                    if e["lead"] == lead && ids.contains(&seq(e)) && e["seen"] != true {
                        e["seen"] = json!(true);
                        changed = true;
                    }
                }
                json!(changed)
            }
            "push" => self.push(p)?,
            "gate" => self.gate(&p),
            "held" => {
                json!(self.log.iter().any(|e| e["lead"] == p
                    && e["gate"] == "held"
                    && !self.pending.contains(&seq(e))))
            }
            "release" => {
                let mut released = vec![];
                for event in &mut self.log {
                    if event["lead"] == p && event["gate"] == "held" {
                        self.pending.remove(&seq(event));
                        if let Some(obj) = event.as_object_mut() {
                            obj.remove("gate");
                        }
                        released.push(event.clone());
                    }
                }
                Value::Array(released)
            }
            "unnudged" => {
                let after = *self.nudged.get(text(&p)).unwrap_or(&0);
                Value::Array(
                    self.log
                        .iter()
                        .filter(|e| {
                            e["lead"] == p
                                && e["seen"] != true
                                && e["gate"].is_null()
                                && seq(e) > after
                        })
                        .cloned()
                        .collect(),
                )
            }
            "nudged" => {
                self.nudged.insert(lead.into(), seq(&p));
                Value::Null
            }
            "finish" => self.finish(&p),
            "checked" => {
                for item in rows(&p) {
                    if let Some(check) = self.checks.get_mut(text(&item["id"])) {
                        check.checked = Some(seq(item));
                    }
                }
                Value::Null
            }
            "nextTurn" => {
                let mut changed = self.checks.remove(text(&p)).is_some();
                for event in &mut self.log {
                    if event["worker"] == p
                        && event["kind"] == "question"
                        && event["answered"] != true
                    {
                        event["answered"] = json!(true);
                        changed = true;
                    }
                }
                json!(changed)
            }
            "gone" => {
                let before = self.log.len();
                self.log.retain(|e| {
                    if e["lead"] == p {
                        self.pending.remove(&seq(e));
                        false
                    } else {
                        true
                    }
                });
                self.nudged.remove(text(&p));
                let cursor = self.cursors.remove(text(&p));
                let check = self.checks.remove(text(&p));
                json!(before != self.log.len() || cursor.is_some() || check.is_some())
            }
            "stop" => {
                self.pending.clear();
                Value::Null
            }
            "observe" => observe(&p),
            "pull" => pull_state(&p),
            _ => return Err(format!("unknown team action: {action}")),
        })
    }

    // Local status implicitly reads only returned events. Remote status has a
    // separate high-water mark and explicit remote replay never mutates either.
    fn status_news(&mut self, mut p: Value) -> Value {
        let remote = p["remote"] == true;
        let implicit = p["after"].is_null();
        if remote && implicit {
            return self.remote_news(&p);
        }
        p["unread"] = json!(implicit);
        let mut events = Vec::new();
        let mut changed = false;
        for e in &mut self.log {
            if !matches_news(e, &p) {
                continue;
            }
            events.push(e.clone());
            if !remote && e["seen"] != true {
                e["seen"] = json!(true);
                changed = true
            }
        }
        json!({"events":events,"changed":changed})
    }

    fn remote_news(&mut self, p: &Value) -> Value {
        let lead = text(&p["lead"]);
        let previous = self.cursors.get(lead).copied();
        let after = previous.unwrap_or(self.seq);
        let mut next = None;
        let mut events = vec![];
        for e in self
            .log
            .iter()
            .filter(|e| e["lead"] == lead && e["seen"] != true && seq(e) > after)
        {
            if !field_matches(&p["kinds"], &e["kind"]) {
                // A filtered poll must not lose an event a future unfiltered poll needs.
                next.get_or_insert(seq(e).saturating_sub(1));
            } else {
                events.push(e.clone());
            }
        }
        let next = next.unwrap_or(self.seq);
        self.cursors.insert(lead.into(), next);
        json!({"events":events,"changed":previous!=Some(next)})
    }

    fn push(&mut self, mut p: Value) -> Result<Value, String> {
        let mut event = p["event"].take();
        if !event.is_object() {
            return Err("expected team event".into());
        }
        self.seq = self.seq.checked_add(1).ok_or("team sequence exhausted")?;
        event["seq"] = json!(self.seq);
        event["at"] = p["now"].take();
        if p["gated"] == true {
            event["gate"] = json!("held");
            self.pending.insert(self.seq);
        }
        if event["watched"] != true && event["lead"] == p["owner"] {
            self.outcome(&event);
        }
        self.log.push(event.clone());
        if self.log.len() > self.max {
            let index = self
                .log
                .iter()
                .position(|e| e["seen"] == true)
                .unwrap_or_default();
            let removed = self.log.remove(index);
            self.pending.remove(&seq(&removed));
        }
        Ok(event)
    }

    fn outcome(&mut self, e: &Value) {
        // The finish checkpoint outlives eviction. An unanswered question takes
        // priority over a progress report until the next real turn starts.
        let kind = text(&e["kind"]);
        let worker = text(&e["worker"]);
        let unfinished =
            e["progress"] == true || (!e["result"].is_null() && e["result"]["status"] != "ok");
        let check = self.checks.get(worker);
        let wait = check.and_then(|c| c.wait.as_deref());
        let question = wait == Some("question") || kind == "question";
        if kind == "question" || (kind == "report" && unfinished) {
            let entry = self.checks.entry(worker.into()).or_default();
            entry.wait = Some(if question { "question" } else { "report" }.into());
            entry.ready = None;
        } else if (kind == "report" && !question)
            || (kind == "done" && wait.is_none())
            || (kind == "pr" && check.is_some_and(|c| c.ready.is_some()))
        {
            let entry = self.checks.entry(worker.into()).or_default();
            entry.ready = Some(seq(e));
            entry.wait = None;
        }
    }

    fn gate(&mut self, p: &Value) -> Value {
        let id = seq(p);
        if !self.pending.remove(&id) {
            return Value::Null;
        }
        let Some(event) = self
            .log
            .iter_mut()
            .find(|e| seq(e) == id && e["gate"] == "held")
        else {
            return Value::Null;
        };
        if matches!(text(&p["traffic"]), "record_silently" | "block_and_coach") {
            event["gate"] = json!("silent");
        }
        event.clone()
    }

    fn finish(&self, p: &Value) -> Value {
        let phase = text(&p["phase"]);
        let nudged = *self.nudged.get(text(&p["lead"])).unwrap_or(&0);
        Value::Array(
            rows(&p["workers"])
                .iter()
                .filter_map(|w| {
                    if !resting(&w["status"])
                        || w["asking"] == true
                        || w["prOpening"] == true
                        || w["openPull"] == true
                    {
                        return None;
                    }
                    let check = self.checks.get(text(&w["id"]))?;
                    let ready = check.ready?;
                    let event = self.log.iter().find(|e| seq(e) == ready);
                    if event.is_some_and(|e| !e["gate"].is_null()) {
                        return None;
                    }
                    if phase == "prompt" {
                        if check.checked != Some(ready) && p["wakeLead"] == true {
                            return None;
                        }
                    } else if check.checked == Some(ready) {
                        return None;
                    }
                    if phase == "rest" && ready > nudged && event.is_some_and(|e| e["seen"] != true)
                    {
                        return None;
                    }
                    Some(json!({"id":w["id"],"name":w["name"],"seq":ready}))
                })
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn push(team: &mut Team, kind: &str, gated: bool) -> Value {
        team.call("push",json!({"now":10,"gated":gated,"owner":"lead","event":{"lead":"lead","worker":"hire","kind":kind}})).unwrap()
    }
    #[test]
    fn late_gate_cannot_hide_news_released_by_another_event() {
        let mut team = Team::new(json!({}));
        let report = push(&mut team, "report", true);
        assert_eq!(team.call("held", json!("lead")).unwrap(), false);
        assert_eq!(
            team.call("release", json!("lead")).unwrap()[0]["seq"],
            report["seq"]
        );
        assert!(
            team.call(
                "gate",
                json!({"seq":report["seq"],"traffic":"record_silently"})
            )
            .unwrap()
            .is_null()
        );
        assert_eq!(
            team.call("unnudged", json!("lead")).unwrap()[0]["seq"],
            report["seq"]
        );
    }
    #[test]
    fn read_event_eviction_does_not_lose_a_completion() {
        let mut team = Team::new(json!({"max":1}));
        let report = push(&mut team, "report", false);
        team.call("seen", json!({"lead":"lead","ids":[report["seq"]]}))
            .unwrap();
        push(&mut team, "stopped", false);
        let ready = json!({"lead":"lead","phase":"stop","workers":[{"id":"hire","name":"Helper","status":"done"}]});
        let checks = team.call("finish", ready.clone()).unwrap();
        assert_eq!(checks[0]["seq"], report["seq"]);
        team.call("checked", checks).unwrap();
        assert_eq!(team.call("finish", ready).unwrap(), json!([]));
    }
    #[test]
    fn cursor_stops_before_skipped_kind_and_survives_save() {
        let dir = tempfile::tempdir().unwrap();
        let config = json!({"file":dir.path().join("team.json")});
        let mut team = Team::new(config.clone());
        team.call("statusNews", json!({"remote":true,"lead":"lead"}))
            .unwrap();
        push(&mut team, "question", false);
        push(&mut team, "report", false);
        let reports = team
            .call(
                "statusNews",
                json!({"remote":true,"lead":"lead","kinds":["report"]}),
            )
            .unwrap();
        assert_eq!(reports["events"][0]["seq"], 2);
        team.call("save", json!({})).unwrap();
        let mut restored = Team::new(config);
        restored.call("restore", read_json(&team.file)).unwrap();
        assert_eq!(
            restored
                .call("statusNews", json!({"remote":true,"lead":"lead"}))
                .unwrap()["events"][0]["seq"],
            1
        );
        assert_eq!(restored.checks["hire"].wait.as_deref(), Some("question"));
        assert_eq!(push(&mut restored, "done", false)["seq"], 3);
    }
}
