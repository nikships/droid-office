//! Stateful Factory JSONL projection. One reader owns one bounded window.
//! Native cursors retain offsets and verified file identity between reads.
pub mod history;
mod pictures;
mod privacy;
pub mod reader;
mod records;
mod workspace;
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use privacy::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    io::{BufRead, BufReader, Read},
};

type Reply = Result<Value, String>;
fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn size(v: &Value) -> usize {
    v.to_string().len()
}
fn stamp(row: &Value) -> Option<i64> {
    let time = time::OffsetDateTime::parse(
        row["timestamp"].as_str()?,
        &time::format_description::well_known::Rfc3339,
    )
    .ok()?;
    Some((time.unix_timestamp_nanos() / 1_000_000) as i64)
}
fn parts(msg: &Value) -> Vec<&str> {
    if let Some(s) = msg["content"].as_str() {
        return vec![s];
    }
    list(&msg["content"])
        .iter()
        .take(1024)
        .filter(|item| item["type"] == "text")
        .map(|item| text(item, "text"))
        .collect()
}
fn timed(mut v: Value, at: Option<i64>) -> Value {
    if let Some(t) = at {
        v["at"] = json!(t);
    }
    v
}

pub struct Thread {
    entries: VecDeque<Value>,
    tools: HashMap<String, u64>,
    seq: u64,
    before: u64,
    dropped: bool,
    bytes: usize,
    max_entries: usize,
    max_bytes: usize,
    label: Option<String>,
    label_limit: usize,
    since: i64,
    last: Option<i64>,
    blocked: Option<String>,
    drops: bool,
    prompts: Vec<Value>,
    synthetic: HashMap<String, u64>,
}
impl Thread {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            entries: VecDeque::new(),
            tools: HashMap::new(),
            seq: 0,
            before: init["before"].as_u64().unwrap_or(u64::MAX),
            dropped: false,
            bytes: 0,
            max_entries: init["entries"].as_u64().unwrap_or(1000) as usize,
            max_bytes: init["bytes"].as_u64().unwrap_or(2 * 1024 * 1024) as usize,
            label: (init["textOnly"] == true).then(String::new),
            label_limit: init["labelLimit"].as_u64().unwrap_or(24000) as usize,
            since: init["since"].as_i64().unwrap_or_default(),
            last: None,
            blocked: None,
            drops: init["drops"] == true,
            prompts: vec![],
            synthetic: HashMap::new(),
        })
    }
    fn trim(&mut self) {
        while self.entries.len() > self.max_entries || self.bytes > self.max_bytes {
            let Some(entry) = self.entries.pop_front() else {
                break;
            };
            self.bytes -= size(&entry);
            if entry["kind"] == "tool" {
                self.tools.remove(text(&entry, "id"));
            }
            self.dropped = true;
        }
    }
    fn add(&mut self, mut value: Value, at: Option<i64>) {
        let seq = self.seq;
        self.seq += 1;
        if seq >= self.before {
            return;
        }
        value = timed(value, at);
        value["seq"] = json!(seq);
        if value["kind"] == "tool" {
            self.tools.insert(text(&value, "id").to_owned(), seq);
        }
        self.bytes += size(&value);
        self.entries.push_back(value);
        self.trim();
    }
    fn index(&self, seq: u64) -> Option<usize> {
        let n = seq.checked_sub(self.entries.front()?["seq"].as_u64()?)? as usize;
        self.entries.get(n).filter(|e| e["seq"] == seq).map(|_| n)
    }
    fn edit(&mut self, index: usize, change: impl FnOnce(&mut Value)) {
        let e = &mut self.entries[index];
        self.bytes -= size(e);
        change(e);
        self.bytes += size(e);
    }
    fn page(&self, before: u64) -> Value {
        let end = self
            .entries
            .partition_point(|e| e["seq"].as_u64().unwrap_or_default() < before);
        let mut start = end;
        let mut bytes = 2;
        for e in self.entries.range(..end).rev().take(500) {
            bytes += size(e) + usize::from(start < end);
            if bytes > 900000 && start < end {
                break;
            }
            start -= 1;
        }
        json!({"start":start,"end":end,"hasMore":start>0||(self.dropped&&before>0)})
    }
    fn narration(&mut self, row: &Value) -> Value {
        if !visible(row) {
            return Value::Null;
        }
        let msg = &row["message"];
        let at = stamp(row);
        if at.unwrap_or_default() < self.since {
            return Value::Null;
        }
        let owner = msg["role"] == "user";
        let body = parts(msg)
            .into_iter()
            .map(|s| clean(s, FIELD, owner))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        let body = clean(&body, FIELD, false);
        if body.is_empty() || owner && office(&body) {
            return Value::Null;
        }
        let mut id = clean(text(row, "id"), 160, false);
        if id.is_empty() {
            let data = json!([row["seq"], row["parentId"], at, msg["role"], body]);
            let hash = URL_SAFE_NO_PAD.encode(Sha256::digest(data.to_string()));
            let n = self.synthetic.entry(hash.clone()).or_default();
            *n += 1;
            id = format!("record:{hash}:{n}");
        }
        timed(json!({"id":id,"role":msg["role"],"text":body}), at)
    }
    fn oversized(&mut self) {
        self.add(json!({"id":format!("oversized:{}",self.seq),"role":"system","kind":"notice","text":"A conversation record was too large to display."}),None);
    }
    fn snapshot(&self) -> Value {
        json!({"entries":self.entries,"dropped":self.dropped,"bytes":self.bytes,"tools":{"size":self.tools.len()},"text":self.label.as_deref().unwrap_or_default()})
    }
    pub fn call_bytes(
        &mut self,
        action: &str,
        p: Value,
        data: &[u8],
    ) -> Result<(Value, Vec<u8>), String> {
        let result = match action {
            "workspaceImage" => return crate::building::workspace::image(&p),
            "image" => reader::Source::new(&p).and_then(|s| s.image(text(&p, "id"))),
            "imageAt" => pictures::image(&p["row"], &p["address"]),
            "picture" => Some((
                json!(crate::images::format::picture(data).map(|v| v.0)),
                vec![],
            )),
            "size" => Some((
                pictures::size(text(&p, "type"), data).unwrap_or_default(),
                vec![],
            )),
            _ => return Err("unknown thread operation".into()),
        };
        Ok(result.unwrap_or_default())
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        Ok(match action {
            "settings" => reader::settings(&p),
            "live" => reader::live(&p).unwrap_or_default(),
            "address" => pictures::address(text(&p, "id")).unwrap_or_default(),
            "reference" => pictures::reference(&p["value"], text(&p, "at")).unwrap_or_default(),
            "prompts" => {
                pictures::prompts(text(&p, "text"), std::path::Path::new(text(&p, "drops")))
                    .unwrap_or_default()
            }
            "paths" | "pathsSync" => reader::Source::new(&p)
                .map(|s| s.paths(&p, action == "paths"))
                .unwrap_or_default(),
            "child" => reader::Source::new(&p)
                .and_then(|s| s.child(&p))
                .unwrap_or_default(),
            "head" => {
                let mut head = json!({});
                if p["type"] == "session_start" {
                    for (src, key) in [
                        ("callingSessionId", "calling"),
                        ("callingToolUseId", "tool"),
                    ] {
                        let name = clean(text(&p, src), 160, false);
                        if !name.is_empty() {
                            head[key] = json!(name);
                        }
                    }
                }
                head
            }
            "rewind" => rewind(&p).unwrap_or_default(),
            _ => return Err("unknown thread operation".into()),
        })
    }
}

fn rewind(p: &Value) -> Option<Value> {
    let entry = text(p, "id");
    if entry.encode_utf16().count() > 170 {
        return None;
    }
    let (id, suffix) = entry.rsplit_once(':')?;
    let file = reader::Source::new(p)?.handle()?;
    let mut found = None;
    let mut file = BufReader::new(file);
    let mut raw = vec![];
    loop {
        raw.clear();
        if file
            .by_ref()
            .take(reader::LINE as u64 + 1)
            .read_until(b'\n', &mut raw)
            .ok()?
            == 0
        {
            break;
        }
        if raw.last() != Some(&b'\n') {
            file.skip_until(b'\n').ok()?;
            continue;
        }
        let Ok(line) = std::str::from_utf8(&raw) else {
            continue;
        };
        if !line.contains(id) {
            continue;
        }
        let Ok(row) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if row["type"] != "message" || clean(text(&row, "id"), 160, false) != id {
            continue;
        }
        let msg = &row["message"];
        if !visible(&row) || msg["role"] != "user" || found.is_some() {
            return None;
        }
        if suffix == "text" {
            msg["content"].as_str()?;
        } else if list(&msg["content"]).get(suffix.parse::<usize>().ok()?)?["type"] != "text" {
            return None;
        }
        let full = clean(&content(&msg["content"]), FIELD, true);
        let preview = clean(&full, 1000, false)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let n = row["seq"].as_u64()?;
        if preview.is_empty() || n > 9007199254740991 {
            return None;
        }
        found = Some(json!({"number":n+1,"preview":preview,"text":full}));
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn internal_messages_and_tool_credentials_stay_private() {
        assert_eq!(
            clean("a<system-reminder>hidden</system-reminder>b", FIELD, true),
            "ab"
        );
        assert_eq!(
            clean(
                "user &lt;system-notification&gt;private&lt;/system-notification&gt;",
                FIELD,
                true
            ),
            "user"
        );
        assert_eq!(
            clean("safe<system-notification>truncated", FIELD, false),
            "safe"
        );
        let input = json!({"script":{"system_prompt":"private","visible":"yes"},"signature":"private","encryptedContent":"private","userMessageSource":"private"});
        let output = pretty(Some(&input));
        assert!(!output.contains("private"));
        assert!(output.contains("yes"));
        let mut projection = Thread::new(json!({})).unwrap();
        let hidden = json!({"type":"message","visibility":"model_only","message":{"role":"user","content":"private"}});
        projection.record(&hidden, &Value::Null);
        assert!(projection.entries.is_empty() && projection.narration(&hidden).is_null());
    }
    #[test]
    fn sequence_and_tool_indexes_stay_bounded() {
        let mut t = Thread::new(json!({"entries":2})).unwrap();
        for n in 0..5 {
            t.add(json!({"id":n.to_string(),"kind":"tool"}), None);
        }
        assert_eq!(t.entries.len(), 2);
        assert_eq!(t.tools.len(), 2);
        assert_eq!(t.index(3), Some(0));
        assert_eq!(t.page(4), json!({"start":0,"end":1,"hasMore":true}));
    }
}
