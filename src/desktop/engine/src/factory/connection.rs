//! Persist a connection only after the fast probes have answered. Session
//! capability probes can arrive later, even after a disconnect or new key.
use super::*;
use std::{collections::HashSet, fs, path::PathBuf};
fn account(p: &Value) -> Value {
    let users = list(&p["users"])
        .iter()
        .filter(|u| u["id"].is_string())
        .collect::<Vec<_>>();
    let who = list(&p["computers"])
        .iter()
        .filter(|c| c.get("ownerPrincipalKind").is_none_or(|v| v == "human"))
        .find_map(|c| users.iter().copied().find(|u| u["id"] == c["ownerId"]))
        .or_else(|| (users.len() == 1).then(|| users[0]));
    let Some(u) = who else {
        return Value::Null;
    };
    let name = ["firstName", "lastName"]
        .iter()
        .map(|k| text(u, k))
        .filter(|s| !s.trim().is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let name = if name.is_empty() {
        u["email"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("Unknown")
    } else {
        &name
    };
    let mut out = json!({"id":u["id"],"name":name});
    if u["email"].is_string() {
        out["email"] = u["email"].clone();
    }
    out
}
fn failure(p: &Value) -> Value {
    let detail = text(p, "detail");
    let reason = match p["status"].as_u64() {
        Some(401) => "Key rejected",
        Some(402) if detail.to_lowercase().contains("team") => "Needs a Teams plan",
        Some(402) => "Needs another Factory plan",
        Some(403) => "The key’s account isn’t allowed to",
        Some(404) => "Not available to this account",
        _ => "",
    };
    let mut cap = json!({"group":p["group"],"httpStatus":p["status"],"checkedAt":p["at"],"status":"denied","reason":reason});
    if !detail.is_empty() {
        cap["detail"] = json!(detail);
    }
    if reason.is_empty() {
        cap["status"] = json!("error");
        cap["reason"] = p["message"].clone();
    }
    cap
}
fn valid(key: &str) -> bool {
    (8..=500).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_graphic())
}
fn clean(v: &Value, fields: &[&str]) -> Value {
    let mut out = json!({});
    for k in fields {
        if let Some(value) = v.get(k)
            && matches!(value, Value::String(_) | Value::Number(_) | Value::Bool(_))
        {
            out[k] = value.clone();
        }
    }
    out
}
fn scrub(v: &mut Value, secret: &str) {
    if secret.is_empty() {
        return;
    }
    match v {
        Value::String(s) => {
            if s.contains(secret) {
                *s = s.replace(secret, "[redacted]");
            }
        }
        Value::Object(m) => m.values_mut().for_each(|v| scrub(v, secret)),
        Value::Array(a) => a.iter_mut().for_each(|v| scrub(v, secret)),
        _ => {}
    }
}
#[derive(Default)]
pub(super) struct Connection {
    file: Option<PathBuf>,
    groups: Vec<String>,
    url: String,
    saved: Value,
    pending: HashSet<String>,
    generation: u64,
    attempt: u64,
}
impl Connection {
    pub(super) fn new(init: &Value) -> Self {
        let Some(file) = init["file"].as_str() else {
            return Self::default();
        };
        let mut s = Self {
            file: Some(file.into()),
            groups: list(&init["groups"])
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
            url: text(init, "url").into(),
            ..Default::default()
        };
        if let Some(raw) = fs::read(file)
            .ok()
            .and_then(|v| serde_json::from_slice::<Value>(&v).ok())
        {
            let key = text(&raw, "key").trim();
            if valid(key) {
                s.saved = json!({"key":key,"by":raw["by"].as_str().unwrap_or("?"),"at":raw["at"].as_i64().or_else(||init["now"].as_i64()),"capabilities":[]});
                for k in ["checkedAt", "members"] {
                    if raw[k].is_number() {
                        s.saved[k] = raw[k].clone();
                    }
                }
                if raw["membersMore"] == true {
                    s.saved["membersMore"] = json!(true);
                }
                if raw["account"]["name"].is_string() {
                    s.saved["account"] = clean(&raw["account"], &["id", "name", "email"]);
                }
                if !text(&raw, "rejected").is_empty() {
                    s.saved["rejected"] = raw["rejected"].clone();
                }
                for cap in list(&raw["capabilities"]) {
                    s.land(cap);
                }
            }
        }
        s
    }
    fn persist(&self) {
        let Some(file) = &self.file else { return };
        let write = || -> std::io::Result<()> {
            let parent = file
                .parent()
                .ok_or_else(|| std::io::Error::other("Missing folder"))?;
            fs::create_dir_all(parent)?;
            let mut temp = tempfile::NamedTempFile::new_in(parent)?;
            serde_json::to_writer_pretty(&mut temp, &self.saved)?;
            temp.persist(file)?;
            Ok(())
        };
        if let Err(e) = write() {
            eprintln!("droid-office: couldn't save the Factory connection: {e}");
        }
    }
    fn public(&self) -> Value {
        let key = text(&self.saved, "key");
        if key.is_empty() {
            return json!({"connected":false,"capabilities":[]});
        }
        let mut out = self.saved.clone();
        let obj = out.as_object_mut().unwrap();
        obj.remove("key");
        out["connected"] = json!(true);
        let prefix = if key[..3].eq_ignore_ascii_case("fk-") {
            &key[..3]
        } else {
            ""
        };
        out["fingerprint"] = json!(format!("{prefix}…{}", &key[key.len() - 4..]));
        if !self.pending.is_empty() {
            out["checking"] = json!(true);
        }
        out["capabilities"] = Value::Array(
            self.groups
                .iter()
                .map(|g| {
                    let cap = list(&self.saved["capabilities"])
                        .iter()
                        .find(|v| v["group"] == *g);
                    if let Some(v) = cap
                        && !self.pending.contains(g)
                    {
                        v.clone()
                    } else {
                        json!({"group":g,"status":"checking"})
                    }
                })
                .collect(),
        );
        scrub(&mut out, key);
        out
    }
    fn land(&mut self, cap: &Value) {
        let group = text(cap, "group");
        if !self.groups.iter().any(|g| g == group) {
            return;
        }
        self.pending.remove(group);
        if let Some(caps) = self.saved["capabilities"].as_array_mut() {
            caps.retain(|v| v["group"] != group);
            caps.push(clean(
                cap,
                &[
                    "group",
                    "status",
                    "reason",
                    "detail",
                    "httpStatus",
                    "checkedAt",
                ],
            ));
        }
    }
    fn settle(&mut self, p: &Value, connect: bool) -> Value {
        let caps = list(&p["capabilities"]);
        let answered = caps
            .iter()
            .filter(|c| c["httpStatus"] != 0)
            .collect::<Vec<_>>();
        let rejected = !answered.is_empty() && answered.iter().all(|c| c["httpStatus"] == 401);
        let detail = answered
            .iter()
            .find_map(|c| c["detail"].as_str().filter(|s| !s.is_empty()));
        if connect {
            let key = text(p, "key");
            if p["attempt"] != self.attempt || !valid(key) {
                return json!({"error":"Another key was connected meanwhile."});
            }
            if answered.is_empty() {
                let reason = caps
                    .first()
                    .and_then(|c| c["reason"].as_str())
                    .unwrap_or("no answer");
                return json!({"error":format!("Couldn’t reach Factory: {reason}").replace(key,"[redacted]")});
            }
            if rejected {
                let extra = detail.map(|d| format!(": {d}")).unwrap_or_default();
                return json!({"error":format!("Factory didn’t accept that key (401){extra}. Check that it’s whole and hasn’t been deleted, or make a new one at {}",self.url).replace(key,"[redacted]")});
            }
            self.generation += 1;
            self.saved = json!({"key":key,"by":p["by"],"at":p["at"],"capabilities":[]});
            self.pending = HashSet::from(["sessions".into()]);
        } else if p["generation"] != self.generation || self.saved.is_null() {
            return Value::Null;
        }
        if rejected {
            self.saved["rejected"] = json!(detail.unwrap_or("it answered 401"));
        } else {
            self.saved.as_object_mut().unwrap().remove("rejected");
        }
        self.saved["checkedAt"] = p["at"].clone();
        let who = &p["who"];
        if who["account"]["name"].is_string() {
            self.saved["account"] = clean(&who["account"], &["id", "name", "email"]);
        }
        if who["members"].is_number() {
            self.saved["members"] = who["members"].clone();
            if who["membersMore"] == true {
                self.saved["membersMore"] = json!(true);
            } else {
                self.saved.as_object_mut().unwrap().remove("membersMore");
            }
        }
        for cap in caps {
            self.land(cap);
        }
        self.persist();
        json!({"generation":self.generation})
    }
    pub(super) fn call(&mut self, a: &str, p: &Value) -> Reply {
        Ok(match a {
            "account" => account(p),
            "failure" => failure(p),
            "state" => self.public(),
            "key" => {
                if p["restore"] == true || text(&self.saved, "rejected").is_empty() {
                    self.saved["key"].clone()
                } else {
                    Value::Null
                }
            }
            "ready" => {
                json!(self.saved["key"].is_string() && text(&self.saved, "rejected").is_empty())
            }
            "begin" => {
                if !valid(text(p, "key")) {
                    return Ok(
                        json!({"error":format!("That doesn’t look like a Factory API key. Make one at {}",self.url)}),
                    );
                }
                self.attempt += 1;
                json!({"attempt":self.attempt})
            }
            "connect" => self.settle(p, true),
            "checked" => self.settle(p, false),
            "check" => {
                self.generation += 1;
                self.pending = self.groups.iter().cloned().collect();
                json!(self.generation)
            }
            "land" => {
                if p["generation"] != self.generation || self.saved.is_null() {
                    return Ok(json!(false));
                }
                self.land(&p["cap"]);
                if p["cap"]["group"] == "sessions" {
                    self.persist();
                }
                json!(true)
            }
            "reject" => {
                if self.saved.is_null() || !text(&self.saved, "rejected").is_empty() {
                    return Ok(json!(false));
                }
                self.saved["rejected"] = p["reason"].clone();
                self.persist();
                json!(true)
            }
            "disconnect" => {
                self.generation += 1;
                self.attempt += 1;
                self.pending.clear();
                self.saved = Value::Null;
                if let Some(path) = &self.file {
                    let _ = fs::remove_file(path);
                }
                Value::Null
            }
            _ => return Err("Unknown Factory connection operation".into()),
        })
    }
}
