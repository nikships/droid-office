//! Card HTTP decisions, including range reads over composed pages. The host
//! supplies the SDK and handles the actual pinned blob or positioned read.
use super::*;
use std::fmt::Write as _;

pub(super) fn encode(raw: &str) -> String {
    let mut out = String::new();
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || b"/-_.!~*'()".contains(&b) {
            out.push(b as char)
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}
fn range(raw: &str, size: u64) -> Value {
    let Some(m) = pattern!(r"(?i)^\s*bytes\s*=\s*([0-9]*)\s*-\s*([0-9]*)\s*$").captures(raw) else {
        return Value::Null;
    };
    let parse = |s: &str| s.parse::<u64>().unwrap_or(u64::MAX);
    if m[1].is_empty() {
        if m[2].is_empty() {
            return Value::Null;
        }
        let suffix = parse(&m[2]);
        return if suffix == 0 || size == 0 {
            json!("unsatisfiable")
        } else {
            json!([size.saturating_sub(suffix), size - 1])
        };
    }
    let start = parse(&m[1]);
    let last = parse(&m[2]);
    if start >= size {
        json!("unsatisfiable")
    } else if last < start {
        Value::Null
    } else {
        json!([start, last.min(size - 1)])
    }
}
#[derive(Default)]
pub(super) struct Cards {
    headers: Value,
    sdk: String,
    markdown: String,
    version: String,
}
impl Cards {
    pub(super) fn new(p: &Value) -> Self {
        let get = |key: &str| p[key].as_str().unwrap_or_default();
        let sdk = get("sdk").to_owned();
        let markdown = if sdk.is_empty() {
            String::new()
        } else {
            format!("{sdk}{}", get("reader"))
        };
        Self {
            sdk,
            markdown,
            version: get("version").into(),
            headers: json!({
            "content-security-policy":format!("sandbox {}",get("sandbox")),
            "x-content-type-options":"nosniff",
            "referrer-policy":"no-referrer",
            "permissions-policy":"camera=(), microphone=(), display-capture=(), geolocation=(), clipboard-read=(), usb=(), serial=(), hid=(), bluetooth=(), payment=()",
            "access-control-allow-origin":"*",
            "cache-control":"no-cache"
            }),
        }
    }
    pub(super) fn inject(&self, raw: &[u8], p: &Value) -> Vec<u8> {
        let html = String::from_utf8_lossy(raw);
        let script = p["script"].as_str().unwrap_or(if p["markdown"] == true {
            &self.markdown
        } else {
            &self.sdk
        });
        let safe = pattern!(r"(?i)</script").replace_all(script, r"<\/script");
        let head = pattern!(r"(?i)<head\b[^>]*>").find(&html);
        let first = pattern!(r"(?i)<script\b").find(&html);
        let at = head
            .filter(|h| first.is_none_or(|s| s.start() > h.start()))
            .or_else(|| {
                pattern!(r"(?is)^[\s\u{feff}]*(?:<!--.*?-->[\s\u{feff}]*)*<!doctype[^>]*>")
                    .find(&html)
            })
            .map_or(0, |m| m.end());
        format!(
            "{}<script data-droid-office-whiteboard>{safe}</script>{}",
            &html[..at],
            &html[at..]
        )
        .into_bytes()
    }
    fn fail(&self, code: u16, body: &str) -> Value {
        let mut headers = self.headers.clone();
        headers["content-type"] = json!("text/plain; charset=utf-8");
        headers["cache-control"] = json!("no-store");
        if code == 405 {
            headers["allow"] = json!("GET, HEAD")
        }
        json!({"status":code,"body":body,"headers":headers})
    }
    fn plan(&self, p: &Value) -> Value {
        let opts = &p["opts"];
        if !matches!(opts["method"].as_str(), None | Some("" | "GET" | "HEAD")) {
            return self.fail(405, "GET or HEAD");
        }
        if p["content"] != true {
            return self.fail(404, "This card has no files");
        }
        let Some(hash) = p["file"]["hash"].as_str() else {
            return self.fail(404, "Not found");
        };
        let mime = p["file"]["mime"].as_str().unwrap_or_default();
        let page = p["page"] == true;
        let markdown = page && p["markdown"] == true;
        let mut tag = hash.chars().take(32).collect::<String>();
        if page {
            tag.push('-');
            tag.push_str(&self.version)
        }
        if markdown {
            tag.push_str("-md")
        }
        let etag = format!("\"{tag}\"");
        let mut headers = self.headers.clone();
        headers["content-type"] = json!(mime);
        headers["etag"] = json!(&etag);
        headers["accept-ranges"] = json!("bytes");
        if opts["ifNoneMatch"] == etag {
            return json!({"status":304,"headers":headers});
        }
        let compose = page && pattern!(r"(?i)^text/html\b").is_match(mime);
        let range = if opts["ifRange"].is_null() || opts["ifRange"] == etag {
            opts["range"].as_str().filter(|s| !s.is_empty())
        } else {
            None
        };
        json!({"headers":headers,"hash":hash,"head":opts["method"]=="HEAD","compose":compose,"markdown":markdown,"range":range})
    }
    fn response(&self, p: &Value) -> Value {
        let Some(size) = p["size"].as_u64() else {
            return self.fail(404, "Not found");
        };
        let plan = &p["plan"];
        let mut headers = plan["headers"].clone();
        let requested = range(plan["range"].as_str().unwrap_or_default(), size);
        let (status, start, len) = if requested.is_string() {
            headers["content-range"] = json!(format!("bytes */{size}"));
            (416, 0, 0)
        } else if let (Some(start), Some(last)) = (requested[0].as_u64(), requested[1].as_u64()) {
            headers["content-range"] = json!(format!("bytes {start}-{last}/{size}"));
            (206, start, last - start + 1)
        } else {
            (200, 0, size)
        };
        headers["content-length"] = json!(len.to_string());
        json!({"status":status,"headers":headers,"start":start,"length":if plan["head"]==true{0}else{len}})
    }
    pub(super) fn call(&self, action: &str, p: &Value) -> Result<Value, String> {
        Ok(match action {
            "encode" => json!(encode(p.as_str().unwrap_or_default())),
            "headers" => self.headers.clone(),
            "range" => range(
                p["header"].as_str().unwrap_or_default(),
                p["size"].as_u64().unwrap_or_default(),
            ),
            "plan" => self.plan(p),
            "response" => self.response(p),
            _ => return Err("Unknown card HTTP operation".into()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ranges_and_composition() {
        assert_eq!(range("bytes=-999999999999999999999999", 5), json!([0, 4]));
        assert_eq!(range("bytes=5-", 5), "unsatisfiable");
        assert_eq!(range("bytes=3-2", 5), Value::Null);
        let sdk = Cards::new(&json!({"sdk":"</ScRiPt>"}));
        let out =
            String::from_utf8(sdk.inject(b"<!DOCTYPE html><script>x</script><head>", &Value::Null))
                .unwrap();
        assert!(out.starts_with(
            r"<!DOCTYPE html><script data-droid-office-whiteboard><\/script></script><script>x"
        ));
    }
}
