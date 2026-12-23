use super::*;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
fn extra(s: &Value) -> bool {
    s["overagePreference"] == "extraUsage"
        && s["extraUsageAllowed"] == true
        && num(&s["extraUsageBalanceCents"]) > 0
}
struct Windows {
    max: f64,
    present: bool,
    unavailable: bool,
    exhausted: bool,
    unconfirmed: bool,
    reset: Option<i64>,
}
impl Windows {
    fn new(s: &Value, tier: &str, now: i64) -> Self {
        let windows = &s["limits"][tier];
        let fetched = num(&s["fetchedAt"]);
        let mut state = Self {
            max: 0.,
            present: windows.is_object(),
            unavailable: s["hasActiveSubscription"] == false,
            exhausted: false,
            unconfirmed: false,
            reset: None,
        };
        for key in ["fiveHour", "weekly", "monthly"] {
            let window = &windows[key];
            let used = window["usedPercent"].as_f64().unwrap_or_default();
            state.max = state.max.max(used);
            if used < 100. || state.unavailable || (tier == "standard" && extra(s)) {
                continue;
            }
            let end = OffsetDateTime::parse(text(&window["windowEnd"]), &Rfc3339)
                .ok()
                .map(|t| (t.unix_timestamp_nanos() / 1_000_000) as i64)
                .or_else(|| {
                    window["secondsRemaining"]
                        .as_f64()
                        .map(|seconds| fetched.saturating_add((seconds * 1000.) as i64))
                });
            if end.is_some_and(|t| t > fetched) {
                state.unconfirmed = true
            }
            if end.is_none_or(|t| t > now) {
                state.exhausted = true;
                if let Some(t) = end {
                    state.reset = Some(state.reset.unwrap_or(t).min(t))
                }
            }
        }
        state
    }
}
struct Quota<'a> {
    active: bool,
    limits: &'a Value,
    now: i64,
    standard: Windows,
    core: Windows,
}
impl<'a> Quota<'a> {
    fn new(factory: &'a Value, now: i64) -> Self {
        let s = &factory["limits"];
        let connection = &factory["connection"];
        let active = connection["connected"] == true
            && connection["rejected"] != true
            && text(&s["error"]).is_empty()
            && !s["fetchedAt"].is_null()
            && s["usesTokenRateLimitsBilling"] == true
            && s["limits"]["standard"].is_object();
        Self {
            active,
            limits: s,
            now,
            standard: Windows::new(s, "standard", now),
            core: Windows::new(s, "core", now),
        }
    }
    fn windows(&self, tier: &str) -> &Windows {
        if tier == "core" {
            &self.core
        } else {
            &self.standard
        }
    }
    fn reset(&self, tier: &str) -> Option<i64> {
        self.windows(tier).reset.filter(|_| self.active)
    }
    fn snapshot(&self) -> Value {
        if !self.active {
            return Value::Null;
        }
        let s = self.limits;
        json!({"standardExhausted":self.standard.exhausted||self.standard.unavailable,"coreExhausted":self.core.exhausted||self.core.unavailable,"standardMaxUsed":self.standard.max,"coreMaxUsed":self.core.max,"extraUsageBalanceCents":s["extraUsageBalanceCents"],"overagePreference":s["overagePreference"],"extraUsageAllowed":s["extraUsageAllowed"]})
    }
    fn ready(&self, service: &Recovery, tier: &str, pause: &Value) -> bool {
        let w = self.windows(tier);
        let s = self.limits;
        let parsed = pause["parsedResetAt"]
            .as_i64()
            .filter(|_| pause["hitTier"] == tier);
        let elapsed = parsed.is_some_and(|deadline| self.now >= deadline);
        if !self.active || !w.present {
            return elapsed;
        }
        let fetched = num(&s["fetchedAt"]);
        if fetched < num(&pause["hitAt"]) {
            return false;
        }
        let id = if tier == "core" {
            text(&pause["coreModel"])
        } else {
            pause["restoreModel"]
                .as_str()
                .unwrap_or_else(|| text(&pause["pausedModel"]))
        };
        let Some(actual) = service.tier(id) else {
            return elapsed;
        };
        let model = self.windows(actual);
        if model.unavailable || model.exhausted || w.unconfirmed {
            return false;
        }
        if !model.present {
            return elapsed;
        }
        let snap = &pause["snapshot"];
        if snap.is_null() {
            return true;
        }
        let covered = tier == "standard" && extra(s);
        let increased = num(&s["extraUsageBalanceCents"]) > num(&snap["extraUsageBalanceCents"]);
        let prev = snap[format!("{tier}MaxUsed")].as_f64().unwrap_or_default();
        let confirmed = parsed.is_some_and(|t| fetched >= t);
        let dropped = w.max < prev - 0.5;
        if covered && extra(snap) && !increased && !dropped && !confirmed {
            return false;
        }
        // A rounded sample just below the cap or an old countdown is not
        // evidence of recovery. Require a fresh reset, usage drop or credit.
        snap[format!("{tier}Exhausted")] == true
            || (parsed.is_none() && prev < 95.)
            || dropped
            || confirmed
            || (covered && (!extra(snap) || increased))
    }
}
fn duration(ms: i64) -> String {
    let m = ms.max(1).saturating_add(59999) / 60000;
    let h = m / 60;
    if m < 60 {
        return format!("{m} min");
    }
    if h < 48 {
        return if m % 60 == 0 {
            format!("{h} h")
        } else {
            format!("{h} h {} min", m % 60)
        };
    }
    if h % 24 == 0 {
        format!("{} d", h / 24)
    } else {
        format!("{} d {} h", h / 24, h % 24)
    }
}
fn publish(p: &Value, quota: &Quota) -> Value {
    let pause = &p["pause"];
    let tier = text(&pause["hitTier"]);
    let reset = quota
        .reset(tier)
        .or_else(|| pause["parsedResetAt"].as_i64());
    let label = if tier == "core" {
        "Droid Core"
    } else {
        "Standard"
    };
    let on = p["settings"]["on"] == true;
    let blocked = pause["reason"] == "core_blocked";
    let suffix = |t: i64| format!(" (resets in {})", duration(t.saturating_sub(quota.now)));
    let hint = reset
        .filter(|t| *t > quota.now)
        .map(suffix)
        .unwrap_or_default();
    let name = text(&p["name"]);
    let activity = if blocked {
        if on {
            "Blocked Droid Core fallback · waiting for Standard".to_owned()
        } else {
            "Blocked Droid Core fallback".to_owned()
        }
    } else if on {
        format!("Waiting for {label} limit{hint}")
    } else {
        format!("Hit {label} usage limit{hint}")
    };
    let mut state = json!({"tier":tier,"reason":pause["reason"],"autoContinue":on});
    if let Some(t) = reset {
        state["resetsAt"] = json!(t)
    }
    if pause["restoreModel"].is_string() {
        state["restoreModel"] = pause["restoreModel"].clone()
    }
    let mut result = json!({"state":state,"activity":activity,"meta":{"hitAt":pause["hitAt"]}});
    if pause["restoreEffort"].is_string() {
        result["meta"]["restoreEffort"] = pause["restoreEffort"].clone()
    }
    if blocked {
        let tail = if on {
            "; waiting for Standard limits to restore"
        } else {
            ""
        };
        result["toast"] = json!(format!(
            "⏸️ Blocked {name} from dropping down to Droid Core{tail}"
        ));
    } else if on {
        let hint = reset.map(suffix).unwrap_or_default();
        result["toast"] = json!(format!(
            "⏳ {name} hit {label} usage limit{hint}; waiting to auto-continue"
        ));
    }
    result
}
impl Recovery {
    fn tier(&self, id: &str) -> Option<&'static str> {
        if id.is_empty() || id.starts_with("custom:") {
            None
        } else if self.core.contains(id) {
            Some("core")
        } else {
            Some("standard")
        }
    }
    pub(super) fn limits(&mut self, action: &str, mut p: Value) -> Reply {
        if action == "stop" {
            self.stopped = true;
            self.timer = None
        }
        if self.stopped {
            return Ok(Value::Null);
        }
        if action == "screen" {
            return Ok(screen::parse(&p));
        }
        if action == "timerFired" {
            if self.timer.is_none() || self.timer != p.as_i64() {
                return Ok(json!(false));
            }
            self.timer = None;
            return Ok(json!(true));
        }
        for field in [
            "model",
            "active",
            "screen",
            "defaultModel",
            "restore",
            "current",
            "chosen",
        ] {
            if p[field]["custom"] != true
                && let Some(tier) = self.tier(text(&p[field]["id"]))
            {
                p[field]["tier"] = json!(tier)
            }
        }
        if !matches!(
            action,
            "publish" | "inspect" | "evaluate" | "confirm" | "timer"
        ) {
            return self.mission.call(action, p);
        }
        let factory = p["factory"].take();
        let quota = Quota::new(&factory, num(&p["now"]));
        match action {
            "publish" => return Ok(publish(&p, &quota)),
            "inspect" => {
                p["snapshot"] = quota.snapshot();
                p["choice"] = rows(&p["choices"])
                    .iter()
                    .find(|c| {
                        text(&c["label"])
                            .to_ascii_lowercase()
                            .contains("switch to droid core")
                    })
                    .map(|c| c["number"].clone())
                    .unwrap_or_default();
                if p["hit"]["kind"] == "standard_menu" {
                    p["standard"] = json!(quota.reset("standard"));
                    p["core"] = json!(quota.reset("core"));
                }
            }
            "evaluate" | "confirm" => {
                let pause = self
                    .mission
                    .call("pause", json!({"key":p["key"],"id":p["id"]}))?;
                if pause.is_null() || pause["ticket"] != p["ticket"] {
                    return Ok(Value::Null);
                }
                // The user may have started another turn or received an
                // approval request while the model switch was in flight.
                if action == "confirm"
                    && p["enabled"] != false
                    && (p["asking"] == true
                        || !matches!(text(&p["status"]), "idle" | "done" | "exited"))
                {
                    return self.mission.call("cancel", p);
                }
                p["active"] = json!(quota.active);
                for tier in ["standard", "core"] {
                    p[tier] = json!(quota.ready(self, tier, &pause));
                }
            }
            "timer" => {
                p["standard"] = json!(quota.reset("standard"));
                p["core"] = json!(quota.reset("core"));
                let plan = self.mission.call("timer", p)?;
                let target = plan["fireAt"].as_i64();
                if self
                    .timer
                    .zip(target)
                    .is_some_and(|(a, b)| a.abs_diff(b) < 1000)
                {
                    return Ok(json!({"keep":true}));
                }
                self.timer = target;
                return Ok(plan);
            }
            _ => {}
        }
        self.mission.call(action, p)
    }
}
