//! Browser availability and failure backoff. Keep browser and timer handles
//! outside of this state machine and do not run probes after shutdown.
use super::text;
use serde_json::{Value, json};
const DOWNLOAD_RETRY: i64 = 600_000;
const PROBE: i64 = 60_000;
pub(super) struct Browser {
    custom: bool,
    download: bool,
    closed: bool,
    probing: bool,
    installing: Value,
    failure: Value,
    last_probe: i64,
    download_failed: i64,
    last_status: Value,
}
impl Browser {
    pub(super) fn new(init: &Value) -> Self {
        Self {
            custom: init["custom"] == true,
            download: init["download"] != false,
            closed: false,
            probing: false,
            installing: Value::Null,
            failure: Value::Null,
            last_probe: 0,
            download_failed: 0,
            last_status: Value::Null,
        }
    }
    fn reason(&self) -> String {
        ["summary", "fix"]
            .iter()
            .map(|k| text(&self.failure[*k]))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }
    fn cooldown(&self, now: i64) -> bool {
        self.failure["kind"] == "download-failed" && now - self.download_failed < DOWNLOAD_RETRY
    }
    fn status(&mut self, p: &Value, now: i64) -> Value {
        let installed = p["installed"] == true;
        let mut probe = false;
        let status = if !self.installing.is_null() {
            json!({"available":false,"reason":"Chromium is downloading for the Whiteboard (about 100 MB, the first time only). Cards render as soon as it is done.","installing":self.installing})
        } else if !self.failure.is_null()
            && (self.custom || self.failure["kind"] != "not-installed" || !installed)
        {
            if !self.custom
                && !self.probing
                && !self.closed
                && now - self.last_probe >= PROBE
                && !self.cooldown(now)
            {
                self.probing = true;
                self.last_probe = now;
                probe = true;
            }
            json!({"available":false,"reason":self.reason()})
        } else if self.custom || installed {
            json!({"available":true})
        } else {
            let command = text(&p["command"]);
            let reason = if self.download {
                format!(
                    "Chromium isn't downloaded yet. The office downloads it (about 100 MB, no admin rights needed) the first time it renders a card; to do it now, run: {command}"
                )
            } else {
                format!(
                    "Chromium isn't downloaded, so cards can't be rendered. Download it (about 100 MB, no admin rights needed) with: {command}"
                )
            };
            json!({"available":false,"reason":reason})
        };
        json!({"probe":probe,"status":status})
    }
    pub(super) fn call(&mut self, op: &str, p: Value) -> Result<Value, String> {
        let now = p["now"].as_i64().unwrap_or_default();
        match op {
            "status" => return Ok(self.status(&p, now)),
            "emit" => {
                if p == self.last_status {
                    return Ok(json!(false));
                }
                self.last_status = p;
                return Ok(json!(true));
            }
            "prepare" => {
                if self.closed {
                    return Ok(json!({"error":"The office is closing"}));
                }
                if p["installed"] != true {
                    if !self.download {
                        return Ok(json!({"missing":true}));
                    }
                    if self.cooldown(now) {
                        return Ok(json!({"error":self.reason()}));
                    }
                    if self.installing.is_null() {
                        self.installing = json!({"message":"Starting the Chromium download"})
                    }
                    return Ok(json!({"install":true}));
                }
                return Ok(json!({}));
            }
            "progress" => {
                if self.installing.is_null() || p["phase"] == "done" {
                    return Ok(json!(false));
                }
                self.installing = json!({"message":p["message"]});
                if p["percent"].is_number() {
                    self.installing["percent"] = p["percent"].clone()
                }
                return Ok(json!(true));
            }
            "downloaded" => self.installing = Value::Null,
            "failed" => {
                if p["download"] == true {
                    self.installing = Value::Null;
                    self.download_failed = now
                }
                self.last_probe = now;
                self.failure = p["failure"].clone();
            }
            "ready" => return Ok(json!(!self.failure.take().is_null())),
            "probed" => self.probing = false,
            "close" => self.closed = true,
            _ => return Err(format!("Unknown browser action {op}")),
        }
        Ok(Value::Null)
    }
}
