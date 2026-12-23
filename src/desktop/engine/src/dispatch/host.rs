//! Correlate replies on the inherited host descriptor. Stale replies, failed
//! sends and timeouts can never reissue an install command.
use super::{http, text};
use serde_json::{Value, json};
use std::collections::HashSet;
const ABSENT: &str =
    "The office must be started by the packaged Mac app to update its host remotely.";
const CLOSED: &str = "The host updater disconnected.";

#[derive(Default)]
pub(super) struct Host {
    pending: HashSet<String>,
    closed: bool,
}
fn valid(s: &Value) -> bool {
    ["supported", "busy", "canInstall"]
        .iter()
        .all(|k| s[*k].is_boolean())
        && ["currentVersion", "phase", "title"]
            .iter()
            .all(|k| s[*k].is_string())
        && ["detail", "version"]
            .iter()
            .all(|k| s.get(*k).is_none_or(Value::is_string))
        && s.get("progress")
            .is_none_or(|n| n.as_f64().is_some_and(|n| (0.0..=1.0).contains(&n)))
        && (s["canInstall"] != true
            || s["supported"] == true && s["busy"] == false && !text(&s["version"]).is_empty())
}
impl Host {
    pub(super) fn call(&mut self, action: &str, p: &Value) -> Result<Value, String> {
        let id = text(&p["id"]);
        Ok(match action {
            "request" => {
                if self.closed {
                    return Ok(json!({"error":CLOSED}));
                }
                let status = p["command"]["action"] == "status";
                if p["connected"] != true {
                    return Ok(if status {
                        json!({"state":{"supported":false,"currentVersion":"","phase":"unavailable","title":"Host updates unavailable","detail":ABSENT,"busy":false,"canInstall":false}})
                    } else {
                        json!({"error":ABSENT})
                    });
                }
                if self.pending.len() >= 32 {
                    return Ok(json!({"error":"Too many host update requests. Try again."}));
                }
                let command = if status {
                    json!({"action":"status"})
                } else {
                    http::update(&p["command"])
                };
                if command.is_null() {
                    return Ok(json!({"error":"Invalid host update command."}));
                }
                let mut bytes = [0; 16];
                getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
                let key = format!("{:032x}", u128::from_be_bytes(bytes));
                self.pending.insert(key.clone());
                json!({"request":{"t":"host.update","id":key,"command":command}})
            }
            "message" if p["t"] == "host.update.result" && self.pending.remove(id) => {
                if valid(&p["state"]) {
                    json!({"id":id,"state":p["state"]})
                } else {
                    json!({"id":id,"error":p["error"].as_str().filter(|s|!s.is_empty()).unwrap_or("The host updater sent no status.")})
                }
            }
            "fail" if self.pending.remove(id) => {
                json!({"id":id,"error":p["error"].as_str().unwrap_or("The host updater did not answer. Try again.")})
            }
            "message" | "fail" => Value::Null,
            "disconnect" | "close" => {
                self.closed |= action == "close";
                self.pending.clear();
                json!({"error":CLOSED})
            }
            _ => return Err("Unknown updater operation".into()),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_install_is_correlated_once_and_never_retried() {
        let mut host = Host::default();
        let p = json!({"connected":true,"command":{"action":"install","version":"1.2.3","url":"ignored"}});
        let accepted = host.call("request", &p).unwrap();
        let request = &accepted["request"];
        assert!(request["command"].get("url").is_none());
        for _ in 1..32 {
            host.call("request", &p).unwrap();
        }
        assert!(host.call("request", &p).unwrap()["error"].is_string());
        let late = json!({"t":"host.update.result","id":request["id"]});
        assert!(host.call("fail", &late).unwrap()["error"].is_string());
        assert!(host.call("message", &late).unwrap().is_null());
        assert!(host.call("request", &p).unwrap()["request"].is_object());
    }
}
