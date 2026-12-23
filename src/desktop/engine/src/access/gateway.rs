//! Serve and Funnel share Tailscale's port table, but never their trust or
//! persistence rules. The adapter serializes a reconciliation, binds the
//! requested loopback socket and reports CLI results between these steps.
use super::*;
use serde::Serialize;
use std::path::PathBuf;
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    #[serde(skip_serializing_if = "Option::is_none")]
    office: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    on: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    backend_port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    https_port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    published: Option<bool>,
}
pub struct Gateway {
    file: PathBuf,
    saved: Saved,
    locked: Option<String>,
    enabled: bool,
    stopped: bool,
    state: Value,
    login: Option<String>,
    retry_ms: u64,
}
fn port(n: &Value) -> Option<u16> {
    u16::try_from(n.as_u64()?).ok().filter(|v| *v > 0)
}
fn endpoint(n: u16) -> String {
    format!("http://127.0.0.1:{n}")
}
impl Gateway {
    pub fn new(dir: &Path, p: &Value) -> Self {
        let guest = p["guest"] == true;
        let file = dir.join(if guest {
            "guest-funnel.json"
        } else {
            "tailnet-https.json"
        });
        let data = read(&file);
        let office = guest.then(|| dir.canonicalize().unwrap_or_else(|_| dir.to_owned()));
        let owns = office
            .as_ref()
            .is_none_or(|o| data["office"].as_str().map(Path::new) == Some(o));
        // A missing or unreadable Serve configuration uses the first-launch default.
        let enabled = !guest && (data.is_null() || data["on"] == true);
        let saved = Saved {
            office,
            on: (!guest).then_some(enabled),
            backend_port: port(&data["backendPort"]).filter(|_| owns),
            https_port: port(&data["httpsPort"])
                .filter(|v| owns && (!guest || [443, 8443, 10000].contains(v))),
            published: guest.then_some(owns && data["published"] == true),
        };
        Self {
            file,
            saved,
            locked: p["locked"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(String::from),
            enabled,
            stopped: false,
            state: json!({"status":"off"}),
            login: None,
            retry_ms: p["retryMs"].as_u64().unwrap_or(30000).min(214748364),
        }
    }
    fn guest(&self) -> bool {
        self.saved.office.is_some()
    }
    fn live(&self) -> bool {
        self.enabled && !self.stopped && self.locked.is_none()
    }
    fn save(&self) -> Result<(), String> {
        if self.file.is_dir() {
            return Err("EISDIR: expected a Tailscale settings file".into());
        }
        if !save(&self.file, json!(self.saved)) {
            return Err("Could not write Tailscale settings.".into());
        }
        Ok(())
    }
    fn off(&mut self) {
        self.login = None;
        self.state = json!({"status":"off"});
    }
    fn fail(&mut self, p: &Value) {
        if self.live() {
            self.login = None;
            self.state = json!({"status":"unavailable","reason":text(p,"message")});
            if p["fixUrl"].is_string() {
                self.state["fixUrl"] = p["fixUrl"].clone();
            }
        }
    }
    fn snapshot(&self) -> Value {
        if let Some(msg) = &self.locked {
            return json!({"status":if self.enabled{"unavailable"}else{"off"},"locked":msg});
        }
        let mut state = self.state.clone();
        if !self.guest() {
            state["on"] = self.enabled.into();
        }
        state
    }
    fn plan(&mut self, p: &Value) -> Reply {
        if !self.live() {
            return Ok(Value::Null);
        }
        let backend = port(&p["backendPort"]).ok_or("Invalid loopback port")?;
        let target = endpoint(backend);
        let previous = self.saved.backend_port.map(endpoint);
        let mut preferred = self.saved.https_port;
        let mut routes = p["routes"]
            .as_array()
            .ok_or("Missing Tailscale routes")?
            .clone();
        if self.guest()
            && preferred == Some(10000)
            && [443, 8443]
                .iter()
                .any(|&n| !routes.iter().any(|r| r["port"] == n))
        {
            let stale = routes.iter().position(|r| {
                r["port"] == 10000
                    && (r["proxy"] == target
                        || previous.as_ref().is_some_and(|prev| r["proxy"] == *prev))
            });
            if let Some(i) = stale {
                if p["moved"] != true {
                    return Ok(json!({"remove":10000}));
                }
                routes.remove(i);
            }
            preferred = None;
        }
        let chosen = tailscale::call(
            "plan",
            &json!({"target":target,"previousTarget":previous,"routes":routes,"preferred":preferred,"funnel":self.guest()}),
        )?;
        let https=port(&chosen["port"]).ok_or(if self.guest(){
            "No free Tailscale Funnel port. Funnel can only use ports 443, 8443 and 10000; free one of them and retry."
        }else{"No free Tailscale HTTPS port. Free one of ports 8443–8449 or 10443 and retry."})?;
        if !self.guest()
            && routes
                .iter()
                .any(|r| r["port"] == https && r["funnel"] == true)
        {
            return Err(
                "Funnel is enabled on this HTTPS port. Turn Funnel off before using the office."
                    .into(),
            );
        }
        self.saved.backend_port = Some(backend);
        self.saved.https_port = Some(https);
        if self.guest() {
            self.saved.published = Some(true);
        }
        // Write ahead of the CLI so an interrupted publication can be undone
        // after restart, and only if the exact proxy is still ours.
        self.save()?;
        Ok(
            json!({"port":https,"target":target,"existing":chosen["existing"],"funnel":self.guest()}),
        )
    }
    fn removal(&mut self, p: &Value) -> Reply {
        let (Some(backend), Some(https)) = (self.saved.backend_port, self.saved.https_port) else {
            return Ok(Value::Null);
        };
        if self.live() || self.locked.is_some() {
            return Ok(Value::Null);
        }
        let Some(routes) = p.as_array() else {
            return Ok(Value::Null);
        };
        let owned = routes
            .iter()
            .any(|r| r["port"] == https && r["proxy"] == endpoint(backend));
        if owned {
            return Ok(json!({"port":https,"funnel":self.guest()}));
        }
        if self.guest() {
            self.saved.published = Some(false);
            self.save()?;
        }
        Ok(Value::Null)
    }
    pub fn call(&mut self, action: &str, p: &Value) -> Reply {
        match action {
            "state" => return Ok(self.snapshot()),
            "owner" => return Ok(json!(self.login)),
            "origin" => return Ok(self.state["origin"].clone()),
            "active" => return Ok(json!(self.live())),
            "leftover" => {
                return Ok(json!(
                    self.saved
                        .https_port
                        .filter(|_| self.saved.published == Some(true))
                ));
            }
            "set" => {
                self.enabled = *p == true;
                if !self.enabled {
                    self.off();
                }
                if !self.guest() {
                    self.saved.on = Some(self.enabled);
                    self.save()?;
                }
            }
            "stop" => {
                self.stopped = true;
                self.off();
            }
            "begin" => {
                if !self.live() {
                    return Ok(Value::Null);
                }
                if self.state["origin"].is_null() {
                    self.state = json!({"status":"starting"});
                }
                return Ok(json!({"port":self.saved.backend_port.unwrap_or(0)}));
            }
            "discovered" => {
                if !self.live() {
                    return Ok(Value::Null);
                }
                if text(p, "dnsName").is_empty() {
                    return Err(format!(
                        "Start Tailscale and enable MagicDNS on this computer. {} will retry automatically.",
                        if self.guest() { "Sharing" } else { "HTTPS" }
                    ));
                }
                return Ok(p["dnsName"].clone());
            }
            "plan" => return self.plan(p),
            "serving" => {
                if self.live() {
                    let https = self.saved.https_port.ok_or("No Tailscale port")?;
                    let suffix = if https == 443 {
                        String::new()
                    } else {
                        format!(":{https}")
                    };
                    self.login = p["login"].as_str().map(String::from);
                    self.state = json!({"status":"serving","origin":format!("https://{}{suffix}",text(p,"dnsName"))});
                }
            }
            "failed" => self.fail(p),
            "retry" => {
                if !self.live() || self.guest() && self.state["status"] == "serving" {
                    return Ok(Value::Null);
                }
                return Ok(json!(
                    self.retry_ms
                        * if self.state["fixUrl"].is_string() {
                            10
                        } else {
                            1
                        }
                ));
            }
            "canRemove" => {
                return Ok(json!(
                    !self.live()
                        && self.locked.is_none()
                        && self.saved.https_port.is_some()
                        && self.saved.backend_port.is_some()
                ));
            }
            "removal" => return self.removal(p),
            "removed" => {
                if self.guest() && *p == true {
                    self.saved.published = Some(false);
                    self.save()?;
                }
            }
            "cleanup" => {
                if self.guest() && !self.enabled && !self.stopped && self.locked.is_none() {
                    if self.saved.published == Some(true)
                        && let Some(port) = self.saved.https_port
                    {
                        self.state["reason"] = json!(format!(
                            "The public address could not be removed yet. Retrying… To remove it now, run: tailscale funnel --https={port} off"
                        ));
                        return Ok(json!(self.retry_ms));
                    }
                    self.off();
                }
            }
            _ => return Err("Unknown Tailscale operation".into()),
        }
        Ok(Value::Null)
    }
}
