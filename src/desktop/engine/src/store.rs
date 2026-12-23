//! Durable Whiteboard state. Blob publication precedes the synced manifest;
//! epochs advance only after the manifest is atomically installed. Snapshot
//! leases guard live readers across asynchronous range reads and board edits.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};
mod checkout;
mod epochs;
mod files;

const MAX_BLOB: u64 = 100 * 1024 * 1024;
fn number(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn is_hash(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
fn io_err(e: impl ToString) -> String {
    e.to_string()
}
fn dir_sync(dir: &Path) {
    let _ = File::open(dir).and_then(|f| f.sync_all());
}
fn folder(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(path)?;
    if !fs::symlink_metadata(path)?.is_dir() {
        return Err(io::Error::other("Invalid whiteboard folder"));
    }
    Ok(())
}
fn size(dir: &Path, hash: &str) -> Option<u64> {
    if !is_hash(hash) || !fs::symlink_metadata(dir).ok()?.is_dir() {
        return None;
    }
    let stat = fs::symlink_metadata(dir.join(hash)).ok()?;
    (stat.is_file() && stat.len() <= MAX_BLOB).then_some(stat.len())
}
fn read(dir: &Path, hash: &str, range: Option<(u64, u64)>) -> Option<Vec<u8>> {
    let total = size(dir, hash)?;
    let (start, len) = range.unwrap_or((0, total));
    if len > MAX_BLOB || start.checked_add(len)? > total {
        return None;
    }
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut file = opts.read(true).open(dir.join(hash)).ok()?;
    let stat = file.metadata().ok()?;
    if !stat.is_file() || stat.len() != total {
        return None;
    }
    if start != 0 {
        file.seek(SeekFrom::Start(start)).ok()?;
    }
    let mut bytes = vec![0; len as usize];
    file.read_exact(&mut bytes).ok()?;
    Some(bytes)
}
fn write_blob(dir: &Path, hash: &str, data: &[u8]) -> Result<bool, String> {
    if !is_hash(hash) || data.len() as u64 > MAX_BLOB {
        return Err("Invalid whiteboard blob".into());
    }
    if size(dir, hash) == Some(data.len() as u64) {
        return Ok(false);
    }
    if !fs::symlink_metadata(dir).map_err(io_err)?.is_dir()
        || format!("{:x}", Sha256::digest(data)) != hash
    {
        return Err("Invalid whiteboard blob".into());
    }
    let mut temp = tempfile::Builder::new()
        .prefix(".blob-")
        .suffix(".tmp")
        .tempfile_in(dir)
        .map_err(io_err)?;
    temp.write_all(data).map_err(io_err)?;
    temp.as_file().sync_all().map_err(io_err)?;
    temp.persist(dir.join(hash)).map_err(io_err)?;
    Ok(true)
}
fn references(board: &Value) -> HashSet<String> {
    let mut keep = HashSet::new();
    for c in list(&board["cards"]) {
        for file in c["content"]["files"]
            .as_object()
            .into_iter()
            .flat_map(|m| m.values())
            .chain(list(&c["pictures"]).iter().map(|p| &p["file"]))
        {
            keep.insert(text(&file["hash"]).to_owned());
        }
    }
    keep
}
struct Lease {
    hashes: Vec<String>,
    until: Option<i64>,
}
struct Pending {
    record: Value,
    refs: HashSet<String>,
    file: tempfile::NamedTempFile,
}
struct Db {
    dir: PathBuf,
    blobs: PathBuf,
    key: epochs::Key,
    leases: HashMap<u64, Lease>,
    seq: u64,
    record: Value,
    refs: HashSet<String>,
    draft: Option<Pending>,
    wrote: bool,
    checkout: Option<checkout::Checkout>,
    ttl: i64,
    max: usize,
}
impl Db {
    fn load(init: &Value) -> Result<(Self, Value), String> {
        let dir = Path::new(text(&init["dir"]));
        if dir.as_os_str().is_empty() {
            return Err("Missing whiteboard path".into());
        }
        folder(dir).map_err(io_err)?;
        let dir = dir.canonicalize().map_err(io_err)?;
        let blobs = dir.join("blobs");
        folder(&blobs).map_err(io_err)?;
        let now = number(&init["now"]);
        let mut warnings = vec![];
        let key = epochs::Key::load(&dir, now, &mut warnings).map_err(io_err)?;
        let file = dir.join("board.json");
        let mut board = Value::Null;
        let mut record = json!({"epochs":{},"horizon":0});
        if let Ok(meta) = fs::symlink_metadata(&file) {
            if !meta.is_file() {
                return Err("Whiteboard manifest must be a regular file".into());
            }
            let bytes = fs::read(&file).map_err(io_err)?;
            match serde_json::from_slice::<Value>(&bytes) {
                Ok(mut saved)
                    if saved["v"] == 1
                        && saved["board"]["cards"].is_array()
                        && saved["record"]["epochs"].is_object() =>
                {
                    board = saved["board"].take();
                    record = saved["record"].take();
                }
                _ => {
                    let aside = dir.join(format!("board.json.unreadable-{now}"));
                    fs::rename(&file, &aside).map_err(io_err)?;
                    warnings.push(format!("droid-office: the Whiteboard in {} can't be read (not a Whiteboard file); it was moved to {} and the board starts empty",file.display(),aside.display()));
                }
            }
        }
        for root in [&dir, &blobs] {
            for item in fs::read_dir(root).map_err(io_err)?.flatten() {
                let name = item.file_name();
                let s = name.to_string_lossy();
                if s.ends_with(".tmp")
                    && (root == &blobs
                        || s == "board.json.tmp"
                        || s.starts_with(".board-")
                        || s.starts_with(".key-"))
                {
                    let _ = fs::remove_file(item.path());
                }
            }
        }
        let mut db = Self {
            dir,
            blobs,
            key,
            leases: HashMap::new(),
            seq: 0,
            record,
            refs: references(&board),
            draft: None,
            wrote: false,
            checkout: None,
            ttl: init["epochTtlMs"].as_i64().unwrap_or(14 * 86_400_000),
            max: init["epochMax"].as_u64().unwrap_or(1000) as usize,
        };
        db.collect(now);
        Ok((db, json!({"board":board,"warnings":warnings})))
    }
    fn sync(&mut self) {
        if std::mem::take(&mut self.wrote) {
            dir_sync(&self.blobs)
        }
    }
    fn stage(&mut self, mut p: Value) -> Result<(), String> {
        let record = epochs::next(
            &self.record,
            number(&p["now"]),
            &p["applied"],
            self.ttl,
            self.max,
        );
        let board = p["board"].take();
        let refs = references(&board);
        let mut file = tempfile::Builder::new()
            .prefix(".board-")
            .suffix(".tmp")
            .tempfile_in(&self.dir)
            .map_err(io_err)?;
        let mut saved = json!({"v":1,"record":record});
        saved["board"] = board;
        {
            let mut writer = io::BufWriter::new(&mut file);
            serde_json::to_writer(&mut writer, &saved).map_err(io_err)?;
            writer.flush().map_err(io_err)?;
        }
        file.as_file().sync_all().map_err(io_err)?;
        self.draft = Some(Pending { record, refs, file });
        Ok(())
    }
    fn commit(&mut self) -> Result<(), String> {
        let pending = self.draft.take().ok_or("Missing board draft")?;
        pending
            .file
            .persist(self.dir.join("board.json"))
            .map_err(io_err)?;
        dir_sync(&self.dir);
        self.record = pending.record;
        self.refs = pending.refs;
        Ok(())
    }
    fn collect(&mut self, now: i64) {
        self.leases
            .retain(|_, lease| lease.until.is_none_or(|t| t > now));
        let leased: HashSet<_> = self.leases.values().flat_map(|l| l.hashes.iter()).collect();
        if fs::symlink_metadata(&self.blobs).is_ok_and(|m| m.is_dir())
            && let Ok(children) = fs::read_dir(&self.blobs)
        {
            for item in children.flatten() {
                if let Ok(hash) = item.file_name().into_string()
                    && is_hash(&hash)
                    && !leased.contains(&hash)
                    && !self.refs.contains(&hash)
                {
                    let _ = fs::remove_file(item.path());
                }
            }
        }
    }
    fn check(&self, p: &Value) -> Value {
        for (i, o) in list(&p["ops"]).iter().enumerate() {
            let op = text(&o["op"]);
            let mut refs = vec![];
            match op {
                "card.create" | "card.content" => {
                    if let Some(files) = o["content"]["files"].as_object() {
                        for (path, file) in files {
                            refs.push((format!("content.files[\"{path}\"]"), file))
                        }
                    }
                }
                "picture.add" | "picture.file" => refs.push(("file".into(), &o["file"])),
                _ => {}
            }
            for (what, file) in refs {
                let hash = text(&file["hash"]);
                if !is_hash(hash) {
                    continue;
                }
                let len = p["pending"][hash]
                    .as_u64()
                    .or_else(|| size(&self.blobs, hash));
                let reason = match len {
                    None => format!(
                        "{what} ({}…) isn't a file the board holds; upload it first",
                        &hash[..12]
                    ),
                    Some(n) if file["size"] != n => {
                        let claimed = match file.get("size") {
                            None => "undefined".into(),
                            Some(Value::String(s)) => s.clone(),
                            Some(v) => v.to_string(),
                        };
                        format!("{what} is {n} bytes, not {claimed}")
                    }
                    _ => continue,
                };
                return json!({"index":i,"op":op,"reason":reason,"message":format!("Operation {i} ({op}) failed: {reason}. Nothing was changed.")});
            }
        }
        Value::Null
    }
}
pub struct Store {
    db: Option<Db>,
}
impl Store {
    pub fn new(_: Value) -> Result<Self, String> {
        Ok(Self { db: None })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if let Some(action) = action.strip_prefix("files.") {
            return files::call(action, p);
        }
        if action == "load" {
            let (db, result) = Db::load(&p)?;
            self.db = Some(db);
            return Ok(result);
        }
        if action == "size" {
            return Ok(json!(size(Path::new(text(&p["dir"])), text(&p["hash"]))));
        }
        let db = self.db.as_mut().ok_or("Whiteboard is not open")?;
        match action {
            "epoch" => return Ok(json!(db.key.issue(p.as_u64().unwrap_or_default())?)),
            "verify" => return Ok(db.key.check(&p, &db.record)),
            "cap" => return Ok(json!(db.key.cap(text(&p)))),
            "lease" => {
                db.seq += 1;
                db.leases.insert(
                    db.seq,
                    Lease {
                        hashes: list(&p["hashes"])
                            .iter()
                            .map(|h| text(h).to_owned())
                            .collect(),
                        until: p["until"].as_i64(),
                    },
                );
                return Ok(json!(db.seq));
            }
            "release" => {
                db.leases.remove(&p.as_u64().unwrap_or_default());
            }
            "check" => return Ok(db.check(&p)),
            "sync" => db.sync(),
            "checkout" => return db.checkout(&p),
            "publish" => db.publish()?,
            "discard" => db.checkout = None,
            "stage" => db.stage(p)?,
            "commit" => db.commit()?,
            "collect" => db.collect(number(&p)),
            _ => return Err(format!("Unknown board storage action {action}")),
        }
        Ok(Value::Null)
    }
    pub fn call_bytes(
        &mut self,
        action: &str,
        p: Value,
        data: &[u8],
    ) -> Result<(Value, Vec<u8>), String> {
        let result = if action == "range" {
            let range = p["start"].as_u64().zip(p["length"].as_u64());
            range.and_then(|r| read(Path::new(text(&p["dir"])), text(&p["hash"]), Some(r)))
        } else {
            let db = self.db.as_mut().ok_or("Whiteboard is not open")?;
            match action {
                "read" => read(&db.blobs, text(&p), None),
                "write" => {
                    db.wrote |= write_blob(&db.blobs, text(&p), data)?;
                    return Ok((Value::Null, vec![]));
                }
                _ => return Err(format!("Unknown board storage byte action {action}")),
            }
        };
        Ok((json!(result.is_some()), result.unwrap_or_default()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn existing_node_capability_and_epoch_remain_valid() {
        let temp = tempfile::tempdir().unwrap();
        fs::write(temp.path().join("key"), "1234567890abcdef".repeat(4)).unwrap();
        let mut service = Store::new(Value::Null).unwrap();
        service
            .call("load", json!({"dir":temp.path(),"now":13000}))
            .unwrap();
        // HMAC-SHA256 base64url test vectors generated by the original server.
        assert_eq!(
            service.call("cap", json!("c-1234")).unwrap(),
            "kN97FZXCoEG9QsvcGAeo_e8crAYwoV8db1kGaRsBl"
        );
        let env = json!({"epoch":"abc.0123456789ab.tRJDYdhe_bRXK4Ch","seq":1});
        assert_eq!(
            service.call("verify", env.clone()).unwrap()["issued"],
            13368
        );
        service.call("stage",json!({"board":{"rev":1,"cards":[]},"now":14000,"applied":{"epoch":env["epoch"],"seq":1,"rev":1,"issued":13368}})).unwrap();
        service.call("commit", Value::Null).unwrap();
        service
            .call("load", json!({"dir":temp.path(),"now":15000}))
            .unwrap();
        assert_eq!(
            service.call("verify", env).unwrap(),
            json!({"kind":"ack","duplicate":true,"rev":1})
        );
    }
    #[test]
    fn checkout_rejects_paths_outside_the_new_folder() {
        let temp = tempfile::tempdir().unwrap();
        let mut service = Store::new(Value::Null).unwrap();
        service
            .call("load", json!({"dir":temp.path(),"now":1}))
            .unwrap();
        let data = b"hello";
        let hash = format!("{:x}", Sha256::digest(data));
        service.call_bytes("write", json!(hash), data).unwrap();
        let parent = temp.path().join("folder");
        for rel in [
            "../outside",
            "/outside",
            "nested/../../outside",
            "..\\outside",
        ] {
            let plan = json!({"folder":parent,"name":"sample","files":[{"rel":rel,"hash":hash}]});
            assert!(service.call("checkout", plan).is_err());
            assert!(!parent.join("outside").exists());
            assert_eq!(fs::read_dir(&parent).unwrap().count(), 0);
        }
    }
}
