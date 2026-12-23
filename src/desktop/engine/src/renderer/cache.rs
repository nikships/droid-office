//! Tile files are immutable within a generation. Publishing meta.json is the
//! final commit. An interrupted render leaves the previous generation usable.
use super::text;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

fn key(card: &str) -> String {
    format!("{:x}", Sha256::digest(card.as_bytes()))[..32].into()
}
fn root(p: &Value, create: bool) -> io::Result<PathBuf> {
    let dir = Path::new(text(&p["cacheDir"]));
    if dir.as_os_str().is_empty() {
        return Err(io::Error::other("Missing render cache"));
    }
    if create {
        fs::create_dir_all(dir)?
    }
    if !fs::symlink_metadata(dir)?.is_dir() {
        return Err(io::Error::other("Invalid cache directory"));
    }
    fs::canonicalize(dir)
}
fn folder(p: &Value, create: bool) -> io::Result<PathBuf> {
    let dir = root(p, create)?.join(key(text(&p["card"])));
    if create {
        fs::create_dir_all(&dir)?
    }
    if !fs::symlink_metadata(&dir)?.is_dir() {
        return Err(io::Error::other("Invalid card cache directory"));
    }
    Ok(dir)
}
fn read(dir: &Path, name: &str, limit: u64) -> Option<Vec<u8>> {
    if name.starts_with('.')
        || !name.ends_with(".png") && name != "meta.json"
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
    {
        return None;
    }
    let path = dir.join(name);
    let stat = fs::symlink_metadata(&path).ok()?;
    if !stat.is_file() || stat.len() > limit {
        return None;
    }
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = opts.read(true).open(&path).ok()?;
    if !file.metadata().ok()?.is_file() || fs::canonicalize(path).ok()?.parent() != Some(dir) {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= limit).then_some(bytes)
}
fn write(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    if !fs::symlink_metadata(dir)?.is_dir() {
        return Err(io::Error::other("Missing cache folder"));
    }
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(bytes)?;
    tmp.persist(dir.join(name))?;
    Ok(())
}
fn valid(meta: &Value, card: &str, max: usize) -> bool {
    let key = &meta["key"];
    let integer = |v: &Value| {
        v.as_i64()
            .is_some_and(|i| i.unsigned_abs() <= 9_007_199_254_740_991)
    };
    let positive = |v: &Value| integer(v) && v.as_u64().is_some_and(|n| n > 0);
    meta["v"] == 1
        && key["card"] == card
        && positive(&key["width"])
        && ["content", "state", "marks"]
            .iter()
            .all(|k| integer(&key[*k]))
        && integer(&meta["rev"])
        && meta["at"].is_number()
        && ["width", "height", "tileHeight"]
            .iter()
            .all(|k| positive(&meta[*k]))
        && meta["tileFiles"]
            .as_array()
            .is_some_and(|v| !v.is_empty() && v.len() <= max)
}

struct Draft {
    dir: PathBuf,
    meta: Value,
    tag: String,
}
pub(super) struct Cache {
    draft: Option<Draft>,
    max: usize,
}
impl Cache {
    pub(super) fn new(init: &Value) -> Self {
        Self {
            draft: None,
            max: init["maxTiles"].as_u64().unwrap_or(8) as usize,
        }
    }
    fn load(&self, p: &Value) -> Option<(Value, Vec<u8>)> {
        let dir = folder(p, false).ok()?;
        let mut m: Value =
            serde_json::from_slice(&read(&dir, "meta.json", 8 * 1024 * 1024)?).ok()?;
        if !valid(&m, text(&p["card"]), self.max) {
            return None;
        }
        let mut sizes = vec![];
        let mut body = vec![];
        let tiles = m["tileFiles"].as_array()?;
        let mut remaining = 512 * 1024 * 1024;
        for name in tiles.iter().chain(m.get("thumbFile")) {
            let mut bytes = read(&dir, name.as_str()?, remaining)?;
            remaining -= bytes.len() as u64;
            sizes.push(bytes.len());
            body.append(&mut bytes);
        }
        let count = tiles.len();
        let mut image = json!({});
        for field in [
            "key",
            "rev",
            "at",
            "width",
            "height",
            "tileHeight",
            "capped",
            "origin",
            "scale",
            "marks",
        ] {
            if let Some(v) = m.get_mut(field) {
                image[field] = v.take()
            }
        }
        Some((json!({"image":image,"sizes":sizes,"count":count}), body))
    }
    fn commit(&mut self) -> io::Result<()> {
        let draft = self
            .draft
            .take()
            .ok_or_else(|| io::Error::other("Missing render draft"))?;
        let meta = draft.meta;
        if !valid(&meta, text(&meta["key"]["card"]), self.max) {
            return Err(io::Error::other("Invalid render metadata"));
        }
        write(&draft.dir, "meta.json", &serde_json::to_vec(&meta)?)?;
        for file in fs::read_dir(&draft.dir)?.flatten() {
            let name = file.file_name();
            let Some(name) = name.to_str() else { continue };
            if (name.starts_with("tile-") || name.starts_with("thumb."))
                && name.ends_with(".png")
                && !name.ends_with(&format!(".{}.png", draft.tag))
            {
                let _ = fs::remove_file(file.path());
            }
        }
        Ok(())
    }
    pub(super) fn call(&mut self, op: &str, p: Value) -> Result<Value, String> {
        match op {
            "key" => return Ok(json!(key(text(&p)))),
            "delete" => {
                if let Ok(dir) = folder(&p, false) {
                    let _ = fs::remove_dir_all(dir);
                }
            }
            "prune" => {
                let keep: HashSet<_> = p["keep"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|id| key(text(id)))
                    .collect();
                if let Ok(entries) = root(&p, false).and_then(fs::read_dir) {
                    for entry in entries.flatten() {
                        let name = entry.file_name();
                        let Some(name) = name.to_str() else { continue };
                        if name.len() == 32
                            && name.bytes().all(|b| b.is_ascii_hexdigit())
                            && !keep.contains(name)
                        {
                            let _ = fs::remove_dir_all(entry.path());
                        }
                    }
                }
            }
            "begin" => {
                self.draft = None;
                let mut meta = p["image"].clone();
                if meta["key"]["card"] != p["card"] || !meta.is_object() {
                    return Err("Invalid render card".into());
                }
                let rev = meta["rev"].as_i64().ok_or("Missing revision")?;
                let tag = format!("{rev}-{:08x}", getrandom::u32().map_err(|e| e.to_string())?);
                meta["v"] = json!(1);
                meta["tileFiles"] = json!([]);
                meta.as_object_mut().unwrap().remove("thumbFile");
                self.draft = Some(Draft {
                    dir: folder(&p, true).map_err(|e| e.to_string())?,
                    meta,
                    tag,
                })
            }
            "commit" => self.commit().map_err(|e| e.to_string())?,
            _ => return Err(format!("Unknown cache action {op}")),
        }
        Ok(Value::Null)
    }
    pub(super) fn bytes(
        &mut self,
        action: &str,
        p: Value,
        data: &[u8],
    ) -> Result<(Value, Vec<u8>), String> {
        if action == "cache.read" {
            return Ok(self.load(&p).unwrap_or_default());
        }
        let draft = self.draft.as_mut().ok_or("Missing render draft")?;
        let names = draft.meta["tileFiles"]
            .as_array_mut()
            .ok_or("Missing tiles")?;
        let name = match action {
            "cache.tile" if names.len() < self.max => {
                format!("tile-{}.{}.png", names.len(), draft.tag)
            }
            "cache.thumb" => format!("thumb.{}.png", draft.tag),
            _ => return Err(format!("Invalid cache operation {action}")),
        };
        write(&draft.dir, &name, data).map_err(|e| e.to_string())?;
        if action == "cache.tile" {
            names.push(json!(name))
        } else {
            draft.meta["thumbFile"] = json!(name)
        }
        Ok((Value::Null, vec![]))
    }
}
