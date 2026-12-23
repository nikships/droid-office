//! Office image persistence, worker report privacy and web image fetch policy.
use base64::{Engine, engine::general_purpose::STANDARD_NO_PAD};
use serde_json::{Value, json};
use std::path::PathBuf;
pub(crate) mod format;
mod proxy;
mod store;

pub struct Images {
    dir: Option<PathBuf>,
    max_count: usize,
    max_bytes: u64,
    limit: u64,
    max_images: usize,
    proxy: proxy::Proxy,
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn valid_id(id: &str) -> bool {
    id.len() == 16
        && id
            .bytes()
            .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
}
fn decode_upload(data: &[u8], fallback: &Value) -> (Value, Vec<u8>) {
    let bad = |message: &str| {
        (
            json!({"ok":false,"status":400,"error":message,"code":"bad_argument"}),
            vec![],
        )
    };
    let Ok(v) = serde_json::from_slice::<Value>(data) else {
        return bad("Invalid JSON upload body.");
    };
    if !v.is_object() {
        return bad("JSON upload expects an object with base64 \"data\" (and optional \"name\").");
    }
    let s = text(&v["data"]).trim();
    if s.is_empty() {
        return bad("JSON upload requires a non-empty base64 \"data\" string.");
    }
    let source = if s.starts_with("data:") {
        s.split_once(',').map_or(s, |(_, body)| body)
    } else {
        s
    };
    let compact: String = source.chars().filter(|c| !c.is_whitespace()).collect();
    let encoded = compact.trim_end_matches('=');
    if !encoded.is_empty()
        && compact.len() % 4 != 1
        && compact.len() - encoded.len() <= 2
        && let Ok(body) = STANDARD_NO_PAD.decode(encoded)
    {
        let name = if v["name"].is_string() {
            &v["name"]
        } else {
            fallback
        };
        return (json!({"ok":true,"name":name}), body);
    }
    bad("Invalid base64 image data.")
}
fn mentioned(id: &str, source: &str) -> bool {
    let word = |ch: char| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_';
    !id.is_empty()
        && source.match_indices(id).any(|(pos, _)| {
            !source[..pos].chars().next_back().is_some_and(word)
                && !source[pos + id.len()..].chars().next().is_some_and(word)
        })
}
fn route(path: &str) -> Value {
    if matches!(path, "/office/images" | "/office/images/") {
        return json!({"kind":"collection"});
    }
    let Some(tail) = path.strip_prefix("/office/images/") else {
        return Value::Null;
    };
    if tail.len() <= 48 {
        let mut id = String::new();
        let mut iter = tail.chars();
        while let Some(c) = iter.next() {
            if c == '%' {
                let Some(high) = iter.next().and_then(|h| h.to_digit(16)) else {
                    return json!({"kind":"invalid_item"});
                };
                let Some(low) = iter.next().and_then(|h| h.to_digit(16)) else {
                    return json!({"kind":"invalid_item"});
                };
                id.push((high * 16 + low) as u8 as char)
            } else {
                id.push(c)
            }
        }
        if valid_id(&id) {
            return json!({"kind":"item","id":id});
        }
    }
    json!({"kind":"invalid_item"})
}
impl Images {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            dir: init["dataDir"]
                .as_str()
                .map(|s| PathBuf::from(s).join("images")),
            max_count: init["maxCount"].as_u64().unwrap_or(500) as usize,
            max_bytes: init["maxBytes"].as_u64().unwrap_or(512 * 1024 * 1024),
            limit: init["limit"].as_u64().unwrap_or(25 * 1024 * 1024),
            max_images: init["maxImages"].as_u64().unwrap_or(10) as usize,
            proxy: proxy::Proxy::default(),
        })
    }
    fn restore(&self, p: &Value) -> Value {
        let mut out = vec![];
        for v in p.as_array().into_iter().flatten().take(self.max_images) {
            let name = text(&v["name"]);
            if !valid_id(text(&v["id"]))
                || name.is_empty()
                || name.encode_utf16().count() > 256
                || !matches!(
                    text(&v["mimeType"]),
                    "image/jpeg" | "image/png" | "image/gif" | "image/webp"
                )
                || !v["bytes"]
                    .as_u64()
                    .is_some_and(|n| n > 0 && n <= self.limit)
            {
                continue;
            }
            let mut meta =
                json!({"id":v["id"],"name":name,"mimeType":v["mimeType"],"bytes":v["bytes"]});
            for key in ["width", "height"] {
                if v[key]
                    .as_u64()
                    .is_some_and(|n| n > 0 && n <= 9_007_199_254_740_991)
                {
                    meta[key] = v[key].clone()
                }
            }
            for (key, max) in [("cardId", 64), ("ref", 256)] {
                if v[key]
                    .as_str()
                    .is_some_and(|s| s.encode_utf16().count() <= max)
                {
                    meta[key] = v[key].clone()
                }
            }
            if matches!(
                text(&v["kind"]),
                "attachment" | "content" | "picture" | "render" | "thread"
            ) {
                meta["kind"] = v["kind"].clone()
            }
            out.push(meta)
        }
        if out.is_empty() {
            Value::Null
        } else {
            Value::Array(out)
        }
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            "route" => route(text(&p)),
            "restore" => self.restore(&p),
            "ingest" => self
                .ingest(&p)
                .unwrap_or_else(|error| json!({"ok":false,"error":error})),
            "has" => json!(self.get(text(&p)).is_some()),
            "stored" => self
                .get(text(&p))
                .map(|(mut meta, _)| {
                    if let Some(obj) = meta.as_object_mut() {
                        obj.remove("file");
                        obj.remove("ext");
                    }
                    meta["kind"] = json!("attachment");
                    meta
                })
                .unwrap_or_default(),
            "mentions" => p["ids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|id| mentioned(text(id), text(&p["text"])))
                .cloned()
                .collect(),
            "headers" => self.proxy.headers(&p),
            _ => return Err(format!("Unknown image action {action}")),
        })
    }
    pub fn call_bytes(
        &mut self,
        action: &str,
        p: Value,
        data: &[u8],
    ) -> Result<(Value, Vec<u8>), String> {
        Ok(match action {
            "put" => (self.put(&p, data)?, vec![]),
            "get" => self.get(text(&p)).unwrap_or_default(),
            "decode" => decode_upload(data, &p["name"]),
            "lookup" => self.proxy.lookup(&p),
            "finish" => (self.proxy.finish(&p, data), vec![]),
            _ => return Err(format!("Unknown image byte action {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::Path};
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0123IHDR\0\0\0\x02\0\0\0\x03";

    #[test]
    fn stored_content_and_paths_must_match_the_id() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Images::new(json!({"dataDir":dir.path()})).unwrap();
        let (saved, _) = store
            .call_bytes("put", json!({"stem":"../other"}), PNG)
            .unwrap();
        let id = &saved["image"]["id"];
        let (meta, body) = store.call_bytes("get", id.clone(), &[]).unwrap();
        assert_eq!(body, PNG);
        let file = Path::new(text(&meta["file"]));
        assert_eq!(
            file,
            dir.path()
                .canonicalize()
                .unwrap()
                .join("images")
                .join(text(id))
                .join("image.png")
        );
        assert_eq!(meta["height"], 3);
        fs::write(file, b"GIF89aOTHER").unwrap();
        assert!(store.get(text(id)).is_none());
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            fs::remove_file(file).unwrap();
            let target = dir.path().join("outside");
            fs::write(&target, PNG).unwrap();
            symlink(&target, file).unwrap();
            assert!(store.get(text(id)).is_none());
            let folder = file.parent().unwrap();
            fs::remove_dir_all(folder).unwrap();
            symlink(dir.path(), folder).unwrap();
            assert!(store.call_bytes("put", json!({}), PNG).is_err());
            assert!(!dir.path().join("image.png").exists());
        }
    }
    #[test]
    fn worker_state_is_private_even_in_nested_worktrees() {
        let dir = tempfile::tempdir().unwrap();
        let store = Images::new(json!({"dataDir":dir.path()})).unwrap();
        for (relative, allowed) in [
            (".droid-office/worktrees/w/shot.png", true),
            (
                ".droid-office/worktrees/w/.droid-office/cards/w/shot.png",
                true,
            ),
            (
                ".droid-office/worktrees/w/.droid-office/cards/b/shot.png",
                false,
            ),
            (
                ".droid-office/private/.droid-office/cards/w/shot.png",
                false,
            ),
            (".git/proof.png", false),
            (".SSH/proof.png", false),
        ] {
            let path = dir.path().join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, PNG).unwrap();
            let req =
                json!({"item":relative,"path":path,"roots":[dir.path()],"worker":"w","card":"w"});
            assert_eq!(store.ingest(&req).is_ok(), allowed, "{relative}");
        }
    }
    #[test]
    fn proxy_rejects_credentials_and_non_images_before_caching() {
        let mut proxy = proxy::Proxy::default();
        for unsafe_url in [
            "file:///image.jpg",
            "https://user:password@host.invalid/image.png",
            "data:text/html,hello",
        ] {
            let (info, _) = proxy.lookup(&json!({"url":unsafe_url}));
            assert_eq!(info["status"], 400);
            assert!(!info.to_string().contains("password"));
        }
        assert_eq!(
            proxy.headers(&json!({"status":200,"type":"text/HTML;charset=utf8"}))["status"],
            415
        );
        assert_eq!(
            proxy.headers(&json!({"status":200,"length":15*1024*1024+1}))["status"],
            413
        );
        let query = json!({"url":"https://host.invalid/image","now":10});
        assert_eq!(proxy.finish(&query, b"<html>")["status"], 415);
        assert!(proxy.lookup(&query).1.is_empty());
        assert_eq!(proxy.finish(&query, PNG)["type"], "image/png");
        assert_eq!(proxy.lookup(&query).1, PNG);
        assert!(
            proxy
                .lookup(&json!({"url":query["url"],"now":30*60_000+10}))
                .1
                .is_empty()
        );
    }
    #[test]
    fn invalid_binary_uploads_and_truncated_metadata_are_safe() {
        for malformed in [
            b"null".as_slice(),
            br#"{"data":"!"}"#,
            br#"{"data":"abc="x"}"#,
            br#"{"data":"A"}"#,
        ] {
            assert_eq!(decode_upload(malformed, &Value::Null).0["status"], 400);
        }
        for mime in ["image/jpeg", "image/png", "image/webp", "image/gif"] {
            for i in 0..PNG.len() {
                let _ = format::dimensions(mime, &PNG[..i]);
            }
        }
    }
}
