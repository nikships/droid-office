//! Tailscale lifecycle. The host serializes external CLI effects with the
//! other listeners. Only an active listener can advertise credentials.
use super::{Dispatch, Reply, Value, json, rows, text};
use crate::access::Access;

#[derive(Default)]
enum Status {
    #[default]
    Off,
    Starting,
    Serving {
        host: String,
        port: u64,
        owner: Value,
        funnel: bool,
    },
    Unavailable {
        reason: String,
        fix_url: Value,
    },
}

pub struct Remote {
    file: Value,
    saved: Value,
    first: u64,
    retry: u64,
    tried_at: u64,
    closed: bool,
    status: Status,
}
impl Remote {
    pub fn new(init: Value) -> Result<Self, String> {
        let file = init["file"].clone();
        if !file.is_string() {
            return Err("Missing remote MCP config file".into());
        }
        let saved = Dispatch::default().call("mcp.load", file.clone())?;
        Ok(Self {
            file,
            saved,
            first: init["backendPort"].as_u64().unwrap_or(4611),
            retry: init["retryMs"].as_u64().unwrap_or(30000),
            tried_at: 0,
            closed: false,
            status: Status::Off,
        })
    }
    fn save(&self) -> Reply {
        Dispatch::default().call("mcp.save", json!({"file":self.file,"state":self.saved}))
    }
    fn enabled(&self) -> bool {
        !self.closed && self.saved["on"] == true
    }
    fn origin(&self) -> Value {
        match &self.status {
            Status::Serving { host, port, .. } if self.enabled() => {
                if *port == 443 {
                    json!(format!("https://{host}"))
                } else {
                    json!(format!("https://{host}:{port}"))
                }
            }
            _ => Value::Null,
        }
    }
    fn state(&self) -> Value {
        let mut state = json!({"on":self.saved["on"],"status":"off"});
        match &self.status {
            Status::Off => {}
            Status::Starting => state["status"] = json!("starting"),
            Status::Serving { funnel, .. } => {
                if let Some(origin) = self.origin().as_str() {
                    state["status"] = json!("serving");
                    state["url"] = json!(format!("{origin}/office/mcp"));
                    if *funnel {
                        state["reason"] = json!(
                            "Funnel is on for this port. The office refuses every request that comes through it."
                        )
                    }
                }
            }
            Status::Unavailable { reason, fix_url } => {
                state["status"] = json!("unavailable");
                if !reason.is_empty() {
                    state["reason"] = json!(reason)
                }
                if !text(fix_url).is_empty() {
                    state["fixUrl"] = fix_url.clone()
                }
            }
        }
        state
    }
    fn plan(&self, p: &Value) -> Reply {
        if !self.enabled() {
            return Ok(Value::Null);
        }
        if text(&p["hostname"]).is_empty() {
            return Ok(
                json!({"error":"Tailscale isn’t running on this computer, or MagicDNS is off. This turns on by itself once it is."}),
            );
        }
        if !p["routes"].is_array() {
            return Ok(
                json!({"error":"Tailscale didn’t say what it serves. Update Tailscale, then turn this off and on."}),
            );
        }
        let backend = p["backend"].as_u64().ok_or("Missing listener port")?;
        let target = format!("http://127.0.0.1:{backend}");
        let previous = self.saved["backendPort"]
            .as_u64()
            .filter(|&n| n != backend)
            .map(|n| format!("http://127.0.0.1:{n}"));
        let plan=Access::Policy.call("plan",json!({"routes":p["routes"],"target":target,"previousTarget":previous,"preferred":self.saved["httpsPort"]}))?;
        if plan.is_null() {
            return Ok(
                json!({"error":"Something else already serves every HTTPS port the office tries on your tailnet."}),
            );
        }
        let funnel = rows(&p["routes"])
            .iter()
            .any(|r| r["port"] == plan["port"] && r["funnel"] == true);
        Ok(json!({"target":target,"port":plan["port"],"existing":plan["existing"],"funnel":funnel}))
    }

    fn ready(&mut self, p: &Value) -> Reply {
        let host = text(&p["hostname"]);
        let port = p["port"].as_u64().ok_or("Missing HTTPS port")?;
        if host.is_empty() || !(1..=65535).contains(&port) {
            return Err("Invalid Tailscale address".into());
        }
        // A disable may have been queued during the CLI call. Record the
        // mapping we actually established for the ownership check on cleanup,
        // without advertising credentials after revocation.
        if p["backend"].is_u64() {
            self.saved["backendPort"] = p["backend"].clone();
            self.saved["httpsPort"] = json!(port);
            self.save()?;
        }
        if !self.enabled() {
            return Ok(Value::Null);
        }
        self.status = Status::Serving {
            host: host.into(),
            port,
            owner: p["owner"].clone(),
            funnel: p["funnel"] == true,
        };
        Ok(self.state()["url"].clone())
    }

    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        match action {
            "origin" => Ok(self.origin()),
            "state" => Ok(self.state()),
            "enabled" => Ok(json!(self.enabled())),
            "transport" => Ok(match &self.status {
                Status::Serving {
                    host, port, owner, ..
                } if self.enabled() => {
                    json!({"hostname":host,"httpsPort":port,"owner":owner})
                }
                _ => json!({}),
            }),
            "toggle" => {
                if !p.is_boolean() {
                    return Err("Missing remote MCP setting".into());
                }
                self.saved["on"] = p;
                self.save()
            }
            "stop" => {
                self.closed = true;
                self.status = Status::Off;
                Ok(Value::Null)
            }
            "refresh" => {
                let waiting = matches!(&self.status,Status::Unavailable{fix_url,..} if !text(fix_url).is_empty());
                if !waiting {
                    return Ok(json!("start"));
                }
                let elapsed = p.as_u64().unwrap_or_default().saturating_sub(self.tried_at);
                Ok(json!(if self.enabled() && elapsed >= self.retry {
                    "background"
                } else {
                    "skip"
                }))
            }
            "begin" => {
                if !self.enabled() {
                    return Ok(Value::Null);
                }
                self.tried_at = p.as_u64().unwrap_or_default();
                if !matches!(self.status, Status::Serving { .. }) {
                    self.status = Status::Starting
                }
                let first = self.saved["backendPort"].as_u64().unwrap_or(self.first);
                Ok(if first == 0 {
                    json!([0])
                } else {
                    json!([first, 0])
                })
            }
            "plan" => self.plan(&p),
            "ready" => self.ready(&p),
            "disable" => {
                let live = if let Status::Serving { port, .. } = self.status {
                    Some(port)
                } else {
                    None
                };
                self.status = Status::Off;
                Ok(json!(live))
            }
            "remove" => {
                let args = json!({"saved":self.saved,"backend":p["backend"],"livePort":p["livePort"],"routes":p["routes"]});
                Dispatch::default().call("mcp.removeRoutes", args)
            }
            "unavailable" => {
                if !self.enabled() {
                    return Ok(Value::Null);
                }
                self.status = Status::Unavailable {
                    reason: text(&p["reason"]).into(),
                    fix_url: p["fixUrl"].clone(),
                };
                let factor = if text(&p["fixUrl"]).is_empty() { 1 } else { 10 };
                Ok(json!(self.retry.saturating_mul(factor)))
            }
            _ => Err(format!("Unknown remote MCP action {action}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn turning_off_revokes_live_transport_before_shutdown() {
        let temp = tempfile::tempdir().unwrap();
        let mut server = Remote::new(json!({"file":temp.path().join("remote-mcp.json")})).unwrap();
        server
            .call(
                "ready",
                json!({"hostname":"host.test","port":443,"backend":4010}),
            )
            .unwrap();
        assert_eq!(server.origin(), "https://host.test");
        server.call("toggle", json!(false)).unwrap();
        assert!(server.origin().is_null());
        assert_eq!(server.call("transport", Value::Null).unwrap(), json!({}));
        assert!(
            server
                .call("ready", json!({"hostname":"stale.test","port":443}))
                .unwrap()
                .is_null()
        );
        assert_eq!(server.call("disable", Value::Null).unwrap(), 443);
    }
}
