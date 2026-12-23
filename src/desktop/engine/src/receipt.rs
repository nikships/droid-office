//! A command can finish asynchronously after the connection has processed
//! more messages. Each one owns an acknowledgement and, independently,
//! the outcome of the guest audit or telemetry observation.
use serde_json::{Value, json};
const UNCONFIRMED: &str =
    "This action was not confirmed. Check the office before trying again; it was not replayed.";
pub struct Receipt {
    id: String,
    acknowledged: bool,
    deferred: bool,
    held: bool,
    observed: bool,
}
fn nonempty(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| !s.is_empty())
}
impl Receipt {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            id: init.as_str().unwrap_or_default().into(),
            acknowledged: false,
            deferred: false,
            held: false,
            observed: false,
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let mut effects = json!({});
        let fallback = action == "unanswered";
        let audit = action == "audit";
        match action {
            "defer" => {
                self.deferred = true;
                return Ok(Value::Null);
            }
            "hold" => {
                self.held = true;
                return Ok(Value::Null);
            }
            "audit" if !self.held => return Ok(effects),
            "unanswered" if self.deferred || self.acknowledged => return Ok(effects),
            "done" | "audit" | "unanswered" => {}
            _ => return Err("Unknown command completion".into()),
        }
        let warning = nonempty(&p["warning"]);
        let refused = nonempty(&p["refused"]);
        let error = if fallback {
            if p["owner"] == true {
                if refused.is_none() {
                    effects["unconfirmed"] = json!(true);
                }
                refused
            } else {
                Some(UNCONFIRMED)
            }
        } else {
            nonempty(&p["error"])
        };
        if !self.observed && (!self.held || audit) {
            self.observed = true;
            let failure = if fallback && self.id.is_empty() {
                warning
            } else {
                error
            };
            effects["observe"] = json!(true);
            if let Some(err) = failure {
                effects["failure"] = json!(err);
            }
            // Commands that only produce secondary events can be successful
            // without an action.result reply. Keep the warning authoritative.
            effects["record"] = json!(if fallback {
                warning.is_none()
            } else {
                error.is_none()
            });
        }
        if !audit && !self.id.is_empty() && !self.acknowledged {
            self.acknowledged = true;
            let mut result = json!({"t":"action.result","requestId":self.id,"ok":error.is_none()});
            if let Some(err) = error {
                result["error"] = json!(err);
            }
            for field in ["workerId", "note"] {
                if let Some(value) = nonempty(&p[field]) {
                    result[field] = json!(value);
                }
            }
            effects["response"] = result;
        }
        Ok(effects)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn auditing_and_acknowledging_are_independent_and_once_only() {
        for audit_first in [false, true] {
            let mut r = Receipt::new(json!("request")).unwrap();
            r.call("hold", Value::Null).unwrap();
            let mut audit = || r.call("audit", json!({"error":"aborted"})).unwrap();
            let observed = if audit_first { Some(audit()) } else { None };
            let reply = r.call("unanswered", json!({})).unwrap();
            assert_eq!(reply["response"]["ok"], false);
            assert!(reply["observe"].is_null());
            let observation =
                observed.unwrap_or_else(|| r.call("audit", json!({"error":"aborted"})).unwrap());
            assert_eq!(
                observation,
                json!({"observe":true,"record":false,"failure":"aborted"})
            );
            assert_eq!(r.call("audit", Value::Null).unwrap(), json!({}));
            assert_eq!(r.call("done", Value::Null).unwrap(), json!({}));
        }
    }
    #[test]
    fn asynchronous_writes_suppress_the_default_reply() {
        let mut r = Receipt::new(json!("id")).unwrap();
        r.call("defer", Value::Null).unwrap();
        assert_eq!(
            r.call("unanswered", json!({"owner":true})).unwrap(),
            json!({})
        );
        let result = r
            .call("done", json!({"workerId":"w","note":"queued"}))
            .unwrap();
        assert_eq!(
            result["response"],
            json!({"t":"action.result","requestId":"id","ok":true,"workerId":"w","note":"queued"})
        );
        assert_eq!(result["record"], true);
    }
    #[test]
    fn warnings_prevent_guest_attribution_and_silent_owner_commands_stay_unconfirmed() {
        let mut r = Receipt::new(json!("")).unwrap();
        assert_eq!(
            r.call("unanswered", json!({"warning":"denied"})).unwrap(),
            json!({"record":false,"observe":true,"failure":"denied"})
        );
        let mut r = Receipt::new(json!("id")).unwrap();
        assert_eq!(
            r.call("unanswered", json!({"owner":true})).unwrap()["unconfirmed"],
            true
        );
    }
}
