//! Serialize scans, merging wakeups during an outstanding read. A replaced
//! transcript must be armed before the previous read can contribute messages.
use super::*;
#[derive(Default)]
pub(super) struct Scan {
    stopped: bool,
    reading: bool,
    pending: bool,
    again: bool,
    source: V,
}
fn key(s: &V) -> V {
    json!([
        s["sessionId"],
        s["cwd"],
        s["since"].as_i64().unwrap_or(0),
        s["transcript"].as_str().unwrap_or("")
    ])
}
impl Scan {
    pub(super) fn call(&mut self, action: &str, voice: &mut Voice, p: V) -> Reply {
        if self.stopped {
            return Ok(V::Null);
        }
        match action {
            "scan.arm" => voice.call("arm", p),
            "scan.poll" => Ok(json!(500)),
            "scan.stop" => {
                self.stopped = true;
                Ok(V::Null)
            }
            "scan.wake" => {
                if std::mem::replace(&mut self.pending, true) {
                    Ok(V::Null)
                } else {
                    Ok(json!(20))
                }
            }
            "scan.begin" => {
                self.pending = false;
                if self.reading {
                    self.again = true;
                    return Ok(V::Null);
                }
                if p.is_null() {
                    return Ok(V::Null);
                }
                self.reading = true;
                let source = key(&p);
                let changed = self.source != source;
                if changed {
                    self.source = source;
                    voice.call("reset", V::Null)?;
                }
                Ok(json!({"changed":changed}))
            }
            "scan.read" => {
                if !self.reading || p["file"].as_str().is_none_or(str::is_empty) {
                    return Ok(V::Null);
                }
                if key(&p["current"]) != self.source {
                    self.again = true;
                    return Ok(V::Null);
                }
                let mut result = voice.call(
                    "records",
                    json!({"session":self.source[0],"rebuilt":p["rebuilt"],"records":p["records"]}),
                )?;
                result["file"] = p["file"].clone();
                Ok(result)
            }
            "scan.failed" => {
                self.source = V::Null;
                Ok(V::Null)
            }
            "scan.done" => {
                self.reading = false;
                Ok(json!(std::mem::take(&mut self.again)))
            }
            _ => Err("Unknown transcript event.".into()),
        }
    }
}
