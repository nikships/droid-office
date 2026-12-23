use super::{list, text};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Default)]
pub(super) struct State {
    file: Option<PathBuf>,
    saved: Value,
    // Keep insertion order so disconnect restores each worker exactly once.
    sizes: serde_json::Map<String, Value>,
}
fn save(path: &Path, value: &Value) -> io::Result<()> {
    let tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
    serde_json::to_writer_pretty(&tmp, value)?;
    tmp.persist(path)?;
    Ok(())
}

impl State {
    pub fn new(p: &Value) -> Result<Self, String> {
        let mut s = Self::default();
        let Some(dir) = p["dataDir"].as_str() else {
            return Ok(s);
        };
        let file = if p["profile"] == true {
            "chat-profile.json"
        } else {
            p["file"]
                .as_str()
                .filter(|f| Path::new(f).file_name().is_some_and(|n| n == *f))
                .ok_or("Invalid switch name")?
        };
        let path = Path::new(dir).join(file);
        let stored: Value = fs::read(&path)
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        s.saved = if p["profile"] == true {
            profile(&stored).unwrap_or_else(|| json!({"name":"Owner"}))
        } else if let Some(on) = stored["on"].as_bool() {
            json!({"on":on, "by":stored["by"].as_str().unwrap_or("someone"),"at":stored["at"].as_number().cloned().unwrap_or_else(||0.into())})
        } else {
            json!({"on":p["fallback"]==true})
        };
        s.file = Some(path);
        Ok(s)
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            "profile" => profile(&p).unwrap_or_default(),
            "saveProfile" => {
                let data = profile(&p).ok_or("Invalid chat profile")?;
                save(self.file.as_deref().ok_or("No profile path")?, &data)
                    .map_err(|e| e.to_string())?;
                self.saved = data;
                Value::Null
            }
            "get" => self.saved.clone(),
            "on" => self.saved["on"].clone(),
            "set" => {
                let now = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis();
                self.saved = json!({"on":p["on"].as_bool().ok_or("Expected boolean")?, "by":text(&p["by"]),"at":now});
                // A failed preference write must not interrupt a live office.
                let _ = save(
                    self.file.as_deref().ok_or("No preference path")?,
                    &self.saved,
                );
                self.saved.clone()
            }
            "resize" => {
                let worker = text(&p["workerId"]);
                let first = self
                    .sizes
                    .get(worker)
                    .map_or(&p["before"], |r| &r["before"]);
                if same(first, &p["after"]) {
                    self.sizes.shift_remove(worker);
                } else {
                    self.sizes
                        .insert(worker.into(), json!({"before":first,"set":p["after"]}));
                }
                Value::Null
            }
            "sized" => json!(self.sizes.keys().collect::<Vec<_>>()),
            "restores" => json!(
                std::mem::take(&mut self.sizes)
                    .into_iter()
                    .filter(|(id, entry)| p[id].is_object() && same(&p[id], &entry["set"]))
                    .map(|(id, entry)| json!({"workerId":id,"size":entry["before"]}))
                    .collect::<Vec<_>>()
            ),
            _ => return Err(format!("Unknown dispatch operation {action}")),
        })
    }
}
fn same(a: &Value, b: &Value) -> bool {
    a["cols"] == b["cols"] && a["rows"] == b["rows"]
}
pub(super) fn profile(p: &Value) -> Option<Value> {
    let raw = p["name"]
        .as_str()
        .filter(|s| s.encode_utf16().count() <= 48)?;
    let name = raw.trim();
    let mut out = json!({"name":if name.is_empty(){"Owner"}else{name}});
    if let Some(picture) = p.get("picture") {
        let (kind, data) = picture
            .as_str()?
            .strip_prefix("data:")?
            .split_once(";base64,")?;
        if picture.as_str()?.len() > 32 * 1024 {
            return None;
        }
        let bytes = STANDARD
            .decode(data)
            .or_else(|_| STANDARD_NO_PAD.decode(data))
            .ok()?;
        let valid = match kind {
            "image/png" => bytes.len() > 8 && bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg" => bytes.len() > 3 && bytes.starts_with(&[0xff, 0xd8, 0xff]),
            "image/webp" => {
                bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP"
            }
            _ => false,
        };
        if !valid {
            return None;
        }
        out["picture"] = picture.clone();
    }
    Some(out)
}
pub(super) fn waiting(w: &Value) -> Option<&'static str> {
    if w["kind"] == "shell" {
        return None;
    }
    match text(&w["status"]) {
        "needs_input" => Some("needs_input"),
        "done"
            if w["acked"] != true
                && (w["lead"].is_null() || w["lead"] == false || w["lead"] == "") =>
        {
            Some("done")
        }
        _ => None,
    }
}
pub(super) fn status(p: &Value) -> Value {
    let floors = list(&p["floors"]);
    let (mut workers, mut working, mut needs_input, mut done, mut browsers) = (0, 0, 0, 0, 0);
    let mut rows = Vec::new();
    let mut wait = |w: &Value, id: &str, name: &str| {
        let Some(status) = waiting(w) else { return };
        if status == "needs_input" {
            needs_input += 1;
        } else {
            done += 1;
        }
        let since = if w["waitingSince"].is_null() {
            &w["createdAt"]
        } else {
            &w["waitingSince"]
        };
        let mut row = json!({"id":w["id"],"name":w["name"],"status":status,"floor":id,"floorName":name,"since":since});
        let task = text(&w["task"]).trim();
        if !task.is_empty() {
            row["task"] = task.into();
        }
        rows.push(row);
    };
    for f in floors {
        for w in list(&f["workers"]) {
            workers += 1;
            if w["status"] == "working" {
                working += 1;
            }
            wait(w, text(&f["id"]), text(&f["name"]));
        }
    }
    for w in list(&p["missionControl"]) {
        wait(w, "", "Mission Control");
    }
    rows.sort_by(|a, b| {
        (a["status"] == "done")
            .cmp(&(b["status"] == "done"))
            .then_with(|| {
                a["since"]
                    .as_f64()
                    .unwrap_or_default()
                    .total_cmp(&b["since"].as_f64().unwrap_or_default())
            })
            .then_with(|| text(&a["id"]).cmp(text(&b["id"])))
    });
    rows.truncate(20);
    let mut phones = HashSet::new();
    for c in list(&p["connections"]) {
        let device = text(&c["device"]);
        if c["phone"] == true && !device.is_empty() {
            phones.insert(device);
        } else {
            browsers += 1;
        }
    }
    json!({"workers":workers,"working":working,"needsInput":needs_input,"done":done,"phones":phones.len(),"browsers":browsers,"floors":floors.len(),"waiting":rows})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restart_restores_preferences_but_rejects_outside_paths() {
        let dir = tempfile::tempdir().unwrap();
        let mut init = json!({"dataDir":dir.path(),"file":"web-companion.json","fallback":true});
        let mut s = State::new(&init).unwrap();
        assert_eq!(s.saved["on"], true);
        s.call("set", json!({"on":false,"by":"owner"})).unwrap();
        assert_eq!(State::new(&init).unwrap().saved, s.saved);
        init["file"] = "../escape".into();
        assert!(State::new(&init).is_err());
    }
    #[test]
    fn restores_only_when_last_writer_is_phone() {
        let mut s = State::default();
        for cols in [30, 40] {
            s.call(
                "resize",
                json!({"workerId":"w","before":{"cols":80},"after":{"cols":cols}}),
            )
            .unwrap();
        }
        assert_eq!(
            s.call("restores", json!({"w":{"cols":35}})).unwrap(),
            json!([])
        );
        assert_eq!(s.call("sized", Value::Null).unwrap(), json!([]));
    }
    #[test]
    fn status_counts_truncated_input_and_deduplicates_devices() {
        let workers = vec![json!({"id":"a","status":"done"}); 27];
        let out = status(
            &json!({"floors":[{"workers":workers}],"connections":[{"device":"x","phone":true},{"phone":true,"device":"x"}],"missionControl":[{"status":"needs_input"}]}),
        );
        assert_eq!(out["done"], 27);
        assert_eq!(out["phones"], 1);
        assert_eq!(list(&out["waiting"]).len(), 20);
        assert_eq!(out["waiting"][0]["floorName"], "Mission Control");
    }
}
