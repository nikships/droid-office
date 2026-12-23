//! Keep the on-disk key local to the board. Wire signatures and epoch counters
//! remain compatible with previously opened cards and disconnected clients.
use super::{dir_sync, number, text};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha2::Sha256;
use std::{
    fs,
    io::{self, Write},
    path::Path,
};
use subtle::ConstantTimeEq;

pub(super) struct Key([u8; 32]);

fn parse(data: &str) -> Option<Key> {
    let s = data.trim();
    if s.len() != 64 || !s.is_ascii() {
        return None;
    }
    let mut bytes = [0; 32];
    for (i, b) in bytes.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?
    }
    Some(Key(bytes))
}
fn base36(mut n: u64) -> String {
    let mut out = String::new();
    loop {
        out.push(char::from_digit((n % 36) as u32, 36).unwrap());
        n /= 36;
        if n == 0 {
            return out.chars().rev().collect();
        }
    }
}

impl Key {
    pub(super) fn load(dir: &Path, now: i64, warnings: &mut Vec<String>) -> io::Result<Self> {
        let path = dir.join("key");
        if let Ok(meta) = fs::symlink_metadata(&path) {
            let valid = if meta.is_file() && meta.len() < 1024 {
                fs::read_to_string(&path).ok().and_then(|s| parse(&s))
            } else {
                None
            };
            if let Some(key) = valid {
                return Ok(key);
            }
            let aside = dir.join(format!("key.unreadable-{now}"));
            fs::rename(&path, &aside)?;
            warnings.push(format!("[whiteboard] {} couldn't be read (it is not a 32-byte hex key); kept it as {} and made a new key. Open card windows reload; agents' Whiteboard tool calls must be made again.",path.display(),aside.display()));
        }
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
        let mut tmp = tempfile::Builder::new()
            .prefix(".key-")
            .suffix(".tmp")
            .tempfile_in(dir)?;
        for b in bytes {
            write!(tmp, "{b:02x}")?
        }
        tmp.as_file().sync_all()?;
        tmp.persist_noclobber(&path)?;
        dir_sync(dir);
        Ok(Self(bytes))
    }
    fn sign(&self, message: &str) -> String {
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.0).expect("fixed HMAC key");
        mac.update(message.as_bytes());
        URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
    }
    pub(super) fn cap(&self, id: &str) -> String {
        format!("k{}", &self.sign(&format!("card:{id}"))[..40])
    }
    pub(super) fn issue(&self, now: u64) -> Result<String, String> {
        let mut salt = [0u8; 9];
        getrandom::fill(&mut salt).map_err(|e| e.to_string())?;
        let body = format!("{}.{}", base36(now), URL_SAFE_NO_PAD.encode(salt));
        Ok(format!(
            "{body}.{}",
            &self.sign(&format!("epoch:{body}"))[..16]
        ))
    }
    fn verify(&self, epoch: &str) -> Option<i64> {
        let (body, signature) = epoch.rsplit_once('.')?;
        let (time, salt) = body.split_once('.')?;
        if signature.len() != 16
            || salt.is_empty()
            || !salt
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
            || !time
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        {
            return None;
        }
        let issued = i64::from_str_radix(time, 36).ok()?;
        let expected = self.sign(&format!("epoch:{body}"));
        bool::from(expected.as_bytes()[..16].ct_eq(signature.as_bytes())).then_some(issued)
    }
    pub(super) fn check(&self, p: &Value, record: &Value) -> Value {
        let epoch = text(&p["epoch"]);
        let expired = json!({"kind":"rejected","reason":"expired"});
        let Some(issued) = self.verify(epoch) else {
            return expired;
        };
        if let Some(entry) = record["epochs"].get(epoch) {
            if number(&p["seq"]) <= number(&entry["seq"]) {
                return json!({"kind":"ack","rev":entry["rev"],"duplicate":true});
            }
        } else if issued <= number(&record["horizon"]) {
            return expired;
        }
        json!({"issued":issued})
    }
}

pub(super) fn next(record: &Value, now: i64, applied: &Value, ttl: i64, max: usize) -> Value {
    let mut epochs = record["epochs"].as_object().cloned().unwrap_or_default();
    let mut horizon = number(&record["horizon"]);
    if let Some(epoch) = applied["epoch"].as_str() {
        epochs.insert(
            epoch.to_owned(),
            json!({"at":now,"seq":applied["seq"],"rev":applied["rev"],"issued":applied["issued"]}),
        );
    }
    epochs.retain(|_, e| {
        if now.saturating_sub(number(&e["at"])) > ttl {
            horizon = horizon.max(number(&e["issued"]));
            false
        } else {
            true
        }
    });
    if epochs.len() > max {
        let mut ordered: Vec<_> = epochs
            .iter()
            .map(|(id, e)| (id.clone(), number(&e["at"])))
            .collect();
        ordered.sort_by_key(|(_, at)| *at);
        for (id, _) in ordered.into_iter().take(epochs.len() - max) {
            if let Some(entry) = epochs.shift_remove(&id) {
                horizon = horizon.max(number(&entry["issued"]))
            }
        }
    }
    json!({"epochs":epochs,"horizon":horizon})
}
