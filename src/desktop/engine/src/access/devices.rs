use super::*;
use serde::Serialize;
use std::path::PathBuf;
use time::format_description::well_known::Rfc3339;
use url::Url;

const DEVICES_MAX: usize = 32;
const SEEN_EVERY_MS: i64 = 60_000;
const EPOCH: &str = "1970-01-01T00:00:00.000Z";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    id: String,
    name: String,
    paired_at: String,
    last_seen_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<&'static str>,
}

#[derive(Serialize)]
struct Record {
    #[serde(flatten)]
    device: Device,
    hash: String,
}
fn name(p: &Value) -> (String, Option<&'static str>) {
    let browser = p["kind"] == "browser";
    (
        clean_name(
            &p["name"],
            if browser {
                "Web browser"
            } else {
                "Android phone"
            },
        ),
        browser.then_some("browser"),
    )
}
fn timestamp(s: &str) -> Option<i64> {
    OffsetDateTime::parse(s, &Rfc3339)
        .ok()
        .map(|t| (t.unix_timestamp_nanos() / 1_000_000) as i64)
}
impl Record {
    fn load(p: &Value) -> Option<Self> {
        let id = p["id"].as_str()?.to_owned();
        let hash = p["hash"].as_str()?;
        if !valid_hex(hash, 64) {
            return None;
        }
        let paired_at = p["pairedAt"].as_str().unwrap_or(EPOCH);
        let last_seen_at = p["lastSeenAt"].as_str().unwrap_or(paired_at);
        let (name, kind) = name(p);
        Some(Self {
            device: Device {
                id,
                name,
                kind,
                paired_at: paired_at.into(),
                last_seen_at: last_seen_at.into(),
            },
            hash: hash.into(),
        })
    }
}
pub struct Registry {
    file: PathBuf,
    records: Vec<Record>,
}
impl Registry {
    pub fn open(dir: &Path) -> Self {
        let file = dir.join("devices.json");
        let raw = read(&file);
        let records = raw["devices"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Record::load)
            .collect();
        Self { file, records }
    }
    fn save(&self) {
        save(&self.file, json!({"devices":self.records}));
    }
    fn verify(&self, token: &str) -> Option<&Device> {
        if token.is_empty() {
            return None;
        }
        matching(token, &self.records, |r| &r.hash).map(|record| &record.device)
    }
    fn access(&self, p: &Value) -> Value {
        if p["guest"] == true {
            return json!({"ok":false});
        }
        let header = network::bearer(p);
        let credential = header.unwrap_or_else(|| text(p, "device"));
        if !credential.is_empty() {
            return match self.verify(credential) {
                Some(device) => json!({"ok":true,"device":device,"header":header.is_some()}),
                None => json!({"ok":false,"unpaired":true}),
            };
        }
        if network::allowed(p) {
            json!({"ok":true})
        } else if network::rebound(p) {
            json!({"ok":false,"rebound":true})
        } else {
            json!({"ok":false})
        }
    }
    pub fn call(&mut self, action: &str, p: &Value) -> Reply {
        match action {
            "access" => Ok(self.access(p)),
            "verify" => Ok(json!(self.verify(text(p, "token")))),
            "state" => Ok(pair::state(p, self.call("list", &Value::Null)?)),
            "issue" => Ok(pair::response(p, self.call("pair", p)?)),
            "pair" => {
                if self.records.len() >= DEVICES_MAX {
                    return Ok(Value::Null);
                }
                let token = token::<32>()?;
                let at = iso(now(p)?)?;
                let id = identifier(|id| self.records.iter().any(|r| r.device.id == id))?;
                let (name, kind) = name(p);
                let device = Device {
                    id,
                    name,
                    paired_at: at.clone(),
                    last_seen_at: at,
                    kind,
                };
                let response = json!({"device":device,"token":token});
                self.records.push(Record {
                    device,
                    hash: digest(&token),
                });
                self.save();
                Ok(response)
            }
            "seen" => {
                if let Some(r) = self.records.iter_mut().find(|r| r.device.id == p["id"]) {
                    let ms = now(p)?;
                    if timestamp(&r.device.last_seen_at)
                        .is_none_or(|old| ms.saturating_sub(old) >= SEEN_EVERY_MS)
                    {
                        r.device.last_seen_at = iso(ms)?;
                        self.save();
                    }
                }
                Ok(Value::Null)
            }
            "forget" => {
                let n = self.records.len();
                self.records.retain(|r| r.device.id != p["id"]);
                let changed = n != self.records.len();
                if changed {
                    self.save();
                }
                Ok(json!(changed))
            }
            "list" => {
                let mut devices = self.records.iter().map(|r| &r.device).collect::<Vec<_>>();
                devices.sort_by_cached_key(|d| std::cmp::Reverse(timestamp(&d.last_seen_at)));
                Ok(json!(devices))
            }
            _ => Err("unknown device action".into()),
        }
    }
}

pub fn addresses(origin: &str) -> Value {
    if let Ok(url) = Url::parse(origin)
        && url.scheme() == "https"
        && url.host_str().is_some_and(|h| h.ends_with(".ts.net"))
        && url.username().is_empty()
        && url.password().is_none()
    {
        return json!([{"url":url.origin().ascii_serialization(),"kind":"tailscale","dns":true}]);
    }
    json!([])
}
