use super::{Value, first, json, number, remove, rows, text};
use std::{collections::HashMap, fs, path::PathBuf};

const MAX_ATTEMPTS: u8 = 3;
const PROMPT_GRACE: i64 = 8000;
const RESET_GRACE: i64 = 2500;
const BACKOFF: i64 = 30_000;
const MAX_DELAY: i64 = 12 * 3_600_000;
const CORE_MODEL: &str = "glm-5.3-flash";

pub struct Preferences {
    file: PathBuf,
    state: Value,
}
impl Preferences {
    pub fn new(init: Value) -> Self {
        let file = PathBuf::from(text(&init["dataDir"])).join("limit-auto-continue.json");
        let raw: Value = fs::read(&file)
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        let state = if raw["on"].is_boolean()
            && matches!(text(&raw["droidCoreFallback"]), "allow" | "block")
            && matches!(text(&raw["resumeOn"]), "standard" | "core" | "either")
        {
            json!({"on":raw["on"],"droidCoreFallback":raw["droidCoreFallback"],"resumeOn":raw["resumeOn"],
                "by":raw["by"].as_str().unwrap_or("someone"),"at":number(&raw["at"])})
        } else {
            init["defaults"].clone()
        };
        Self { file, state }
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match action {
            "get" => Ok(self.state.clone()),
            "set" => {
                self.state = p;
                // Keep the in-memory preference if the state directory is unavailable.
                if let Some(dir) = self.file.parent()
                    && let Ok(mut tmp) = tempfile::NamedTempFile::new_in(dir)
                    && serde_json::to_writer_pretty(&mut tmp, &self.state).is_ok()
                {
                    let _ = tmp.persist(&self.file);
                }
                Ok(self.state.clone())
            }
            _ => Err("unknown limit preference action".into()),
        }
    }
}

#[derive(Default)]
pub struct Limits {
    workers: HashMap<String, Tracker>,
    serial: u64,
}
#[derive(Default)]
struct Tracker {
    manager: String,
    intended: Value,
    effort: Value,
    last_model: Value,
    observed: Value,
    auto_model: Value,
    turn: u64,
    fallback_possible: bool,
    attempts: u8,
    grace: Option<i64>,
    blocked: Option<u64>,
    cleared: Option<u64>,
    pause: Value,
    rollback: Option<(Value, Option<u64>)>,
}

fn native(m: &Value) -> bool {
    m["tier"].is_string() && m["custom"] != true
}
fn rest(status: &Value) -> bool {
    status == "idle" || status == "done"
}
fn eligible(p: &Value, settings: &Value) -> (bool, bool) {
    let dropped = p["droppedToCore"] == true;
    let core = p["hitTier"] == "core";
    let restore = p["restoreModel"].is_string();
    let force = p["reason"] == "core_blocked" || settings["droidCoreFallback"] == "block";
    let standard = (restore || !core) && (force || settings["resumeOn"] != "core" || !dropped);
    let started_core = core && !dropped && !restore;
    let core = p["reason"] != "core_blocked"
        && (started_core || settings["droidCoreFallback"] == "allow")
        && (dropped || core)
        && (settings["resumeOn"] != "standard" || !restore);
    (standard, core)
}
fn ready(p: &Value, e: &Value) -> Option<&'static str> {
    let settings = &e["settings"];
    let (standard, core) = eligible(p, settings);
    if standard && e["standard"] == true {
        return Some("standard");
    }
    let switched = p["reason"] == "switched_core"
        && p["hitTier"] == "core"
        && p["parsedResetAt"].is_null()
        && settings["resumeOn"] != "standard"
        && e["active"] != true;
    if core && (e["core"] == true || switched) {
        return Some("core");
    }
    None
}

impl Limits {
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let id = text(&p["id"]);
        let key = text(&p["key"]);
        match action {
            "paused" => {
                return Ok(json!(
                    self.workers
                        .values()
                        .any(|t| !t.pause.is_null() && t.attempts < MAX_ATTEMPTS)
                ));
            }
            "detach" => {
                self.workers.retain(|_, t| t.manager != key);
                return Ok(Value::Null);
            }
            "retain" => {
                self.workers
                    .retain(|id, t| t.manager != key || rows(&p["ids"]).iter().any(|v| v == id));
                return Ok(Value::Null);
            }
            "remove" => {
                self.workers.remove(id);
                return Ok(Value::Null);
            }
            "timer" => return Ok(self.timer(&p)),
            _ => {}
        }
        let create = matches!(action, "turn" | "progress" | "model" | "inspect");
        if create && self.workers.get(id).is_none_or(|t| t.manager != key) {
            self.workers.insert(
                id.into(),
                Tracker {
                    manager: key.into(),
                    ..Tracker::default()
                },
            );
        }
        let Some(t) = self.workers.get_mut(id).filter(|t| t.manager == key) else {
            return Ok(Value::Null);
        };
        if create {
            t.refresh(&p, &Value::Null);
        }
        match action {
            "turn" => {
                t.turn += 1;
                t.fallback_possible = true;
                t.blocked = None;
                if t.grace.take().is_none_or(|until| number(&p["now"]) > until) {
                    t.attempts = 0;
                }
                t.rollback = None;
                Ok(t.clear())
            }
            "progress" => {
                t.attempts = 0;
                t.fallback_possible = true;
                Ok(Value::Null)
            }
            "manual" => {
                t.attempts = 0;
                if rest(&p["status"]) {
                    t.fallback_possible = false;
                }
                if !t.pause.is_null() {
                    t.cleared = Some(t.turn);
                }
                t.rollback = None;
                Ok(t.clear())
            }
            "model" => {
                t.intended = p["chosen"].clone();
                t.effort = p["choiceEffort"].clone();
                t.observed = p["chosen"]["id"].clone();
                t.fallback_possible = false;
                t.auto_model = Value::Null;
                t.rollback = None;
                Ok(t.clear())
            }
            "halt" => {
                if !t.pause.is_null() {
                    t.blocked = None;
                }
                t.rollback = None;
                Ok(t.clear())
            }
            "inspect" => {
                self.serial += 1;
                Ok(t.inspect(&p, self.serial))
            }
            "pause" => Ok(t.pause.clone()),
            "sent" => {
                if let Some((mut pause, previous)) = t.rollback.take()
                    && pause["ticket"] == p["ticket"]
                    && p["error"] == true
                {
                    t.grace = None;
                    t.cleared = previous;
                    pause["retryAfter"] = json!(number(&p["now"]).saturating_add(BACKOFF));
                    pause["resuming"] = json!(false);
                    t.pause = pause;
                    return Ok(t.pause.clone());
                }
                Ok(Value::Null)
            }
            _ if t.pause.is_null() || t.pause["ticket"] != p["ticket"] => Ok(Value::Null),
            "answered" => {
                if p["error"] == true {
                    t.pause = Value::Null;
                    return Ok(Value::Null);
                }
                t.pause["menuPending"] = json!(false);
                Ok(t.pause.clone())
            }
            "evaluate" => Ok(t.evaluate(&p)),
            "valid" => Ok(json!(t.pause["resuming"] == true)),
            "cancel" => {
                t.pause["resuming"] = json!(false);
                Ok(Value::Null)
            }
            "failed" => {
                t.attempts = t.attempts.saturating_add(1);
                t.pause["retryAfter"] = json!(number(&p["now"]).saturating_add(BACKOFF));
                t.pause["resuming"] = json!(false);
                Ok(json!(true))
            }
            "confirm" => {
                if t.pause["resuming"] != true {
                    return Ok(Value::Null);
                }
                if p["switched"] == true {
                    t.auto_model = if p["tier"] == "core" {
                        p["target"].clone()
                    } else {
                        Value::Null
                    };
                }
                if p["enabled"] == false {
                    t.blocked = None;
                    return Ok(t.clear());
                }
                if p["settings"]["on"] != true || ready(&t.pause, &p) != p["tier"].as_str() {
                    t.pause["resuming"] = json!(false);
                    return Ok(Value::Null);
                }
                // Set the guard before the prompt callback. A synchronous turn start
                // must see an automatic continuation and preserve the retry count.
                t.attempts = t.attempts.saturating_add(1);
                t.grace = Some(number(&p["now"]).saturating_add(PROMPT_GRACE));
                t.rollback = Some((t.pause.take(), t.cleared));
                t.cleared = Some(t.turn);
                Ok(json!({"send":if p["status"]=="exited"{"resume"}else{"prompt"}}))
            }
            _ => Err(format!("unknown limit action: {action}")),
        }
    }

    fn timer(&self, p: &Value) -> Value {
        if p["settings"]["on"] != true {
            return Value::Null;
        }
        let now = number(&p["now"]);
        let mut earliest = None;
        for t in self.workers.values().filter(|t| t.available()) {
            let pause = &t.pause;
            let (standard, core) = eligible(pause, &p["settings"]);
            let floor = number(&pause["retryAfter"]);
            let mut found = false;
            for (tier, allowed) in [("standard", standard), ("core", core)] {
                if !allowed {
                    continue;
                }
                let reset = p[tier].as_i64().or_else(|| {
                    if pause["hitTier"] == tier {
                        pause["parsedResetAt"].as_i64()
                    } else {
                        None
                    }
                });
                if let Some(reset) = reset {
                    let at = reset.max(if floor > now { floor } else { 0 });
                    earliest = Some(earliest.unwrap_or(at).min(at));
                    found = true;
                }
            }
            if floor > now && !found {
                earliest = Some(earliest.unwrap_or(floor).min(floor));
            }
        }
        let Some(at) = earliest else {
            return Value::Null;
        };
        let fire = now.max(at).saturating_add(RESET_GRACE);
        json!({"fireAt":fire,"delay":fire.saturating_sub(now).clamp(1000,MAX_DELAY)})
    }
}

impl Tracker {
    fn clear(&mut self) -> Value {
        if self.pause.take().is_null() {
            Value::Null
        } else {
            json!({"clear":true})
        }
    }
    fn refresh(&mut self, p: &Value, screen: &Value) {
        if self.last_model != p["model"]["id"] {
            self.last_model = p["model"]["id"].clone();
            if native(&p["model"]) && self.last_model != self.auto_model {
                self.intended = p["model"].clone();
                self.effort = p["effort"].clone();
                return;
            }
        }
        if self.intended.is_null() {
            let model = first(&[&p["active"], screen, &p["defaultModel"]]);
            if native(model) {
                self.intended = model.clone();
                self.effort = first(&[&p["activeEffort"], &p["effort"]]).clone();
            }
        }
    }
    fn available(&self) -> bool {
        !self.pause.is_null()
            && self.pause["menuPending"] != true
            && self.pause["resuming"] != true
            && self.attempts < MAX_ATTEMPTS
    }
    fn evaluate(&mut self, p: &Value) -> Value {
        if p["enabled"] == false {
            self.blocked = None;
            return self.clear();
        }
        if p["settings"]["on"] != true {
            return json!({"show":true});
        }
        if !self.available()
            || number(&p["now"]) < number(&self.pause["retryAfter"])
            || (!rest(&p["status"]) && p["status"] != "exited")
            || p["asking"] == true
        {
            return Value::Null;
        }
        let Some(tier) = ready(&self.pause, p) else {
            return json!({"show":true});
        };
        self.pause["resuming"] = json!(true);
        let mut effect = json!({"tier":tier});
        let restore = &self.pause["restoreModel"];
        if tier == "standard" && restore.is_string() && p["current"]["id"] != *restore {
            effect["target"] = json!({"id":restore});
            if self.pause["restoreEffort"].is_string() {
                effect["target"]["effort"] = self.pause["restoreEffort"].clone();
            }
        } else if tier == "core" && p["current"]["tier"] != "core" {
            effect["target"] = json!({"id":self.pause["coreModel"]});
        }
        effect
    }

    fn inspect(&mut self, p: &Value, ticket: u64) -> Value {
        if p["enabled"] == false {
            if !self.pause.is_null() {
                self.blocked = None;
            }
            return self.clear();
        }
        let now = number(&p["now"]);
        if self.grace.is_some_and(|until| now <= until) {
            return Value::Null;
        }
        let status = &p["status"];
        let settings = &p["settings"];
        let block = settings["droidCoreFallback"] == "block";
        let hit = &p["hit"];
        let menu = hit["kind"] == "standard_menu";
        let switched = hit["kind"] == "switched_core";
        if status == "working" {
            self.fallback_possible = true;
        }
        self.refresh(p, &p["screen"]);
        let current = first(&[
            &p["screen"],
            &p["active"],
            &p["model"],
            &self.intended,
            &p["defaultModel"],
        ])
        .clone();
        let saved = &p["pause"];
        let mut effect = json!({});
        if self.pause.is_null() && !saved.is_null() {
            if status == "working" {
                effect["clear"] = json!(true);
            } else {
                if native(&p["restore"]) {
                    self.intended = p["restore"].clone();
                    if p["savedEffort"].is_string() {
                        self.effort = p["savedEffort"].clone();
                    }
                }
                let tier = text(&saved["tier"]);
                let fallback = json!(if tier == "core" { CORE_MODEL } else { "auto" });
                let model = first(&[
                    &current["id"],
                    &self.intended["id"],
                    &saved["restoreModel"],
                    &fallback,
                ]);
                let dropped = matches!(text(&saved["reason"]), "core_blocked" | "switched_core")
                    || (tier == "core" && saved["restoreModel"].is_string());
                self.pause = json!({"ticket":ticket,"hitTier":tier,"reason":saved["reason"],"pausedModel":model,"droppedToCore":dropped,
                    "restoreModel":saved["restoreModel"],"restoreEffort":first(&[&p["savedEffort"],&self.effort]),"hitAt":first(&[&p["savedAt"],&p["now"]]),
                    "coreModel":if current["tier"]=="core"{text(model)}else{CORE_MODEL},
                    "parsedResetAt":saved["resetsAt"],"snapshot":p["snapshot"],"menuHandled":saved["reason"]=="switched_core"||menu});
                if saved["reason"] == "core_blocked" {
                    self.blocked = Some(self.turn);
                }
            }
        }

        // At rest, a deliberate /model command is the new intention. During a
        // turn the same change may be an automatic fallback from Standard.
        if !self.fallback_possible
            && rest(status)
            && hit.is_null()
            && self.pause.is_null()
            && (native(&current) || current["custom"] == true)
            && current["id"] != self.auto_model
            && current["id"] != self.intended["id"]
            && current["id"] != self.observed
        {
            self.intended = current.clone();
            self.effort = first(&[&p["activeEffort"], &p["effort"]]).clone();
            self.auto_model = Value::Null;
        }
        let standard = self.intended["tier"] == "standard";
        let core = current["tier"] == "core";
        let dropped = standard && ((core && p["model"]["id"] != current["id"]) || switched || menu);
        if !current.is_null() {
            self.observed = current["id"].clone();
        }
        if rest(status) && !dropped && hit.is_null() {
            self.fallback_possible = false;
        }
        let mut pause = json!({"ticket":ticket,"hitAt":now,"snapshot":p["snapshot"],"coreModel":if core{text(&current["id"])}else{CORE_MODEL}});
        if standard {
            pause["restoreModel"] = self.intended["id"].clone();
            pause["restoreEffort"] = self.effort.clone();
        }
        let delay = hit["resetDelayMs"]
            .as_i64()
            .map(|ms| now.saturating_add(ms));
        let auto = json!("auto");
        let model = first(&[&current["id"], &self.intended["id"], &auto]);
        if block && dropped && self.blocked != Some(self.turn) {
            if status == "starting" || (status == "needs_input" && !menu) {
                return effect;
            }
            self.blocked = Some(self.turn);
            if status == "working" {
                effect["cancel"] = json!(true);
            } else if status == "needs_input" {
                effect["escape"] = json!(true);
            }
            pause["reason"] = json!("core_blocked");
            pause["hitTier"] = json!("standard");
            pause["pausedModel"] = if core {
                current["id"].clone()
            } else {
                self.intended["id"].clone()
            };
            pause["droppedToCore"] = json!(true);
            if hit["tier"].is_null() || hit["tier"] == "standard" {
                pause["parsedResetAt"] = json!(delay);
            }
        } else if menu
            && status == "needs_input"
            && !block
            && settings["on"] == true
            && self.pause["menuHandled"] != true
        {
            pause["menuHandled"] = json!(true);
            pause["pausedModel"] = model.clone();
            if p["choice"].is_number() && p["core"].is_null() {
                pause["reason"] = json!("switched_core");
                pause["hitTier"] = json!("core");
                pause["droppedToCore"] = json!(standard);
                pause["menuPending"] = json!(true);
                effect["answer"] = p["choice"].clone();
            } else {
                effect["escape"] = p["menu"].clone();
                pause["reason"] = json!("limit_hit");
                pause["hitTier"] = json!("standard");
                pause["droppedToCore"] = json!(true);
                pause["parsedResetAt"] = p["standard"].clone();
            }
        } else if !self.pause.is_null() {
            if self.pause["parsedResetAt"].is_null()
                && delay.is_some()
                && (hit["tier"].is_null() || hit["tier"] == self.pause["hitTier"])
            {
                self.pause["parsedResetAt"] = json!(delay);
                effect["pause"] = self.pause.clone();
            }
            return effect;
        } else {
            if hit.is_null()
                || self.cleared == Some(self.turn)
                || !(rest(status) || (status == "needs_input" && menu))
                || current["custom"] == true
                || (switched && block)
            {
                return effect;
            }
            let tier = first(&[&hit["tier"], &current["tier"], &self.intended["tier"]]);
            if tier.is_null() {
                return effect;
            }
            pause["reason"] = json!(if switched {
                "switched_core"
            } else {
                "limit_hit"
            });
            pause["hitTier"] = tier.clone();
            pause["pausedModel"] = if tier == "core" && current.is_null() && self.intended.is_null()
            {
                json!(CORE_MODEL)
            } else {
                model.clone()
            };
            pause["droppedToCore"] = json!(dropped || (standard && tier == "core"));
            pause["parsedResetAt"] = json!(delay);
        }
        // Keep optional fields absent across the JSON boundary.
        for key in ["snapshot", "restoreModel", "restoreEffort", "parsedResetAt"] {
            if pause[key].is_null() {
                remove(&mut pause, key);
            }
        }
        self.pause = pause;
        effect["pause"] = self.pause.clone();
        effect["entered"] = json!(true);
        effect
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn event() -> Value {
        json!({"id":"worker","key":"floor","settings":{"on":true,"resumeOn":"either","droidCoreFallback":"allow"},
            "model":{"id":"opus","tier":"standard"},"hit":{"tier":"standard","kind":"limit_hit","resetDelayMs":1000},
            "now":1000,"status":"done"})
    }
    #[test]
    fn stale_async_completion_cannot_send_after_manual_input() {
        let mut state = Limits::default();
        let mut p = event();
        p["ticket"] = state.call("inspect", p.clone()).unwrap()["pause"]["ticket"].clone();
        p["standard"] = json!(true);
        assert_eq!(
            state.call("evaluate", p.clone()).unwrap()["tier"],
            "standard"
        );
        p["tier"] = json!("standard");
        assert_eq!(state.call("manual", p.clone()).unwrap()["clear"], true);
        assert!(state.call("confirm", p).unwrap().is_null());
    }
    #[test]
    fn switch_failure_applies_backoff_and_exhausts_budget() {
        let mut state = Limits::default();
        let mut p = event();
        p["ticket"] = state.call("inspect", p.clone()).unwrap()["pause"]["ticket"].clone();
        assert_eq!(state.call("timer", p.clone()).unwrap()["fireAt"], 4500);
        p["standard"] = json!(true);
        for i in 0..3 {
            p["now"] = json!(1000 + i * BACKOFF);
            assert_eq!(
                state.call("evaluate", p.clone()).unwrap()["tier"],
                "standard"
            );
            state.call("failed", p.clone()).unwrap();
            assert!(state.call("evaluate", p.clone()).unwrap().is_null());
        }
        assert_eq!(state.call("paused", Value::Null).unwrap(), false);
        assert!(state.call("timer", p).unwrap().is_null());
    }
}
