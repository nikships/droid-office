//! Ordered poll scheduling. A manual refresh may override a backoff. An
//! on-demand quota recheck coalesces with the same pending operation but
//! neither bypasses the rate limit nor wakes unrelated features.
use super::*;
use std::collections::HashSet;
#[derive(Default)]
struct Run {
    key: String,
    normal: i64,
    fast: i64,
    watchers: HashSet<String>,
    generation: Option<(u64, u64)>,
    forced: bool,
    first: i64,
    last: Option<i64>,
    backoff: i64,
    failures: u32,
}
impl Run {
    fn interval(&self, p: &Value) -> i64 {
        if !self.watchers.is_empty() || p["busy"] == true {
            self.fast
        } else {
            self.normal
        }
    }
    fn finish(&mut self, at: i64, p: &Value) {
        self.last = Some(at);
        if p["failed"] != true {
            self.failures = 0;
            self.backoff = 0;
            return;
        }
        self.failures = self.failures.saturating_add(1);
        let factor = 1i64 << (self.failures - 1).min(30);
        let interval = self.interval(p);
        let delay = if p["status"] == 429 {
            let retry = (p["retry"].as_f64().unwrap_or_default() * 1000.).ceil() as i64;
            retry.max(60_000 * factor).min(900_000)
        } else {
            interval.saturating_mul(factor).min(interval.max(900_000))
        };
        self.backoff = at.saturating_add(delay);
    }
}
#[derive(Default)]
pub(super) struct Registry {
    runs: Vec<Run>,
    generation: u64,
    replaced: u64,
    active: bool,
    connected: bool,
    last_sent: Option<String>,
    sent_at: i64,
    stale: bool,
}
impl Registry {
    pub(super) fn call(&mut self, a: &str, p: &Value) -> Reply {
        let now = p["now"].as_i64().unwrap_or_default();
        let key = text(p, "key");
        let client = text(p, "client");
        match a {
            "register" => {
                if self.runs.iter().any(|r| r.key == key) {
                    return Err(format!("Factory feature {key} is registered twice"));
                }
                self.runs.push(Run {
                    key: key.into(),
                    normal: p["interval"].as_i64().unwrap_or_default(),
                    fast: p["fast"].as_i64().unwrap_or_default(),
                    ..Default::default()
                });
                return Ok(Value::Null);
            }
            "connect" => {
                let active = p["active"] == true;
                let connected = p["connected"] == true;
                let replaced = p["replaced"] == true;
                let fresh = active && (!self.active || replaced);
                let reset = replaced || self.connected && !connected;
                if replaced {
                    self.replaced += 1;
                }
                if fresh || !active {
                    self.generation += 1;
                    for (i, r) in self.runs.iter_mut().enumerate() {
                        r.last = None;
                        r.first = now.saturating_add(i as i64 * 1500);
                        r.backoff = 0;
                        r.failures = 0;
                        r.forced = false;
                    }
                }
                self.active = active;
                self.connected = connected;
                return Ok(json!({"fresh":fresh,"reset":reset}));
            }
            "force" => {
                for r in &mut self.runs {
                    if key.is_empty() || r.key == key {
                        r.forced = true;
                    }
                }
                return Ok(Value::Null);
            }
            "drop" => {
                for r in &mut self.runs {
                    r.watchers.remove(client);
                }
                return Ok(Value::Null);
            }
            "heartbeat" => {
                return Ok(json!(
                    self.stale && now.saturating_sub(self.sent_at) >= 60_000
                ));
            }
            "publish" => {
                let same = text(p, "same");
                if self.last_sent.as_deref() == Some(same)
                    && now.saturating_sub(self.sent_at) < 60_000
                {
                    self.stale = true;
                    return Ok(json!(false));
                }
                self.last_sent = Some(same.into());
                self.sent_at = now;
                self.stale = false;
                return Ok(json!(true));
            }
            _ => {}
        }
        let Some(r) = self.runs.iter_mut().find(|r| r.key == key) else {
            return Ok(if a == "interval" {
                json!(0)
            } else {
                json!(false)
            });
        };
        Ok(match a {
            "watch" => {
                if p["on"] == true {
                    r.watchers.insert(client.into());
                } else {
                    r.watchers.remove(client);
                }
                Value::Null
            }
            "watched" => json!(!r.watchers.is_empty()),
            "interval" => json!(r.interval(p)),
            "recheck" => json!(now >= r.backoff),
            "forced" => json!(r.forced),
            "due" => json!(
                r.generation.is_none()
                    && (r.forced
                        || now
                            >= r.last
                                .map(|t| t.saturating_add(r.interval(p)).max(r.backoff))
                                .unwrap_or(r.first))
            ),
            "start" => {
                r.generation = Some((self.generation, self.replaced));
                r.forced = false;
                Value::Null
            }
            "finish" => {
                let Some((generation, replaced)) = r.generation.take() else {
                    return Ok(json!("stale"));
                };
                if generation != self.generation {
                    if p["connected"] != true || replaced != self.replaced {
                        json!("reset")
                    } else {
                        json!("stale")
                    }
                } else {
                    r.finish(now, p);
                    json!("current")
                }
            }
            _ => return Err("Unknown Factory registry operation".into()),
        })
    }
}
