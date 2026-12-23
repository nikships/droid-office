//! Resolve references, enforce card limits and verify a file's identity on
//! the open descriptor before moving its contents to the caller.
use super::*;

pub(super) fn bytes(n: u64) -> String {
    for (unit, name) in [(1024 * 1024, "MB"), (1024, "KB")] {
        if n >= unit {
            return format!("{} {name}", (n as f64 * 10.0 / unit as f64).round() / 10.0);
        }
    }
    format!("{n} bytes")
}

fn check(p: &Value) -> Result<(PathBuf, fs::Metadata), String> {
    let file = path(p, "file")?;
    let limit = p["limit"].as_u64().ok_or("Missing asset limit")?;
    let real = file.canonicalize().map_err(|_| "not found")?;
    let meta = real.metadata().map_err(|_| "not found")?;
    if !meta.is_file() {
        return Err("not a file".into());
    }
    if let Some(root) = p["root"].as_str() {
        let base = Path::new(root).canonicalize().map_err(|_| "not found")?;
        if !real.starts_with(&base) {
            return Err("a link to a file outside the folder".into());
        }
    }
    if meta.len() > limit {
        return Err(format!(
            "{}, over the {} limit per {}",
            bytes(meta.len()),
            bytes(limit),
            text(p, "what")?
        ));
    }
    Ok((real, meta))
}
fn package(root: &Path, limit: usize) -> io::Result<Vec<String>> {
    // Use an explicit stack so arbitrarily deep inputs cannot overflow the stack.
    let mut todo = vec![PathBuf::new()];
    let mut files = Vec::new();
    let base = root.canonicalize()?;
    while let Some(relative) = todo.pop() {
        let file = base.join(&relative);
        let kind = file.symlink_metadata()?.file_type();
        if kind.is_dir() {
            for name in names(&file)?.into_iter().rev() {
                if !name.starts_with('.') && name != "node_modules" {
                    todo.push(relative.join(name));
                }
            }
        } else if kind.is_file() || kind.is_symlink() {
            if kind.is_symlink() && file.is_dir() {
                continue;
            }
            files.push(
                relative
                    .to_string_lossy()
                    .replace(std::path::MAIN_SEPARATOR, "/"),
            );
            // Include the first overflow entry to name it in the load error.
            if files.len() > limit {
                break;
            }
        }
    }
    Ok(files)
}
fn mime(name: &str) -> &'static str {
    match Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "mjs" => "text/javascript; charset=utf-8",
        "cjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "map" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "markdown" => "text/markdown; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        "xml" => "application/xml",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "mp4" => "video/mp4",
        "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "pdf" => "application/pdf",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        _ => "application/octet-stream",
    }
}

use serde_json::Map;
use std::{
    collections::{HashMap, VecDeque},
    io::Read,
};
const HTML: u64 = 2 * 1024 * 1024;
pub(super) const LIMIT: u64 = 100 * 1024 * 1024;
const COUNT: usize = 500;

pub(super) fn read(p: &Value) -> Result<Vec<u8>, String> {
    let (real, info) = check(p)?;
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut file = options.open(real).map_err(err)?;
    let meta = file.metadata().map_err(err)?;
    let changed = "The asset changed while it was being loaded";
    if !meta.is_file() || meta.len() > LIMIT || info.len() != meta.len() {
        return Err(changed.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if info.ino() != meta.ino() || info.dev() != meta.dev() {
            return Err(changed.into());
        }
    }
    let mut out = vec![0; meta.len() as usize];
    file.read_exact(&mut out).map_err(|_| changed)?;
    Ok(out)
}
fn plain(rel: &str) -> bool {
    rel != "__proto__"
        && rel.encode_utf16().count() <= 512
        && !rel.contains('\\')
        && !rel.bytes().any(|b| b < 32)
        && !pattern!(r"^[a-zA-Z]:").is_match(rel)
        && rel.split('/').all(|s| !matches!(s, "" | "." | ".."))
}
fn decode(input: &str) -> Option<String> {
    let mut it = input.bytes();
    let mut out = Vec::new();
    while let Some(b) = it.next() {
        if b == b'%' {
            let hi = char::from(it.next()?).to_digit(16)?;
            let lo = char::from(it.next()?).to_digit(16)?;
            out.push((hi * 16 + lo) as u8);
        } else {
            out.push(b)
        }
    }
    String::from_utf8(out).ok()
}
fn relative(cur: &str, raw: &str, outside: &'static str) -> Result<Option<String>, &'static str> {
    let raw = raw.trim();
    if raw.starts_with("//") || pattern!(r"^[a-zA-Z][a-zA-Z0-9+.\-]*:|\$\{|\{\{|<%").is_match(raw) {
        return Ok(None);
    }
    let bare = raw.split(['?', '#']).next().unwrap_or_default();
    if bare.is_empty() {
        return Ok(None);
    }
    if bare.starts_with('/') {
        return Err("starts at the site root; write it relative to the page");
    }
    let mut local = decode(bare).unwrap_or_else(|| bare.to_string());
    if cfg!(windows) {
        local = local.replace('\\', "/")
    }
    if local.starts_with('/') {
        return Err(outside);
    }
    let mut parts: Vec<_> = cur.split('/').collect();
    parts.pop();
    for part in local.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop().ok_or(outside)?;
            }
            s => parts.push(s),
        }
    }
    let rel = parts.join("/");
    if rel.is_empty() || rel.starts_with("..") {
        return Err(outside);
    }
    Ok(Some(rel))
}
struct Collection<'a> {
    root: &'a Path,
    real: PathBuf,
    files: Map<String, Value>,
    blobs: &'a mut HashMap<String, Vec<u8>>,
    read: Vec<PathBuf>,
    missing: Map<String, Value>,
    watch: Vec<PathBuf>,
    total: u64,
}
impl Collection<'_> {
    fn add(&mut self, rel: &str, page: bool, loose: bool) -> Result<(), String> {
        if self.files.contains_key(rel) {
            return Ok(());
        }
        if !plain(rel) {
            return Err("its path is not a plain relative path inside the folder".into());
        }
        let file = self.root.join(rel);
        let mut request = json!({"file":file,"what":"file","limit":if page{HTML}else{LIMIT}});
        if !loose {
            request["root"] = json!(self.real)
        }
        let body = read(&request)?;
        if self.files.len() >= COUNT {
            return Err(format!("over the {COUNT} files a card holds"));
        }
        let hash = format!("{:x}", Sha256::digest(&body));
        let size = body.len() as u64;
        if !self.blobs.contains_key(&hash) {
            if self.total + size > LIMIT {
                return Err(format!("over the {} a card holds", bytes(LIMIT)));
            }
            self.total += size;
            self.blobs.insert(hash.clone(), body);
        }
        self.files.insert(rel.into(),json!({"hash":hash,"size":size,"mime":if page{"text/html; charset=utf-8"}else{mime(rel)}}));
        self.read.push(file);
        Ok(())
    }
    fn refs(&self, rel: &str) -> Value {
        let f = &self.files[rel];
        let kind = match f["mime"].as_str() {
            Some("text/html; charset=utf-8") => "html",
            Some("text/css; charset=utf-8") => "css",
            _ => return Value::Null,
        };
        let data = &self.blobs[f["hash"].as_str().unwrap()];
        markup::refs(kind, &String::from_utf8_lossy(data))
    }
    fn miss(&mut self, raw: &str, reason: &str) {
        if self.missing.len() < COUNT && !self.missing.contains_key(raw) {
            let key = String::from_utf16_lossy(&raw.encode_utf16().take(2000).collect::<Vec<_>>());
            self.missing.insert(key, json!(reason));
        }
    }
    fn crawl(&mut self, entry: &str, kind: &str, p: &Value) {
        let folder = kind == "folder";
        let md = kind == "markdown";
        let outside = match kind {
            "folder" => "outside the package's folder",
            "markdown" => "outside the Markdown file's folder",
            _ => "outside the page's folder",
        };
        let mut queue: VecDeque<String> = if folder {
            self.files.keys().cloned().collect()
        } else {
            VecDeque::from([entry.into()])
        };
        let mut seen = HashSet::new();
        while let Some(cur) = queue.pop_front() {
            if !seen.insert(cur.clone()) {
                continue;
            }
            let refs = if md {
                p["refs"].clone()
            } else {
                self.refs(&cur)
            };
            for raw in refs
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                let rel = match relative(&cur, raw, outside) {
                    Ok(None) => continue,
                    Err(reason) => {
                        self.miss(raw, reason);
                        continue;
                    }
                    Ok(Some(rel)) => rel,
                };
                if folder {
                    if !self.files.contains_key(&rel) {
                        self.miss(raw, "not found in the folder")
                    }
                    continue;
                }
                if md && matches!(rel.as_str(), "index.html" | "document.md") {
                    continue;
                }
                if let Err(reason) = self.add(&rel, false, false) {
                    if plain(&rel) && self.watch.len() < COUNT {
                        let path = self.root.join(&rel);
                        if !self.watch.contains(&path) {
                            self.watch.push(path)
                        }
                    }
                    self.miss(raw, &reason)
                } else if !md {
                    queue.push_back(rel)
                }
            }
        }
    }
}
pub(super) fn load(
    kind: &str,
    p: &Value,
    blobs: &mut HashMap<String, Vec<u8>>,
) -> Result<Value, String> {
    blobs.clear();
    let root = path(p, "root")?;
    let entry = text(p, "entry")?;
    let mut draft = HashMap::new();
    let mut c = Collection {
        root,
        real: root.canonicalize().map_err(err)?,
        files: Map::new(),
        blobs: &mut draft,
        read: vec![],
        missing: Map::new(),
        watch: vec![],
        total: 0,
    };
    match kind {
        "folder" => {
            let dir = text(p, "dir")?;
            for rel in package(root, COUNT).map_err(err)? {
                if let Err(reason) = c.add(&rel, rel == entry, false)
                    && reason != "not a file"
                {
                    return Err(format!(
                        "{rel} in {dir} is {reason}. Make the folder smaller, or push one page with --file."
                    ));
                }
            }
            if !c.files.contains_key(entry) {
                return Err(format!("{dir} has no {entry}; name its page with --entry"));
            }
        }
        "page" => c.add(entry, true, true)?,
        _ => {}
    }
    c.crawl(entry, kind, p);
    let mut out = json!({"root":root,"files":c.read,"content":{"entry":entry,"files":c.files}});
    if !c.watch.is_empty() {
        out["watch"] = json!(c.watch)
    }
    if !c.missing.is_empty() {
        out["content"]["missing"] = Value::Array(
            c.missing
                .into_iter()
                .map(|(key, value)| json!({"ref":key,"reason":value}))
                .collect(),
        )
    }
    *blobs = draft;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decodes_in_folder_and_rejects_escaped_references() {
        assert_eq!(
            relative("styles/main.css", "../a%20b.png?foo=1", "outside"),
            Ok(Some("a b.png".into()))
        );
        for r in ["%2E%2E/%2e%2e/secret", "%2fetc/passwd"] {
            assert_eq!(relative("styles/main.css", r, "outside"), Err("outside"));
        }
        assert_eq!(
            relative("index.html", "https://example.com/", "outside"),
            Ok(None)
        );
        assert!(!plain("C:/secret"));
        assert!(!plain("foo/../secret"));
        assert!(!plain("__proto__"));
    }
    #[test]
    fn crawl_cycles_deduplicate_and_report_missing() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::write(root.join("page.html"),r#"<link rel="stylesheet" href="style.css"><img src="other%20name.svg"><img src="missing.png">"#).unwrap();
        fs::write(
            root.join("style.css"),
            r#"@import "style.css";body{background:url(picture.svg)}"#,
        )
        .unwrap();
        fs::write(root.join("picture.svg"), "same bytes").unwrap();
        fs::write(root.join("other name.svg"), "same bytes").unwrap();
        let mut blobs = HashMap::new();
        let result = load(
            "page",
            &json!({"root":root,"entry":"page.html"}),
            &mut blobs,
        )
        .unwrap();
        assert_eq!(result["content"]["files"].as_object().unwrap().len(), 4);
        assert_eq!(blobs.len(), 3);
        assert_eq!(result["watch"], json!([root.join("missing.png")]));
        assert_eq!(result["content"]["missing"][0]["ref"], "missing.png");
    }
    #[cfg(unix)]
    #[test]
    fn disallow_redirect_and_drop_partial_blobs() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("card");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("index.html"), r#"<img src="leak.png">"#).unwrap();
        let outside = temp.path().join("private");
        fs::write(&outside, "secret").unwrap();
        symlink(outside, root.join("leak.png")).unwrap();
        let mut blobs = HashMap::new();
        let p = json!({"root":root,"dir":"card","entry":"index.html"});
        let page = load("page", &p, &mut blobs).unwrap();
        assert_eq!(
            page["content"]["missing"][0]["reason"],
            "a link to a file outside the folder"
        );
        assert_eq!(blobs.len(), 1);
        assert!(load("folder", &p, &mut blobs).is_err());
        assert!(blobs.is_empty());
    }
}
