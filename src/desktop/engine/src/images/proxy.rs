//! Public image fetch policy. The HTTP transport never receives credentials
//! from the request to the office, including cookies or authorization headers.
use super::text;
use serde_json::{Value, json};
use std::collections::VecDeque;
use url::Url;

const LIMIT: usize = 15 * 1024 * 1024;
const CACHE: usize = 96 * 1024 * 1024;
const AGE: i64 = 30 * 60_000;
const MAX_ENTRIES: usize = 4096;

struct Entry {
    url: String,
    mime: String,
    body: Vec<u8>,
    at: i64,
}
#[derive(Default)]
pub(super) struct Proxy {
    cache: VecDeque<Entry>,
    bytes: usize,
}

fn sniff(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(b"\x89PNG") {
        return Some("image/png");
    }
    if data.starts_with(&[255, 216, 255]) {
        return Some("image/jpeg");
    }
    if data.starts_with(b"GIF8") {
        return Some("image/gif");
    }
    if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        return Some("image/webp");
    }
    if matches!(data.get(4..12), Some(b"ftypavif" | b"ftypavis")) {
        return Some("image/avif");
    }
    if data.starts_with(b"BM") {
        return Some("image/bmp");
    }
    if data.starts_with(&[0, 0, 1, 0]) {
        return Some("image/x-icon");
    }
    let head = String::from_utf8_lossy(&data[..512.min(data.len())])
        .trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
        .to_ascii_lowercase();
    (head.starts_with("<svg") || (head.starts_with("<?xml") && head.contains("<svg")))
        .then_some("image/svg+xml")
}

fn link(raw: &str) -> Result<Url, &'static str> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("Give the link to an image");
    }
    if s.encode_utf16().count() > 2048 {
        return Err("That link is too long");
    }
    let url = Url::parse(s).map_err(|_| "That isn't a web link")?;
    if !matches!(url.scheme(), "https" | "http") {
        return Err("Only http and https links can be fetched");
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Image links must not include credentials");
    }
    Ok(url)
}
fn large() -> Value {
    json!({"status":413,"error":"That image is over 15 MB."})
}

impl Proxy {
    fn remove(&mut self, url: &str) -> Option<Entry> {
        let entry = self
            .cache
            .remove(self.cache.iter().position(|e| e.url == url)?)?;
        self.bytes -= entry.body.len();
        Some(entry)
    }
    fn add(&mut self, entry: Entry) {
        self.bytes += entry.body.len();
        self.cache.push_back(entry);
        while self.bytes > CACHE || self.cache.len() > MAX_ENTRIES {
            let Some(old) = self.cache.pop_front() else {
                break;
            };
            self.bytes -= old.body.len()
        }
    }
    pub(super) fn lookup(&mut self, p: &Value) -> (Value, Vec<u8>) {
        let url = match link(text(&p["url"])) {
            Ok(url) => url,
            Err(error) => return (json!({"status":400,"error":error}), vec![]),
        };
        let now = p["now"].as_i64().unwrap_or_default();
        if let Some(hit) = self.remove(url.as_str())
            && now - hit.at < AGE
        {
            let result = (json!({"type":hit.mime}), hit.body.clone());
            self.add(hit);
            return result;
        }
        let host = &url[url::Position::BeforeHost..url::Position::AfterPort];
        (
            json!({"url":url.as_str(),"host":host,"limit":LIMIT,"timeout":12000,"headers":{
                "accept":"image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5",
                "user-agent":"Mozilla/5.0 (compatible; droid-office; +https://github.com/nikships/droid-office)"
            }}),
            vec![],
        )
    }
    pub(super) fn headers(&self, p: &Value) -> Value {
        let host = text(&p["host"]);
        let status = p["status"].as_u64().unwrap_or_default();
        if !(200..300).contains(&status) {
            let reason = text(&p["statusText"]);
            return json!({"status":502,"error":format!("{host} answered {status} {reason}").trim_end()});
        }
        let mime = text(&p["type"])
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        if matches!(mime.as_str(), "text/html" | "application/xhtml+xml") {
            return json!({"status":415,"error":"That link is a web page, not an image."});
        }
        if p["length"].as_f64().is_some_and(|n| n > LIMIT as f64) {
            return large();
        }
        json!({"type":mime})
    }
    pub(super) fn finish(&mut self, p: &Value, data: &[u8]) -> Value {
        if data.len() > LIMIT || p["tooLarge"] == true {
            return large();
        }
        let declared = text(&p["type"]);
        let mime = if declared.starts_with("image/") {
            declared
        } else if let Some(m) = sniff(data) {
            m
        } else {
            let why = if declared.is_empty() {
                String::new()
            } else {
                format!(" (it's {declared})")
            };
            return json!({"status":415,"error":format!("That link isn't an image{why}")});
        };
        let url = text(&p["url"]);
        self.remove(url);
        self.add(Entry {
            url: url.to_owned(),
            mime: mime.to_owned(),
            at: p["now"].as_i64().unwrap_or_default(),
            body: data.to_vec(),
        });
        json!({"type":mime})
    }
}
