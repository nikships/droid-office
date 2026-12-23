use super::*;
use serde::Serialize;
use std::{
    collections::{HashSet, VecDeque},
    path::PathBuf,
};

const HOUR: i64 = 3_600_000;
const KEEP: i64 = 7 * 24 * HOUR;
const WINDOW: i64 = 60_000;
const SOURCES: usize = 4096;
const FAILURES: u32 = 20;
const LIMIT: usize = 32;
const SAVE_ERROR: &str = "The office couldn’t save the link. Check the disk and try again.";
const OPEN_FLOORS: &str = "Pick open floors for this link.";

pub(super) fn guest_token(p: &Value) -> Option<&str> {
    if let Some(header) = network::bearer(p) {
        return Some(header);
    }
    let mut protocols = text(p, "protocol")
        .split(',')
        .map(|s| s.trim_matches(whitespace));
    if protocols.next() == Some("droid-office-guest")
        && let Some(token) = protocols.next().filter(|s| !s.is_empty())
    {
        return Some(token);
    }
    p["query"].as_str()
}

pub(super) fn clip(s: &str, max: usize) -> String {
    let mut n = 0;
    s.chars()
        .take_while(|c| {
            n += c.len_utf16();
            n <= max
        })
        .collect()
}
pub(crate) fn floor_ids(p: &Value, stored: bool) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut ids = vec![];
    if let Some(values) = p["floorIds"].as_array() {
        for value in values {
            let Some(id) = value.as_str() else {
                if stored { continue } else { return vec![] }
            };
            let id = if stored { id.to_owned() } else { clip(id, 64) };
            if !id.is_empty() && seen.insert(id.clone()) {
                ids.push(id)
            }
        }
    }
    if ids.is_empty() && (stored || p.get("floorIds").is_none()) {
        let id = text(p, "floorId");
        if !id.is_empty() {
            ids.push(if stored { id.to_owned() } else { clip(id, 64) })
        }
    }
    ids
}
pub(crate) fn scope(preset: &str) -> Option<&'static str> {
    match preset {
        "view-floor" | "edit-floor" => Some("floor"),
        "view-office" | "edit-office" => Some("office"),
        "view-worker" => Some("worker"),
        _ => None,
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Target {
    #[serde(skip_serializing_if = "Option::is_none")]
    floor_id: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    floor_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    worker_id: Option<String>,
}
impl Target {
    fn parse(input: &Value, scope: &str, stored: bool) -> Self {
        let floor_ids = if scope == "floor" {
            floor_ids(input, stored)
        } else {
            vec![]
        };
        let field = |key: &str, limit| {
            (scope == "worker")
                .then(|| text(input, key))
                .filter(|s| !s.is_empty())
                .map(|s| if stored { s.to_owned() } else { clip(s, limit) })
        };
        Self {
            floor_id: floor_ids.first().cloned().or_else(|| field("floorId", 64)),
            floor_ids,
            worker_id: field("workerId", 32),
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Link {
    id: String,
    label: String,
    preset: String,
    #[serde(flatten)]
    target: Target,
    hash: String,
    created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    revoked_at: Option<i64>,
    #[serde(skip)]
    notified: bool,
}
impl Link {
    fn load(p: &Value) -> Option<Self> {
        let id = text(p, "id");
        let hash = text(p, "hash");
        if !valid_hex(id, 12) || !valid_hex(hash, 64) {
            return None;
        }
        let preset = text(p, "preset");
        let scope = scope(preset)?;
        let target = Target::parse(p, scope, true);
        if (scope != "office" && target.floor_id.is_none())
            || (scope == "worker" && target.worker_id.is_none())
        {
            return None;
        }
        let created_at = p["createdAt"].as_i64().unwrap_or_default();
        let expires_at = p["expiresAt"].as_i64();
        let revoked_at = p["revokedAt"].as_i64();
        // Malformed expiry or revocation data must never resurrect a token.
        for (key, ms) in [("expiresAt", expires_at), ("revokedAt", revoked_at)] {
            if p.get(key).is_some() && ms.is_none() {
                return None;
            }
            if let Some(t) = ms {
                iso(t).ok()?;
            }
        }
        iso(created_at).ok()?;
        Some(Self {
            id: id.into(),
            label: clean_name(&p["label"], "Share link"),
            preset: preset.into(),
            target,
            hash: hash.into(),
            created_at,
            expires_at,
            revoked_at,
            notified: false,
        })
    }
    fn ended(&self, now: i64) -> Option<&'static str> {
        if self.revoked_at.is_some() {
            Some("revoked")
        } else if self.expires_at.is_some_and(|t| t <= now) {
            Some("expired")
        } else {
            None
        }
    }
    fn grant(&self) -> Reply {
        let scope = scope(&self.preset).ok_or("invalid guest preset")?;
        let mut session = json!(self.target);
        session["preset"] = json!(self.preset);
        session["scope"] = json!(scope);
        session["write"] = json!(matches!(self.preset.as_str(), "edit-floor" | "edit-office"));
        session["missionControl"] = json!(scope == "office");
        let mut grant = json!(self.target);
        grant["linkId"] = json!(self.id);
        grant["label"] = json!(self.label);
        grant["preset"] = json!(self.preset);
        if let Some(ms) = self.expires_at {
            grant["expiresAt"] = json!(ms);
            session["expiresAt"] = json!(iso(ms)?);
        }
        grant["session"] = session;
        Ok(grant)
    }
    fn item(&self, now: i64) -> Reply {
        let mut item = json!(self.target);
        item["id"] = json!(self.id);
        item["label"] = json!(self.label);
        item["preset"] = json!(self.preset);
        item["createdAt"] = json!(iso(self.created_at)?);
        item["status"] = json!(self.ended(now).unwrap_or("active"));
        if let Some(t) = self.expires_at {
            item["expiresAt"] = json!(iso(t)?)
        }
        if let Some(t) = self.revoked_at {
            item["revokedAt"] = json!(iso(t)?)
        }
        Ok(item)
    }
}
fn refusal(reason: &str) -> Value {
    json!({"ok":false,"reason":reason})
}
fn error(status: u16, message: &str) -> Reply {
    Ok(json!({"ok":false,"status":status,"error":message}))
}
struct Bucket {
    source: String,
    since: i64,
    count: u32,
}
pub struct Registry {
    file: PathBuf,
    enabled: bool,
    links: Vec<Link>,
    fails: VecDeque<Bucket>,
}
impl Registry {
    pub fn open(dir: &Path, now: i64) -> Self {
        let file = dir.join("guest-links.json");
        let data = read(&file);
        let links = data["links"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Link::load)
            .collect();
        let mut registry = Self {
            file,
            enabled: data["on"] == true,
            links,
            fails: VecDeque::new(),
        };
        registry.prune(now);
        registry
    }
    fn save(&self) -> bool {
        save(&self.file, json!({"on":self.enabled,"links":self.links}))
    }
    fn prune(&mut self, now: i64) -> bool {
        let cutoff = now.saturating_sub(KEEP);
        let before = self.links.len();
        self.links
            .retain(|l| l.revoked_at.or(l.expires_at).is_none_or(|end| end > cutoff));
        let changed = self.links.len() != before;
        if changed {
            self.save();
        }
        changed
    }
    fn verify(&self, token: &str, now: i64) -> Reply {
        if !self.enabled {
            return Ok(refusal("disabled"));
        }
        if (20..=128).contains(&token.len())
            && token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            && let Some(link) = matching(token, &self.links, |l| &l.hash)
        {
            return match link.ended(now) {
                None => Ok(json!({"ok":true,"grant":link.grant()?})),
                Some(reason) => Ok(refusal(reason)),
            };
        }
        Ok(refusal("unavailable"))
    }
    fn authenticate(&mut self, p: &Value, now: i64) -> Reply {
        let token = guest_token(p).unwrap_or_default();
        let mut result = self.verify(token, now)?;
        if token.is_empty() || result["reason"] != "unavailable" {
            return Ok(result);
        }
        let source = text(p, "forwarded")
            .split(',')
            .next()
            .map(|s| s.trim_matches(whitespace))
            .filter(|s| !s.is_empty())
            .unwrap_or("unknown");
        let source = clip(source, 64);
        if let Some(bucket) = self.fails.iter_mut().find(|b| b.source == source) {
            let elapsed = now.saturating_sub(bucket.since);
            if elapsed >= WINDOW {
                bucket.since = now;
                bucket.count = 1;
            } else if bucket.count >= FAILURES {
                result["retryAfterMs"] = json!(WINDOW.saturating_sub(elapsed).max(1000));
            } else {
                bucket.count += 1
            }
        } else {
            if self.fails.len() >= SOURCES {
                self.fails.pop_front();
                self.fails.retain(|b| now.saturating_sub(b.since) < WINDOW);
            }
            self.fails.push_back(Bucket {
                source,
                since: now,
                count: 1,
            });
        }
        Ok(result)
    }
    fn create(&mut self, p: &Value, now: i64) -> Reply {
        let input = &p["input"];
        let label = clean_name(&input["label"], "");
        if label.is_empty() {
            return error(400, "Give the link a label, like “Alex - PR review”.");
        }
        let preset = text(input, "preset");
        let Some(scope) = scope(preset) else {
            return error(400, "Pick one of the five access presets.");
        };
        let expiry = match text(input, "expiry") {
            "never" => None,
            "1h" => Some(HOUR),
            "24h" => Some(24 * HOUR),
            "7d" => Some(KEEP),
            _ => {
                return error(
                    400,
                    "Pick an expiry: until revoked, 1 hour, 24 hours or 7 days.",
                );
            }
        };
        let target = Target::parse(input, scope, false);
        if scope == "floor" {
            if target.floor_ids.is_empty() {
                return error(400, "Pick at least one open floor for this link.");
            }
            if !open(&target, p, None) {
                return error(400, OPEN_FLOORS);
            }
        } else if scope == "worker" {
            if target.floor_id.is_none() || !p["names"]["floorName"].is_string() {
                return error(400, "Pick an open floor for this link.");
            }
            if target.worker_id.is_none() || !p["names"]["workerName"].is_string() {
                return error(400, "Pick a worker on that floor for this link.");
            }
        }
        self.prune(now);
        if !self.enabled {
            return error(409, "Turn on external sharing first.");
        }
        if self.links.iter().filter(|l| l.ended(now).is_none()).count() >= LIMIT {
            return error(
                409,
                &format!("{LIMIT} share links are active already. Revoke one first."),
            );
        }
        let token = token::<32>()?;
        let id = identifier(|id| self.links.iter().any(|l| l.id == id))?;
        let link = Link {
            id,
            label,
            preset: preset.into(),
            target,
            hash: digest(&token),
            created_at: now,
            expires_at: expiry.map(|ms| now.saturating_add(ms)),
            revoked_at: None,
            notified: false,
        };
        let item = link.item(now)?;
        self.links.push(link);
        if !self.save() {
            self.links.pop();
            return error(409, SAVE_ERROR);
        }
        Ok(json!({"ok":true,"link":item,"token":token}))
    }
    fn update(&mut self, p: &Value, now: i64) -> Reply {
        let Some(index) = self
            .links
            .iter()
            .position(|l| l.id == p["id"] && l.ended(now).is_none())
        else {
            return error(404, "No such active share link.");
        };
        let link = &mut self.links[index];
        if scope(&link.preset) != Some("floor") {
            return error(400, "Only floor share links can change their floors.");
        }
        let target = Target::parse(&p["input"], "floor", false);
        if target.floor_ids.is_empty() {
            return error(400, "Pick at least one floor for this link.");
        }
        if !open(&target, p, Some(&link.target)) {
            return error(400, OPEN_FLOORS);
        }
        let previous = std::mem::replace(&mut link.target, target);
        if !self.save() {
            self.links[index].target = previous;
            return error(409, SAVE_ERROR);
        }
        let link = &self.links[index];
        Ok(json!({"ok":true,"link":link.item(now)?,"grant":link.grant()?}))
    }
    pub fn call(&mut self, action: &str, p: &Value) -> Reply {
        let now = now(p)?;
        let lookup = |l: &&Link| l.id == p["id"];
        match action {
            "on" => Ok(json!(self.enabled)),
            "setOn" => {
                let enabled = p["enabled"] == true;
                if self.enabled == enabled {
                    return Ok(json!(false));
                }
                self.enabled = enabled;
                self.save();
                Ok(json!(true))
            }
            "verify" => self.verify(text(p, "token"), now),
            "authenticate" => self.authenticate(p, now),
            "check" => Ok(json!(if !self.enabled {
                Some("disabled")
            } else {
                self.links
                    .iter()
                    .find(lookup)
                    .map_or(Some("unavailable"), |l| l.ended(now))
            })),
            "targets" => Ok(json!(Target::parse(
                &p["input"],
                scope(text(&p["input"], "preset")).unwrap_or("office"),
                false
            ))),
            "create" => self.create(p, now),
            "update" => self.update(p, now),
            "revoke" => {
                let Some(link) = self
                    .links
                    .iter_mut()
                    .find(|l| l.id == p["id"] && l.revoked_at.is_none())
                else {
                    return Ok(json!(false));
                };
                link.revoked_at = Some(now);
                self.save();
                Ok(json!(true))
            }
            "list" => {
                self.prune(now);
                let mut links: Vec<_> = self.links.iter().collect();
                links.sort_by_key(|l| (std::cmp::Reverse(l.created_at), &l.id));
                links
                    .into_iter()
                    .map(|l| l.item(now))
                    .collect::<Result<_, _>>()
                    .map(Value::Array)
            }
            "get" => self
                .links
                .iter()
                .find(lookup)
                .map_or(Ok(Value::Null), |l| l.item(now)),
            "sweep" => {
                let mut expired = vec![];
                for l in &mut self.links {
                    if !l.notified && l.ended(now) == Some("expired") {
                        l.notified = true;
                        expired.push(l.id.clone());
                    }
                }
                let changed = self.prune(now) || !expired.is_empty();
                Ok(json!({"expired":expired,"changed":changed}))
            }
            "delay" => {
                let next = self
                    .links
                    .iter()
                    .filter(|l| l.revoked_at.is_none())
                    .filter_map(|l| l.expires_at)
                    .filter(|t| *t > now)
                    .min();
                Ok(json!(next.map(|ms| {
                    ms.saturating_sub(now)
                        .saturating_add(50)
                        .min(i64::from(i32::MAX))
                })))
            }
            _ => Err("unknown guest action".into()),
        }
    }
}
fn open(target: &Target, p: &Value, previous: Option<&Target>) -> bool {
    let current = p["open"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect::<HashSet<_>>();
    target.floor_ids.iter().all(|id| {
        current.contains(id.as_str()) || previous.is_some_and(|t| t.floor_ids.contains(id))
    })
}
