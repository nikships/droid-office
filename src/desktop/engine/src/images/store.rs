//! Content-addressed images. Check file identity after opening, and verify
//! stored content against its address before returning any bytes or paths.
use super::{
    Images,
    format::{dimensions, picture},
    text, valid_id,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::SystemTime,
};

fn digest(body: &[u8]) -> String {
    format!("{:x}", Sha256::digest(body))[..16].into()
}
fn metadata(id: &str, name: &str, mime: &str, body: &[u8]) -> Value {
    let mut result = json!({"id":id,"name":name,"mimeType":mime,"bytes":body.len()});
    if let Some((w, h)) = dimensions(mime, body) {
        result["width"] = json!(w);
        result["height"] = json!(h);
    }
    result
}
fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name.len() <= 120
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
}

fn dir(path: &Path, create: bool) -> io::Result<()> {
    if create {
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.recursive(true).create(path)?;
    }
    if !fs::symlink_metadata(path)?.is_dir() {
        return Err(io::Error::other("Invalid image folder"));
    }
    Ok(())
}
fn open(path: &Path) -> io::Result<File> {
    let mut opts = OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    opts.read(true).open(path)
}
fn read(path: &Path, before: &Metadata, limit: u64) -> Option<Vec<u8>> {
    if !before.is_file() || before.len() == 0 || before.len() > limit {
        return None;
    }
    let file = open(path).ok()?;
    let after = file.metadata().ok()?;
    if !after.is_file() || after.len() == 0 || after.len() > limit {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if before.dev() != after.dev() || before.ino() != after.ino() {
            return None;
        }
    }
    if fs::canonicalize(path).ok()?.as_path() != path {
        return None;
    }
    let mut data = Vec::with_capacity(after.len() as usize);
    file.take(limit + 1).read_to_end(&mut data).ok()?;
    (!data.is_empty() && data.len() as u64 <= limit).then_some(data)
}

fn forbidden(path: &Path, worker: &str, card: &str) -> Option<String> {
    let parts: Vec<_> = path
        .iter()
        .map(|s| s.to_str().unwrap_or_default())
        .collect();
    for seg in &parts {
        if matches!(
            seg.to_ascii_lowercase().as_str(),
            ".git" | ".gnupg" | ".ssh" | ".aws"
        ) {
            return Some(format!("Refusing to read image inside {seg}."));
        }
    }
    let office = |p: &&str| p.eq_ignore_ascii_case(".droid-office");
    let mut tail = &parts[parts.iter().position(office)?..];
    loop {
        let next = tail[1..].iter().position(office).map(|i| i + 1);
        match (tail.get(1), next) {
            (Some(&"worktrees"), None) if tail.len() >= 3 => return None,
            (Some(&"worktrees"), Some(3)) => tail = &tail[3..],
            (Some(&"orchestrator"), Some(2)) => tail = &tail[2..],
            (Some(&"drops"), None) if tail.get(2) == Some(&worker) => return None,
            (Some(&"whiteboard"), None) if tail.get(2) == Some(&"blobs") => return None,
            (Some(&"cards"), None)
                if tail.len() >= 4 && !card.starts_with('.') && tail[2] == card =>
            {
                return None;
            }
            _ => return Some("Refusing to read internal .droid-office state files.".into()),
        }
    }
}

fn entry_size(path: &Path) -> io::Result<(SystemTime, u64)> {
    let info = fs::symlink_metadata(path)?;
    if !info.is_dir() {
        return Err(io::Error::other("Invalid image directory"));
    }
    let mut at = info.modified()?;
    let mut size = 0u64;
    for entry in fs::read_dir(path)? {
        let meta = fs::symlink_metadata(entry?.path())?;
        if meta.is_file() {
            at = at.max(meta.modified()?);
            size = size.saturating_add(meta.len())
        }
    }
    Ok((at, size))
}
impl Images {
    fn root(&self, create: bool) -> io::Result<PathBuf> {
        let base = self
            .dir
            .as_deref()
            .ok_or_else(|| io::Error::other("Image folder not configured"))?;
        dir(base, create)?;
        fs::canonicalize(base)
    }
    fn prune(&self, root: &Path, keep: &str) {
        let Ok(children) = fs::read_dir(root) else {
            return;
        };
        let mut entries = vec![];
        let mut total = 0u64;
        for child in children.flatten() {
            let id = child.file_name();
            let path = child.path();
            if valid_id(id.to_str().unwrap_or_default())
                && let Ok((at, bytes)) = entry_size(&path)
            {
                entries.push((at, path, bytes, id));
                total = total.saturating_add(bytes)
            }
        }
        entries.sort_by_key(|e| e.0);
        let mut count = entries.len();
        for (_, path, size, id) in entries {
            if count <= self.max_count && total <= self.max_bytes {
                break;
            }
            if id != keep && fs::remove_dir_all(path).is_ok() {
                total = total.saturating_sub(size);
                count -= 1
            }
        }
    }
    pub(super) fn get(&self, id: &str) -> Option<(Value, Vec<u8>)> {
        if !valid_id(id) {
            return None;
        }
        let entry = self.root(false).ok()?.join(id);
        dir(&entry, false).ok()?;
        for child in fs::read_dir(&entry).ok()?.flatten() {
            let name = child.file_name();
            let Some(name) = name
                .to_str()
                .filter(|s| safe_name(s) && !s.ends_with(".tmp"))
            else {
                continue;
            };
            let path = child.path();
            let Ok(stat) = fs::symlink_metadata(&path) else {
                continue;
            };
            let Some(data) = read(&path, &stat, self.limit) else {
                continue;
            };
            let Some((mime, ext)) = picture(&data) else {
                continue;
            };
            if digest(&data) != id {
                continue;
            }
            let mut info = metadata(id, name, mime, &data);
            info["file"] = json!(path);
            info["ext"] = json!(ext);
            return Some((info, data));
        }
        None
    }
    pub(super) fn put(&self, p: &Value, body: &[u8]) -> Result<Value, String> {
        if body.is_empty() {
            return Ok(
                json!({"ok":false,"status":400,"error":"Empty image upload.","code":"bad_argument"}),
            );
        }
        if body.len() as u64 > self.limit {
            return Ok(
                json!({"ok":false,"status":413,"error":format!("Image exceeds the {} MB limit.",self.limit>>20),"code":"too_large"}),
            );
        }
        let Some((mime, ext)) = picture(body) else {
            return Ok(
                json!({"ok":false,"status":415,"error":"Only PNG, JPEG, GIF and WebP images are supported.","code":"unsupported_media_type"}),
            );
        };
        let id = digest(body);
        let root = self.root(true).map_err(|e| e.to_string())?;
        let entry = root.join(&id);
        let stem = text(&p["stem"]);
        let mut name = format!("{}{ext}", if safe_name(stem) { stem } else { "image" });
        if let Some((prev, _)) = self.get(&id) {
            if stem.is_empty() {
                name = text(&prev["name"]).to_owned()
            }
            let now = SystemTime::now();
            for path in [Path::new(text(&prev["file"])), entry.as_path()] {
                let _ = open(path).and_then(|f| f.set_modified(now));
            }
        } else {
            dir(&entry, true).map_err(|e| e.to_string())?;
            let mut tmp = tempfile::NamedTempFile::new_in(&entry).map_err(|e| e.to_string())?;
            tmp.write_all(body).map_err(|e| e.to_string())?;
            tmp.persist(entry.join(&name)).map_err(|e| e.to_string())?;
            self.prune(&root, &id);
        }
        let mut image = metadata(&id, &name, mime, body);
        for field in ["cardId", "kind", "ref"] {
            if !text(&p[field]).is_empty() {
                image[field] = p[field].clone()
            }
        }
        Ok(json!({"ok":true,"image":image}))
    }
    pub(super) fn ingest(&self, p: &Value) -> Result<Value, String> {
        let item = text(&p["item"]);
        let path = Path::new(text(&p["path"]));
        let cannot = || format!("Cannot read image file: {item}");
        let stat = fs::metadata(path).map_err(|_| format!("Image file not found: {item}"))?;
        if !stat.is_file() {
            return Err(format!("Not a regular file: {item}"));
        }
        if stat.len() == 0 {
            return Err(format!("Image file is empty: {item}"));
        }
        if stat.len() > self.limit {
            return Err(format!(
                "Image file exceeds {} MB: {item}",
                self.limit >> 20
            ));
        }
        let roots = p["roots"].as_array().into_iter().flatten();
        let allowed = |target: &PathBuf| {
            roots
                .filter_map(|v| fs::canonicalize(v.as_str()?).ok())
                .any(|root| root.parent().is_some() && target.starts_with(root))
        };
        let Some(real) = fs::canonicalize(path).ok().filter(allowed) else {
            return Err(format!(
                "Image path must stay inside your working folder, floor repository, or the Office daemon's temp directory: {item}. \
                 On macOS, /tmp may be a different directory. Copy the image into a non-hidden folder such as artifacts/ in your working folder and retry with the new path."
            ));
        };
        if let Some(reason) = forbidden(&real, text(&p["worker"]), text(&p["card"])) {
            return Err(format!("{reason} ({item})"));
        }
        let bytes = read(&real, &stat, self.limit).ok_or_else(cannot)?;
        let result = self.put(&json!({"stem":p["stem"],"kind":"attachment"}), &bytes)?;
        if result["ok"] == true {
            Ok(result)
        } else {
            Err(format!("{} ({item})", text(&result["error"])))
        }
    }
}
