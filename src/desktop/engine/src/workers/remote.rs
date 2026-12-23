//! Remote identities, credentials, pending messages and in-memory receipt history.
//! The host validates persisted schema and webhook URLs at the boundary. All
//! public views below select known fields, never subtract secrets from a copy.
use super::{Value, json, rows, select, text, write_json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs, io,
    path::PathBuf,
};
use subtle::ConstantTimeEq;

const REVOKED: &str = "Remote worker was revoked";
const INBOX_MAX: usize = 500;
const TOUCH_MS: i64 = 60_000;
const MAX_KEYS: usize = 10;

fn random_hex<const N: usize>() -> Result<String, String> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| "Cannot generate remote credential")?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn label(p: &Value, what: &str) -> Result<String, String> {
    let label = text(&p["name"]).trim();
    if label.is_empty() || label.encode_utf16().count() > 60 {
        return Err(format!("Give the {what} a name of up to 60 characters"));
    }
    Ok(label.to_owned())
}
fn same_name(row: &Value, name: &str) -> bool {
    text(&row["name"]).to_lowercase() == name.to_lowercase()
}
fn key<'a>(row: &'a Value, name: &str) -> Option<&'a Value> {
    if name == "main" {
        Some(row)
    } else {
        rows(&row["keys"]).iter().find(|k| k["id"] == name)
    }
}

pub struct Remote {
    directory: PathBuf,
    records: Vec<Value>,
    reported: HashMap<String, Value>,
    deliveries: HashMap<String, Value>,
    history: HashMap<String, VecDeque<Value>>,
    changed: bool,
}

impl Remote {
    pub fn new(mut init: Value) -> Result<Self, String> {
        let records = init["records"]
            .as_array_mut()
            .map(std::mem::take)
            .ok_or("Expected remote records")?;
        let mut ids = HashSet::new();
        if records
            .iter()
            .any(|row| !row["id"].is_string() || !ids.insert(text(&row["id"])))
        {
            return Err("Duplicate remote worker identity".into());
        }
        Ok(Self {
            directory: PathBuf::from(text(&init["dataDir"])),
            records,
            reported: HashMap::new(),
            deliveries: HashMap::new(),
            history: HashMap::new(),
            changed: false,
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        self.changed = false;
        let result = self.apply(action, &p)?;
        Ok(json!({"changed":self.changed,"value":result}))
    }
    fn apply(&mut self, action: &str, p: &Value) -> Result<Value, String> {
        let id = text(&p["id"]);
        let key_id = text(&p["key"]);
        let pos = self.records.iter().position(|r| r["id"] == id);
        let row = pos.map(|i| &self.records[i]);
        Ok(match action {
            "list" => Value::Array(self.records.iter().map(|r| self.public(r)).collect()),
            "workers" => Value::Array(self.records.iter().map(|r| self.identity(r)).collect()),
            "identity" => row.map(|r| self.identity(r)).unwrap_or_default(),
            "isGrokBot" => json!(row.is_some_and(|r| r["grokBot"].is_object())),
            "hasGrokBots" => json!(self.records.iter().any(|r| r["grokBot"].is_object())),
            "webhook" => row.map(|r| r["grokBot"].clone()).unwrap_or_default(),
            "token" => row
                .and_then(|r| key(r, key_id))
                .map(|k| k["token"].clone())
                .unwrap_or_default(),
            "resolve" => self.resolve(text(&p["token"])),
            "lastUsedAt" => json!(row.and_then(|r| {
                std::iter::once(r)
                    .chain(rows(&r["keys"]))
                    .filter_map(|k| k["lastUsedAt"].as_i64())
                    .max()
            })),
            "delivery" => {
                if row.is_some() {
                    self.deliveries.insert(id.into(), p["delivery"].clone());
                    self.changed = true;
                }
                Value::Null
            }
            "report" => {
                pos.ok_or(REVOKED)?;
                let entry = self.reported.entry(id.into()).or_insert_with(|| json!({}));
                entry["status"] = p["status"].clone();
                if p["activity"].is_string() {
                    entry["activity"] = p["activity"].clone();
                }
                self.changed = true;
                Value::Null
            }
            "touch" => {
                let Some(current) = row.and_then(|r| key(r, key_id)) else {
                    return Ok(Value::Null);
                };
                let now = p["now"].as_i64().unwrap_or_default();
                if current["lastUsedAt"]
                    .as_i64()
                    .is_some_and(|last| (0..TOUCH_MS).contains(&now.saturating_sub(last)))
                {
                    return Ok(Value::Null);
                }
                let mut next = self.records.clone();
                let record = &mut next[pos.ok_or(REVOKED)?];
                if key_id == "main" {
                    record["lastUsedAt"] = json!(now);
                } else if let Some(named) = record["keys"]
                    .as_array_mut()
                    .and_then(|keys| keys.iter_mut().find(|k| k["id"] == key_id))
                {
                    named["lastUsedAt"] = json!(now);
                }
                // A failed last-used timestamp never invalidates a valid credential.
                let _ = self.commit(next);
                Value::Null
            }
            "add" => {
                let name = label(p, "bot")?;
                if self.records.iter().any(|r| same_name(r, &name)) {
                    return Err("A bot already has that name".into());
                }
                let token = random_hex::<32>()?;
                let mut record = json!({"name":name,"token":token,"id":format!("remote-{}",random_hex::<12>()?),"createdAt":p["now"],"inbox":[]});
                if p["grokBot"].is_object() {
                    record["grokBot"] = p["grokBot"].clone();
                }
                let worker = self.identity(&record);
                let mut next = self.records.clone();
                next.push(record);
                self.commit(next)?;
                json!({"worker":worker,"token":token})
            }
            "setGrokBot" => {
                let mut next = self.records.clone();
                let record = &mut next[pos.ok_or(REVOKED)?];
                if p["grokBot"].is_null() {
                    record.as_object_mut().ok_or(REVOKED)?.remove("grokBot");
                } else {
                    record["grokBot"] = p["grokBot"].clone();
                }
                self.commit(next)?;
                if p["grokBot"].is_null() {
                    self.deliveries.remove(id);
                }
                Value::Null
            }
            "rotate" => {
                let token = random_hex::<32>()?;
                let mut next = self.records.clone();
                let record = &mut next[pos.ok_or(REVOKED)?];
                record["token"] = json!(token);
                record.as_object_mut().ok_or(REVOKED)?.remove("lastUsedAt");
                self.commit(next)?;
                json!(token)
            }
            "remove" => {
                self.commit(
                    self.records
                        .iter()
                        .filter(|r| r["id"] != id)
                        .cloned()
                        .collect(),
                )?;
                self.deliveries.remove(id);
                self.reported.remove(id);
                self.history.remove(id);
                Value::Null
            }
            "addKey" => {
                let i = pos.ok_or(REVOKED)?;
                let name = label(p, "key")?;
                let mut keys = rows(&self.records[i]["keys"]).to_vec();
                if keys.len() >= MAX_KEYS {
                    return Err(format!(
                        "A bot has at most {MAX_KEYS} named keys; revoke one first"
                    ));
                }
                if keys.iter().any(|k| same_name(k, &name)) {
                    return Err("This bot already has a key with that name".into());
                }
                let mut key = json!({"id":format!("key-{}",random_hex::<8>()?),"name":name,"createdAt":p["now"]});
                let token = random_hex::<32>()?;
                let response = json!({"key":key,"token":token});
                key["token"] = json!(token);
                keys.push(key);
                let mut next = self.records.clone();
                next[i]["keys"] = Value::Array(keys);
                self.commit(next)?;
                response
            }
            "revokeKey" => {
                let error = "No such key for this bot";
                let mut next = self.records.clone();
                let keys = next[pos.ok_or(error)?]["keys"]
                    .as_array_mut()
                    .ok_or(error)?;
                let index = keys.iter().position(|k| k["id"] == key_id).ok_or(error)?;
                keys.remove(index);
                self.commit(next)?;
                Value::Null
            }
            "enqueue" => self.enqueue(pos, p)?,
            "inbox" => self.inbox(pos.ok_or(REVOKED)?, p)?,
            _ => return Err(format!("unknown remote worker action: {action}")),
        })
    }
    fn identity(&self, r: &Value) -> Value {
        let last = self.reported.get(text(&r["id"]));
        let status = last.and_then(|v| v["status"].as_str()).unwrap_or("offline");
        let activity =
            last.and_then(|v| v["activity"].as_str())
                .unwrap_or(if r["grokBot"].is_object() {
                    "Grok Bot, woken by webhook"
                } else {
                    "External bot, polls the MCP inbox"
                });
        json!({"id":r["id"],"kind":"agent","remote":true,"deskId":"","name":r["name"],"color":"#ad8dff","createdAt":r["createdAt"],"createdBy":"owner","status":status,"acked":true,"cols":100,"rows":30,"open":false,"activity":activity})
    }
    fn public(&self, r: &Value) -> Value {
        let fields = ["id", "name", "createdAt", "lastUsedAt"];
        let mut view = select(r, &fields);
        view["keys"] = Value::Array(
            rows(&r["keys"])
                .iter()
                .map(|k| select(k, &fields))
                .collect(),
        );
        view["unread"] = json!(rows(&r["inbox"]).len());
        if r["grokBot"].is_object() {
            let mut bot = json!({"webhookUrl":r["grokBot"]["webhookUrl"],"hasToken":!text(&r["grokBot"]["webhookToken"]).is_empty()});
            if let Some(delivery) = self.deliveries.get(text(&r["id"])) {
                bot["lastDelivery"] = delivery.clone();
            }
            view["grokBot"] = bot;
        }
        view
    }
    fn resolve(&self, token: &str) -> Value {
        let supplied = Sha256::digest(token);
        let mut found = Value::Null;
        for record in &self.records {
            for (i, k) in std::iter::once(record)
                .chain(rows(&record["keys"]))
                .enumerate()
            {
                let expected = Sha256::digest(text(&k["token"]));
                if bool::from(expected.ct_eq(&supplied)) && found.is_null() {
                    found = json!({"id":record["id"],"key":if i==0{"main"}else{text(&k["id"])}});
                }
            }
        }
        found
    }
    fn enqueue(&mut self, pos: Option<usize>, p: &Value) -> Result<Value, String> {
        let Some(i) = pos else {
            return Ok(json!({"error":REVOKED}));
        };
        let body = text(&p["text"]);
        if body.trim().is_empty() {
            return Ok(json!({"error":"Empty message"}));
        }
        if body.encode_utf16().count() > 24_000 {
            return Ok(json!({"error":"Remote message is too long"}));
        }
        if rows(&self.records[i]["inbox"]).len() >= INBOX_MAX {
            return Ok(
                json!({"error":"Remote inbox is full; the worker must acknowledge messages first"}),
            );
        }
        let mut msg = select(p, &["text", "images"]);
        msg["id"] = json!(random_hex::<12>()?);
        msg["at"] = p["now"].clone();
        if !text(&p["floor"]).is_empty() {
            msg["floor"] = p["floor"].clone();
        }
        let mut next = self.records.clone();
        next[i]["inbox"]
            .as_array_mut()
            .ok_or("Invalid inbox")?
            .push(msg.clone());
        self.commit(next)?;
        Ok(json!({"message":msg}))
    }
    fn inbox(&mut self, index: usize, p: &Value) -> Result<Value, String> {
        let id = text(&p["id"]);
        let ack: HashSet<_> = rows(&p["ack"]).iter().map(text).collect();
        if !ack.is_empty() {
            let mut removed = vec![];
            let mut next = self.records.clone();
            next[index]["inbox"]
                .as_array_mut()
                .ok_or("Invalid inbox")?
                .retain(|msg| {
                    if ack.contains(text(&msg["id"])) {
                        removed.push(msg.clone());
                        false
                    } else {
                        true
                    }
                });
            if !removed.is_empty() {
                self.commit(next)?;
                let history = self.history.entry(id.into()).or_default();
                for msg in removed {
                    history.retain(|m| m["id"] != msg["id"]);
                    history.push_back(msg);
                    if history.len() > INBOX_MAX {
                        history.pop_front();
                    }
                }
            }
        }
        let inbox = rows(&self.records[index]["inbox"]);
        let limit = p["limit"].as_u64().unwrap_or(50) as usize;
        if p["only"].is_null() {
            return Ok(
                json!({"messages":&inbox[..inbox.len().min(limit)],"remaining":inbox.len().saturating_sub(limit)}),
            );
        }
        let only: HashSet<_> = rows(&p["only"]).iter().map(text).collect();
        let mut matches = vec![];
        let mut unread = HashSet::new();
        for item in inbox {
            let item_id = text(&item["id"]);
            if only.contains(item_id) {
                unread.insert(item_id);
                let mut copy = item.clone();
                copy["acked"] = json!(false);
                matches.push(copy);
            }
        }
        if let Some(history) = self.history.get(id) {
            for item in history {
                let item_id = text(&item["id"]);
                if only.contains(item_id) && !unread.contains(item_id) {
                    let mut copy = item.clone();
                    copy["acked"] = json!(true);
                    matches.push(copy);
                }
            }
        }
        matches.sort_by(|a, b| {
            a["at"]
                .as_i64()
                .cmp(&b["at"].as_i64())
                .then_with(|| text(&a["id"]).cmp(text(&b["id"])))
        });
        matches.truncate(limit);
        let shown = matches.iter().filter(|m| m["acked"] == false).count();
        Ok(json!({"messages":matches,"remaining":unread.len().saturating_sub(shown)}))
    }
    fn commit(&mut self, next: Vec<Value>) -> Result<(), String> {
        self.write(&next)
            .map_err(|_| "Cannot persist remote workers")?;
        self.records = next;
        self.changed = true;
        Ok(())
    }
    fn write(&self, next: &[Value]) -> io::Result<()> {
        let mut dir = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            dir.mode(0o700);
        }
        dir.recursive(true).create(&self.directory)?;
        let main = self.directory.join("remote-workers.json");
        let side = self.directory.join("remote-grok-bots.json");
        let mut bots = json!({});
        for item in next {
            if item["grokBot"].is_object() {
                bots[text(&item["id"])] = item["grokBot"].clone();
            }
        }
        write_json(&main, &json!(next))?;
        let result = if bots.as_object().is_some_and(|map| map.is_empty()) {
            match fs::remove_file(&side) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
                other => other,
            }
        } else {
            write_json(&side, &bots)
        };
        if result.is_err() {
            // Keep disk and in-memory authorization consistent on a sidecar failure.
            let _ = write_json(&main, &json!(self.records));
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_rows_never_contain_credentials_and_rotation_leaves_named_keys_valid() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = Remote::new(json!({"dataDir":dir.path(),"records":[]})).unwrap();
        let added = r.apply("add", &json!({"name":"test","now":1})).unwrap();
        let id = &added["worker"]["id"];
        let named = r
            .apply("addKey", &json!({"name":"automation","id":id,"now":2}))
            .unwrap();
        let public = r.apply("list", &json!({})).unwrap().to_string();
        assert!(!public.contains(text(&added["token"])));
        assert!(!public.contains(text(&named["token"])));
        r.apply("rotate", &json!({"id":id})).unwrap();
        assert!(r.resolve(text(&added["token"])).is_null());
        assert_eq!(r.resolve(text(&named["token"]))["id"], *id);
    }
    #[test]
    fn failed_write_does_not_acknowledge_or_publish() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let mut r = Remote::new(
            json!({"dataDir":file.path(),"records":[{"id":"r","inbox":[{"id":"one"}]}]}),
        )
        .unwrap();
        assert!(r.apply("inbox", &json!({"id":"r","ack":["one"]})).is_err());
        assert!(r.history.is_empty());
        assert_eq!(r.records[0]["inbox"][0]["id"], "one");
    }
}
