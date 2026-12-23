//! Credential stores and access policy. The transport supplies socket provenance
//! separately from untrusted headers, and never supplies an authorization result.
mod audit;
mod devices;
mod gateway;
mod guests;
pub(crate) use guests::{floor_ids, scope};
mod http;
mod network;
mod pair;
mod policy;
mod tailscale;

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path};
use subtle::{Choice, ConditionallySelectable, ConstantTimeEq};
use time::OffsetDateTime;

pub enum Access {
    Policy,
    Gateway(Box<gateway::Gateway>),
    Audit(audit::Log),
    Devices(devices::Registry),
    Guests(guests::Registry),
}

type Reply = Result<Value, String>;

impl Access {
    pub fn new(init: Value) -> Result<Self, String> {
        let directory = || {
            init["dataDir"]
                .as_str()
                .map(Path::new)
                .ok_or("missing access storage directory")
        };
        match init["kind"].as_str() {
            Some("gateway") => Ok(Self::Gateway(Box::new(gateway::Gateway::new(
                directory()?,
                &init,
            )))),
            Some("devices") => Ok(Self::Devices(devices::Registry::open(directory()?))),
            Some("guests") => Ok(Self::Guests(guests::Registry::open(
                directory()?,
                now(&init)?,
            ))),
            Some("audit") => Ok(Self::Audit(audit::Log::open(directory()?, &init))),
            Some("policy") => Ok(Self::Policy),
            _ => Err("invalid access store".into()),
        }
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        match self {
            Self::Gateway(store) => store.call(action, &p),
            Self::Devices(store) => store.call(action, &p),
            Self::Guests(store) => store.call(action, &p),
            Self::Audit(store) => store.call(action, &p),
            Self::Policy => match action {
                "mint" => Ok(json!(token::<24>()?)),
                "cleanName" => Ok(json!(clean_name(&p["name"], text(&p, "fallback")))),
                "machineName" => Ok(json!(pair::machine_name(text(&p, "fallback")))),
                "refusal" => Ok(pair::refusal(&p)),
                "pairingAddresses" => Ok(devices::addresses(text(&p, "origin"))),
                "guest.audit" => Ok(audit::detail(&p)),
                "guest.detail" => Ok(audit::sanitize(&p)),
                "guest.preview" => Ok(json!(audit::preview(p.as_str().unwrap_or_default()))),
                "guest.route" | "guest.authorize" | "guest.owner" | "guest.card" => {
                    http::call(&action[6..], &p)
                }
                "guestToken" => Ok(json!(guests::guest_token(&p))),
                "tailscaleCli" | "tailscaleStatus" | "serveStatus" | "plan" | "serveFailure" => {
                    tailscale::call(action, &p)
                }
                _ => {
                    if let Some(name) = action.strip_prefix("guest.") {
                        policy::call(name, &p)
                    } else {
                        network::call(action, &p)
                    }
                }
            },
        }
    }
}

fn text<'a>(p: &'a Value, key: &str) -> &'a str {
    p[key].as_str().unwrap_or("")
}
fn now(p: &Value) -> Result<i64, String> {
    p["now"]
        .as_i64()
        .ok_or_else(|| "invalid timestamp".to_owned())
}
fn iso(ms: i64) -> Result<String, String> {
    let t = OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        t.year(),
        u8::from(t.month()),
        t.day(),
        t.hour(),
        t.minute(),
        t.second(),
        t.millisecond()
    ))
}
fn token<const N: usize>() -> Result<String, String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
fn identifier(used: impl Fn(&str) -> bool) -> Result<String, String> {
    loop {
        let mut bytes = [0; 6];
        getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
        let id = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
        if !used(&id) {
            return Ok(id);
        }
    }
}
fn digest(token: &str) -> String {
    format!("{:x}", Sha256::digest(token))
}
fn valid_hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn matching<'a, T>(token: &str, records: &'a [T], hash: impl Fn(&T) -> &str) -> Option<&'a T> {
    let candidate = digest(token);
    let mut found = Choice::from(0);
    let mut index = 0_u64;
    for (i, record) in records.iter().enumerate() {
        let matches = candidate.as_bytes().ct_eq(hash(record).as_bytes());
        index = u64::conditional_select(&index, &(i as u64), matches & !found);
        found |= matches;
    }
    if bool::from(found) {
        records.get(index as usize)
    } else {
        None
    }
}
fn whitespace(ch: char) -> bool {
    (ch.is_whitespace() && ch != '\u{85}') || ch == '\u{feff}'
}
fn clean_name(raw: &Value, fallback: &str) -> String {
    let mut name = String::new();
    let mut space = false;
    for ch in raw.as_str().unwrap_or_default().chars() {
        if whitespace(ch) {
            if !space {
                name.push(' ');
            }
            space = true;
        } else {
            space = false;
            if !ch.is_control() {
                name.push(ch)
            }
        }
    }
    let clipped = name.trim().chars().take(64).collect::<String>();
    let result = clipped.trim();
    if result.is_empty() {
        fallback.to_owned()
    } else {
        result.to_owned()
    }
}

fn read(file: &Path) -> Value {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null)
}
fn save(file: &Path, value: Value) -> bool {
    let write = || -> std::io::Result<()> {
        // Same-directory private temporary file, atomically replaced. Never
        // open an existing predictable temporary path containing credentials.
        let mut tmp = tempfile::NamedTempFile::new_in(file.parent().unwrap_or(Path::new(".")))?;
        serde_json::to_writer_pretty(&mut tmp, &value)?;
        tmp.write_all(b"\n")?;
        tmp.persist(file)?;
        Ok(())
    };
    if let Err(e) = write() {
        eprintln!("droid-office: couldn't save {}: {e}", file.display());
        return false;
    }
    true
}

#[cfg(test)]
mod tests;
