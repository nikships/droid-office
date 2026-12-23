//! A polling cycle has one serialized state transition after all three
//! independent requests settle. A transient failure must not manufacture
//! another quota reading or newly assert that an account is signed out.
use super::*;
use providers::{PREFIX, strip};
const STALE: i64 = 300_000;
const START: i64 = 30_000;
#[derive(Default)]
pub(super) struct Poll {
    next_usage: Option<i64>,
    last_usage: Value,
    last_status: Value,
    names: Map<String, Value>,
    served: Vec<String>,
    settings: Vec<String>,
    judged: i64,
    applied: Option<i64>,
    error: bool,
}
fn count(v: &Value) -> f64 {
    v.as_f64()
        .or_else(|| v.as_str()?.parse().ok())
        .filter(|n| n.is_finite())
        .unwrap_or_default()
}
fn usable(p: &Value) -> bool {
    providers::live(p).next().is_some()
}
pub(super) fn settings(home: &str) -> Value {
    let raw = read(&Path::new(home).join(".factory/settings.json"));
    let mut names = Map::new();
    for m in list(&raw["customModels"]) {
        let id = text(m, "id");
        if let Some(short) = id.strip_prefix(PREFIX) {
            let name = m["displayName"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(strip)
                .unwrap_or(short);
            names.insert(id.into(), json!(name));
        }
    }
    Value::Object(names)
}
impl Poll {
    pub(super) fn call(&mut self, action: &str, p: &Value, at: i64) -> Result<Value, String> {
        let phase = text(p, "phase");
        let live = matches!(phase, "running" | "outdated");
        let age = p["checkedAt"].as_i64().map(|t| at.saturating_sub(t));
        Ok(match action {
            "poll.settings" => settings(text(p, "home")),
            "poll.begin" => {
                self.settings.clear();
                if let Some(names) = p["names"].as_object() {
                    for (k, v) in names {
                        self.settings.push(k.clone());
                        self.names.entry(k).or_insert_with(|| v.clone());
                    }
                }
                let due = p["installed"] == true && self.next_usage.is_none_or(|next| at >= next);
                if due {
                    self.next_usage = Some(at.saturating_add(STALE));
                }
                json!(due)
            }
            "poll.end" => self.end(p, phase, at),
            "poll.fresh" => json!(at.saturating_sub(self.judged) <= STALE),
            "poll.recheck" => {
                json!(live && age.is_none_or(|n| n >= p["min"].as_i64().unwrap_or(15_000)))
            }
            "poll.sampling" => json!(live && age.is_none_or(|n| n <= STALE)),
            "poll.delay" => json!(if phase == "starting" || p["connecting"] == true {
                2000
            } else if live {
                60_000
            } else {
                30_000
            }),
            "poll.applied" => {
                self.applied = Some(at);
                Value::Null
            }
            "poll.error" => {
                self.error = p["look"] == true;
                Value::Null
            }
            "poll.name" => {
                let id = text(p, "id");
                self.names
                    .get(id)
                    .cloned()
                    .unwrap_or_else(|| json!(id.strip_prefix(PREFIX).unwrap_or(id)))
            }
            _ => return Err("Unknown poll action".into()),
        })
    }
    fn down(&self, installed: bool) -> Value {
        let mut map = Map::new();
        for id in self
            .settings
            .iter()
            .chain(self.served.iter().filter(|_| installed))
        {
            map.insert(
                id.clone(),
                json!({"state":"proxy-down","installed":installed}),
            );
        }
        Value::Object(map)
    }
    fn end(&mut self, p: &Value, phase: &str, at: i64) -> Value {
        let mut patch = json!({"proxy":{},"state":{}});
        let status = &p["status"];
        let kind = text(p, "kind");
        let old = matches!(kind, "no-api" | "no-file");
        let port = kind == "no-api"
            || p["usage"].is_object()
            || !matches!(text(p, "usageError"), "" | "refused" | "timeout");
        let waiting = p["since"]
            .as_i64()
            .is_some_and(|t| at.saturating_sub(t) < START);
        if p["usage"].is_object() {
            self.last_usage = p["usage"].clone();
        }
        let next = if p["installed"] != true {
            patch["proxy"] = json!({"path":null,"version":null});
            patch["state"] = json!({"providers":[],"models":null,"availability":self.down(false)});
            patch["sample"] = json!("clear");
            "missing"
        } else if status.is_object() {
            let providers = providers::providers(status, &self.last_usage, at);
            let factory = &status["factory"];
            let counts = if factory.is_object() {
                json!({"installed":count(&factory["installed"]),"available":count(&factory["available"]),"stale":factory["stale"]==true})
            } else {
                Value::Null
            };
            let prev = list(&self.last_status["providers"]);
            let first = self.last_status.is_object()
                && list(&status["providers"])
                    .iter()
                    .any(|a| usable(a) && !prev.iter().any(|b| b["key"] == a["key"] && usable(b)));
            let missing = count(&counts["installed"]) == 0. && count(&counts["available"]) > 0.;
            patch["apply"] = json!(
                first || (missing && self.applied.is_none_or(|t| at.saturating_sub(t) > 600_000))
            );
            self.last_status = status.clone();
            patch["state"] = json!({"providers":providers,"models":counts,"checkedAt":at});
            if p["models"].is_object() {
                let mut models = providers::models(&p["models"]);
                patch["state"]["availability"] = models["availability"].take();
                patch["state"]["modelProviders"] = models["providers"].take();
                if let Some(names) = models["names"].as_object_mut() {
                    self.names.append(names);
                }
                self.served = list(&models["served"])
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
            }
            self.success(&mut patch);
            "running"
        } else if kind == "refused" || old && !port && !(phase == "outdated" && p["due"] != true) {
            patch["state"]["availability"] = self.down(true);
            if waiting {
                "starting"
            } else {
                if p["since"].is_number() {
                    patch["proxy"]["error"] =
                        json!("DroidProxy didn't start: open it from Applications to see why");
                    self.error = true;
                    patch["started"] = json!(true);
                }
                patch["sample"] = json!("clear");
                "stopped"
            }
        } else if old {
            if waiting && kind == "no-file" {
                "starting"
            } else {
                self.last_status = Value::Null;
                patch["state"] = json!({"providers":providers::legacy(&self.last_usage),"models":null,"availability":{},"checkedAt":at});
                self.success(&mut patch);
                "outdated"
            }
        } else {
            self.error = true;
            patch["proxy"]["error"] = p["error"].clone();
            if phase == "outdated" {
                "outdated"
            } else {
                "running"
            }
        };
        if patch["state"]["availability"].is_object() {
            self.judged = at;
        }
        patch["proxy"]["phase"] = json!(if p["installing"] == true {
            "installing"
        } else {
            next
        });
        patch
    }
    fn success(&mut self, patch: &mut Value) {
        if self.error {
            patch["proxy"]["error"] = Value::Null;
            self.error = false;
        }
        patch["started"] = json!(true);
        patch["sample"] = json!("read");
    }
}
