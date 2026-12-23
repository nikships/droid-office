use super::{Value, json, read_json, rows, select, text, write_json};
use std::path::PathBuf;

const REST_GRACE_MS: i64 = 15_000;
pub struct Orchestrator {
    file: PathBuf,
    settings: Value,
    previous: Option<Value>,
    status: String,
    restart: bool,
    serial: u64,
    hint: String,
    pending: String,
}

fn resting(status: &str) -> bool {
    matches!(status, "idle" | "done")
}

impl Orchestrator {
    pub fn new(init: Value) -> Self {
        let file = PathBuf::from(text(&init["file"]));
        let raw = read_json(&file);
        let mut settings = json!({"on":raw["on"]!=false});
        if !text(&raw["model"]).is_empty() {
            settings["model"] = raw["model"].clone();
        }
        if rows(&init["efforts"]).contains(&raw["effort"]) {
            settings["effort"] = raw["effort"].clone();
        }
        Self {
            file,
            settings,
            previous: None,
            status: String::new(),
            restart: false,
            serial: 0,
            hint: String::new(),
            pending: String::new(),
        }
    }

    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let status = text(&p["status"]);
        Ok(match action {
            "settings" => self.settings.clone(),
            "on" => self.settings["on"].clone(),
            "choice" => {
                let mut choice = select(&self.settings, &["model", "effort"]);
                if choice["model"].is_null() {
                    for key in ["model", "effort"] {
                        if choice[key].is_null() && !p[key].is_null() {
                            choice[key] = p[key].clone();
                        }
                    }
                }
                choice
            }
            // Stage settings so callbacks during choose() see the new choice. Only persist after success.
            "stage" => {
                let saved = select(&p, &["on", "model", "effort"]);
                self.previous = Some(std::mem::replace(&mut self.settings, saved));
                json!(self.changed())
            }
            "rollback" => {
                if let Some(before) = self.previous.take() {
                    self.settings = before;
                }
                Value::Null
            }
            "commit" => {
                let chosen = self.changed();
                let before = self.previous.take().ok_or("no staged settings")?;
                // A write failure leaves the current session's choice in effect.
                let _ = write_json(&self.file, &self.settings);
                if self.settings["on"] == false {
                    self.restart = false;
                    json!("halt")
                } else if before["on"] == false && p["exists"] == true && p["running"] != true {
                    json!("resume")
                } else if chosen && p["running"] == true {
                    self.restart = true;
                    json!("restart")
                } else {
                    Value::Null
                }
            }
            "plan" => {
                let hint = text(&p["hint"]);
                let give = !hint.is_empty()
                    && hint
                        != if self.pending.is_empty() {
                            &self.hint
                        } else {
                            &self.pending
                        };
                let inline = give
                    && (p["legacy"] == true
                        || (p["queue"] == true && p["running"] == true && status == "working"));
                let mut plan = json!({"send":if status.is_empty(){"spawn"}else if p["running"]==true{"prompt"}else{"resume"},"inline":inline});
                if give {
                    plan["hint"] = json!(hint);
                }
                plan
            }
            "accepted" => {
                if let Some(hint) = p["hint"].as_str() {
                    if p["inline"] == true {
                        self.hint = hint.into();
                        self.pending.clear();
                    } else {
                        self.pending = hint.into();
                    }
                }
                Value::Null
            }
            "beforePrompt" => {
                let hint = std::mem::take(&mut self.pending);
                if !hint.is_empty() {
                    self.hint = hint.clone();
                }
                json!(hint)
            }
            "reset" => {
                self.restart = false;
                self.hint.clear();
                self.pending.clear();
                Value::Null
            }
            "advance" => {
                self.serial += 1;
                Value::Null
            }
            "turn" => {
                let mut result = json!({"working":matches!(status,"working"|"starting"),"waiting":status=="needs_input"||p["asking"]==true});
                if !p["session"].is_null() {
                    let session = p["session"]
                        .as_str()
                        .map(String::from)
                        .unwrap_or_else(|| p["session"].to_string());
                    result["id"] = json!(format!("{}:{}", session, self.serial));
                }
                result
            }
            "removed" => {
                self.status.clear();
                Value::Null
            }
            "updated" => {
                let active = matches!(self.status.as_str(), "working" | "needs_input");
                if status == "working" && !active {
                    self.serial += 1;
                }
                if matches!(status, "offline" | "exited") {
                    self.restart = false;
                }
                let rested = resting(status) && !resting(&self.status);
                self.status = status.into();
                let mut effect = json!({"rested":rested});
                // A launch can briefly rest before its first submission. Expire only at a real turn boundary.
                if rested && active {
                    effect["expire"] = json!(
                        p["now"]
                            .as_i64()
                            .unwrap_or_default()
                            .saturating_sub(REST_GRACE_MS)
                    );
                }
                effect
            }
            "restart" => json!(resting(text(&p)) && std::mem::take(&mut self.restart)),
            _ => return Err(format!("unknown orchestrator action: {action}")),
        })
    }
    fn changed(&self) -> bool {
        self.previous.as_ref().is_some_and(|before| {
            ["model", "effort"]
                .iter()
                .any(|k| before[*k] != self.settings[*k])
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hint_committed_only_after_success_and_consumed_once() {
        let mut o = Orchestrator::new(json!({}));
        let p = json!({"hint":"project A","status":"working","running":true});
        let plan = o.call("plan", p.clone()).unwrap();
        assert_eq!(o.call("beforePrompt", Value::Null).unwrap(), "");
        assert_eq!(o.call("plan", p.clone()).unwrap(), plan);
        o.call("accepted", plan).unwrap();
        assert!(o.call("plan", p).unwrap()["hint"].is_null());
        assert_eq!(o.call("beforePrompt", Value::Null).unwrap(), "project A");
        assert_eq!(o.call("beforePrompt", Value::Null).unwrap(), "");
    }
    #[test]
    fn choosing_during_turn_is_transactional_and_restarts_once() {
        let dir = tempfile::tempdir().unwrap();
        let init = json!({"file":dir.path().join("settings.json")});
        let mut o = Orchestrator::new(init.clone());
        let settings = json!({"on":true,"model":"new"});
        o.call("stage", settings.clone()).unwrap();
        o.call("rollback", Value::Null).unwrap();
        assert_eq!(o.settings, json!({"on":true}));
        o.call("stage", settings.clone()).unwrap();
        assert_eq!(
            o.call("commit", json!({"running":true})).unwrap(),
            "restart"
        );
        assert_eq!(Orchestrator::new(init).settings, settings);
        for (s, restart) in [("working", false), ("done", true), ("idle", false)] {
            assert_eq!(o.call("restart", json!(s)).unwrap(), restart);
        }
    }
}
