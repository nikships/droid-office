//! File handles stay within a single read. Never follow a hook, child or
//! prompt attachment beyond the configured root, even after a cached lookup.
use super::*;
use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    time::{Duration, Instant},
};

pub(super) const LINE: usize = 4 * 1024 * 1024;
const CHUNK: usize = 64 * 1024;
const EDGE: usize = 256;
fn valid(id: &str) -> bool {
    (1..=160).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn folder(root: &Path, cwd: &str) -> PathBuf {
    root.join(
        cwd.encode_utf16()
            .map(|n| match u8::try_from(n) {
                Ok(b) if b.is_ascii_alphanumeric() || b == b'-' => b as char,
                _ => '-',
            })
            .collect::<String>(),
    )
}
#[cfg(unix)]
fn identity(m: &Metadata) -> String {
    use std::os::unix::fs::MetadataExt;
    format!("{}:{}", m.dev(), m.ino())
}
#[cfg(not(unix))]
fn identity(m: &Metadata) -> String {
    format!("{:?}", m.created().ok())
}
fn version(m: &Metadata) -> String {
    let stamp = format!("{}:{}:{:?}", identity(m), m.len(), m.modified().ok());
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        format!("{stamp}:{}:{}", m.ctime(), m.ctime_nsec())
    }
    #[cfg(not(unix))]
    stamp
}
fn inside<'a>(root: &Path, file: &'a Path) -> Option<&'a Path> {
    let rel = file.strip_prefix(root).ok()?;
    (!rel.as_os_str().is_empty() && rel.components().all(|s| matches!(s, Component::Normal(_))))
        .then_some(rel)
}
pub(super) fn open(root: &Path, file: &Path) -> Option<File> {
    let rel = inside(root, file)?;
    let canonical = root.canonicalize().ok()?.join(rel);
    let meta = canonical.symlink_metadata().ok()?;
    if !meta.is_file() || canonical.canonicalize().ok()? != canonical {
        return None;
    }
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
        if meta.nlink() != 1 {
            return None;
        }
        opts.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    let handle = opts.open(&canonical).ok()?;
    let actual = handle.metadata().ok()?;
    if !actual.is_file()
        || identity(&meta) != identity(&actual)
        || canonical.canonicalize().ok()? != canonical
    {
        return None;
    }
    Some(handle)
}
fn window(f: &mut File, at: u64, n: usize) -> io::Result<Vec<u8>> {
    f.seek(SeekFrom::Start(at))?;
    let mut out = vec![0; n];
    f.read_exact(&mut out)?;
    Ok(out)
}
fn header(root: &Path, file: &Path) -> Option<Value> {
    let mut input = BufReader::new(open(root, file)?);
    let mut buf = vec![];
    input
        .by_ref()
        .take(CHUNK as u64)
        .read_until(b'\n', &mut buf)
        .ok()?;
    if buf.pop() != Some(b'\n') {
        return None;
    }
    let value: Value = serde_json::from_slice(&buf).ok()?;
    (value["type"] == "session_start").then_some(value)
}
pub(super) struct Source<'a> {
    root: &'a Path,
    id: &'a str,
    cwd: &'a str,
    named: Option<&'a Path>,
    drops: &'a Path,
}
impl<'a> Source<'a> {
    pub(super) fn new(p: &'a Value) -> Option<Self> {
        let root = Path::new(text(p, "root"));
        let cwd = text(p, "cwd");
        let id = text(p, "sessionId");
        if !root.is_absolute() || !valid(id) || !Path::new(cwd).is_absolute() {
            return None;
        }
        let named = p["transcript"].as_str().map(Path::new).filter(|file| {
            file.file_name().and_then(|n| n.to_str()) == Some(&format!("{id}.jsonl"))
                && inside(root, file).is_some()
        });
        Some(Self {
            root,
            id,
            cwd,
            named,
            drops: Path::new(text(p, "drops")),
        })
    }
    fn file(&self, known: Option<&Path>, full: bool) -> Option<PathBuf> {
        let name = format!("{}.jsonl", self.id);
        for path in [self.named, known].into_iter().flatten() {
            if path.file_name().and_then(|s| s.to_str()) == Some(name.as_str())
                && open(self.root, path).is_some()
            {
                return Some(path.into());
            }
        }
        if !full && self.named.is_some() {
            return None;
        }
        let guess = folder(self.root, self.cwd).join(&name);
        if open(self.root, &guess).is_some() {
            return Some(guess);
        }
        if !full {
            return None;
        }
        let cwd = Path::new(self.cwd);
        let canonical = cwd.canonicalize().unwrap_or_else(|_| cwd.into());
        if canonical != cwd {
            let alt = folder(self.root, &canonical.to_string_lossy()).join(&name);
            if open(self.root, &alt).is_some() {
                return Some(alt);
            }
        }
        for dir in fs::read_dir(self.root).ok()?.flatten() {
            if !dir.file_type().is_ok_and(|m| m.is_dir()) {
                continue;
            }
            let path = dir.path().join(&name);
            if let Some(h) = header(self.root, &path)
                && let Some(value) = h["cwd"].as_str()
                && (value == self.cwd || fs::canonicalize(value).is_ok_and(|s| s == canonical))
            {
                return Some(path);
            }
        }
        None
    }
    pub(super) fn handle(&self) -> Option<File> {
        open(self.root, &self.file(None, true)?)
    }
    pub(super) fn paths(&self, p: &Value, full: bool) -> Value {
        let found = self.file(p["known"].as_str().map(Path::new), full);
        let dir = found
            .as_deref()
            .or(self.named)
            .and_then(Path::parent)
            .map(Path::to_path_buf)
            .unwrap_or_else(|| {
                let guess = folder(self.root, self.cwd);
                if !full || guess.exists() {
                    return guess;
                }
                fs::canonicalize(self.cwd)
                    .map(|real| folder(self.root, &real.to_string_lossy()))
                    .unwrap_or(guess)
            });
        let mut out = json!({"dir":dir,"root":self.root});
        if let Some(file) = found {
            out["file"] = json!(file)
        }
        out
    }
    pub(super) fn child(&self, p: &Value) -> Option<Value> {
        let child = text(p, "child");
        if !valid(child) || child == self.id {
            return None;
        }
        let file = self
            .file(None, true)?
            .with_file_name(format!("{child}.jsonl"));
        if header(self.root, &file)?["callingSessionId"] != self.id {
            return None;
        }
        let mut out = json!({"sessionId":child,"cwd":self.cwd,"transcript":file});
        if !self.drops.as_os_str().is_empty() {
            out["drops"] = json!(self.drops)
        }
        Some(out)
    }
    pub(super) fn image(&self, id: &str) -> Option<(Value, Vec<u8>)> {
        let address = pictures::address(id)?;
        let offset = address["offset"].as_u64()?;
        let mut file = self.handle()?;
        if offset > 0 && window(&mut file, offset - 1, 1).ok()? != b"\n" {
            return None;
        }
        let mut line = vec![];
        BufReader::new(file)
            .take(LINE as u64 + 1)
            .read_until(b'\n', &mut line)
            .ok()?;
        if line.pop() != Some(b'\n') {
            return None;
        }
        pictures::image(&serde_json::from_slice(&line).ok()?, &address)
    }
}
#[derive(Default)]
struct Cursor {
    position: u64,
    pending: Vec<u8>,
    oversized: bool,
    head: Vec<u8>,
    tail: Vec<u8>,
    identity: String,
    stamp: String,
    parsed: u64,
}
impl Cursor {
    fn consume(
        &mut self,
        mut file: File,
        end: u64,
        mut record: impl FnMut(Option<&[u8]>, u64),
    ) -> io::Result<()> {
        file.seek(SeekFrom::Start(self.position))?;
        let mut chunk = vec![0; CHUNK];
        while self.position < end {
            let n = (end - self.position).min(CHUNK as u64) as usize;
            file.read_exact(&mut chunk[..n])?;
            for slice in chunk[..n].split_inclusive(|&b| b == b'\n') {
                let complete = slice.last() == Some(&b'\n');
                let part = &slice[..slice.len() - usize::from(complete)];
                self.position += slice.len() as u64;
                if self.pending.len() + part.len() > LINE {
                    self.oversized = true;
                    self.pending.clear();
                }
                if !self.oversized {
                    self.pending.extend_from_slice(part)
                }
                if complete {
                    self.parsed += 1;
                    record(
                        (!self.oversized).then_some(self.pending.as_slice()),
                        self.position - 1 - self.pending.len() as u64,
                    );
                    self.pending.clear();
                    if self.pending.capacity() > CHUNK {
                        self.pending = Vec::new();
                    }
                    self.oversized = false;
                }
            }
        }
        let n = end.min(EDGE as u64) as usize;
        self.head = window(&mut file, 0, n)?;
        self.tail = window(&mut file, end - n as u64, n)?;
        Ok(())
    }
    fn changed(&self, f: &mut File, meta: &Metadata) -> io::Result<bool> {
        Ok(self.identity != identity(meta)
            || meta.len() <= self.position
            || window(f, 0, self.head.len())? != self.head
            || window(f, self.position - self.tail.len() as u64, self.tail.len())? != self.tail)
    }
}

pub struct Reader {
    init: Value,
    cursor: Cursor,
    file: Option<PathBuf>,
    projection: Thread,
    linked: Option<Instant>,
    heads: HashMap<PathBuf, (String, Value)>,
    workspace: super::workspace::Cache,
}
impl Reader {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            projection: Thread::new(init.clone())?,
            init,
            cursor: Cursor::default(),
            file: None,
            linked: None,
            heads: HashMap::new(),
            workspace: Default::default(),
        })
    }
    fn children(&mut self, src: &Source, file: &Path) -> bool {
        if self.projection.label.is_some()
            || self
                .linked
                .is_some_and(|at| at.elapsed() < Duration::from_secs(1))
        {
            return false;
        }
        let missing = self
            .projection
            .entries
            .iter()
            .any(|e| e["kind"] == "tool" && e["child"].is_null() && records::leaf(e) == "task");
        if !missing {
            return false;
        }
        self.linked = Some(Instant::now());
        let Some(dir) = file.parent().and_then(|p| fs::read_dir(p).ok()) else {
            return false;
        };
        let mut found = HashMap::new();
        for entry in dir.flatten() {
            let path = entry.path();
            let Some(id) = path
                .file_name()
                .and_then(|n| n.to_str())
                .and_then(|s| s.strip_suffix(".jsonl"))
            else {
                continue;
            };
            if !valid(id) || src.id == id {
                continue;
            }
            let Some(stat) = path.symlink_metadata().ok().filter(|s| s.is_file()) else {
                continue;
            };
            let key = version(&stat);
            if self.heads.get(&path).is_none_or(|(stamp, _)| stamp != &key) {
                let Some(row) = header(src.root, &path) else {
                    continue;
                };
                let Ok(head) = self.projection.call("head", row) else {
                    continue;
                };
                if self.heads.len() >= 4096 {
                    self.heads.clear()
                }
                self.heads.insert(path.clone(), (key, head));
            }
            let head = &self.heads[&path].1;
            if head["calling"] == src.id
                && let Some(tool) = head["tool"].as_str()
            {
                found.insert(format!("tool:{tool}"), id.to_owned());
            }
        }
        let mut changed = false;
        for i in 0..self.projection.entries.len() {
            let e = &self.projection.entries[i];
            if e["kind"] == "tool"
                && e["child"].is_null()
                && records::leaf(e) == "task"
                && let Some(child) = found.get(text(e, "id"))
            {
                self.projection.edit(i, |e| e["child"] = json!(child));
                changed = true;
            }
        }
        self.projection.trim();
        changed
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        if action.starts_with("ws.") {
            return self.workspace.call(action, p);
        }
        if action == "range" {
            return Ok(self.projection.page(p.as_u64().unwrap_or(u64::MAX)));
        }
        let Some(src) = Source::new(&p) else {
            return Ok(Value::Null);
        };
        let result = self.read(&src, action == "narrate");
        if result.is_err() {
            self.file = None;
        }
        result
    }
    fn read(&mut self, src: &Source, narrate: bool) -> Reply {
        let Some(path) = src.file(self.file.as_deref(), true) else {
            self.file = None;
            return Ok(if narrate {
                json!({"records":[],"rebuilt":false})
            } else {
                Value::Null
            });
        };
        let mut file = open(src.root, &path).ok_or("Conversation unavailable")?;
        let info = file.metadata().map_err(|_| "Conversation unavailable")?;
        // fs.watch can fire between create and the first write. Do not
        // publish an empty initial page before any record exists.
        if !narrate && self.file.is_none() && info.len() == 0 {
            return Ok(Value::Null);
        }
        let stamp = version(&info);
        let changed = self.file.as_ref() != Some(&path) || stamp != self.cursor.stamp;
        let mut rebuilt = false;
        let mut records = vec![];
        if changed {
            rebuilt = self.file.as_ref() != Some(&path)
                || self
                    .cursor
                    .changed(&mut file, &info)
                    .map_err(|_| "Conversation changed")?;
            if rebuilt {
                self.cursor = Cursor {
                    parsed: self.cursor.parsed,
                    ..Cursor::default()
                };
                self.projection = Thread::new(self.init.clone())?;
                self.heads.clear();
            }
            self.linked = None;
            let thread = &mut self.projection;
            self.cursor
                .consume(file, info.len(), |raw, offset| {
                    let Some(line) = raw else {
                        if !narrate {
                            thread.oversized()
                        }
                        return;
                    };
                    let Ok(row) = serde_json::from_slice::<Value>(line) else {
                        return;
                    };
                    if narrate {
                        let item = thread.narration(&row);
                        if !item.is_null() {
                            records.push(item)
                        }
                    } else {
                        let images = if thread.label.is_none()
                            && line.windows(7).any(|v| v == b"\"image\"")
                        {
                            pictures::refs(&row, offset)
                        } else {
                            Value::Null
                        };
                        thread.record(&row, &images);
                        for prompt in std::mem::take(&mut thread.prompts) {
                            if let Some(sent) = pictures::prompts(text(&prompt, "text"), src.drops)
                                && let Some(i) =
                                    prompt["seq"].as_u64().and_then(|n| thread.index(n))
                            {
                                thread.edit(i, |e| {
                                    e["images"] = sent["images"].clone();
                                    e["text"] = sent["text"].clone();
                                });
                                thread.trim();
                            }
                        }
                    }
                })
                .map_err(|_| "Conversation changed")?;
            self.cursor.identity = identity(&info);
            self.cursor.stamp = stamp.clone();
            self.file = Some(path.clone());
        }
        if narrate {
            return Ok(json!({"file":path,"records":records,"rebuilt":rebuilt}));
        }
        let linked = self.children(src, &path);
        let mut meta = json!({"file":path,"stamp":stamp,"pendingBytes":self.cursor.pending.len(),"parsed":self.cursor.parsed});
        if changed || linked {
            meta["projection"] = self.projection.snapshot();
            meta["range"] = self.projection.page(u64::MAX);
        }
        Ok(meta)
    }
}

// Settings may also include token counts, unrestricted tool arguments and
// credentials. Project only the small set of fields rendered by the UI.
pub(super) fn settings(raw: &Value) -> Value {
    let mut out = json!({});
    for key in [
        "model",
        "reasoningEffort",
        "interactionMode",
        "autonomyLevel",
        "autonomyMode",
    ] {
        if let Some(value) = raw[key].as_str().filter(|v| !v.is_empty()) {
            out[key] = json!(value)
        }
    }
    out
}
pub(super) fn live(p: &Value) -> Option<Value> {
    let id = text(p, "sessionId");
    let transcript = Path::new(text(p, "file"));
    if !valid(id)
        || !transcript.is_absolute()
        || transcript.file_name()?.to_str()? != format!("{id}.jsonl")
    {
        return None;
    }
    let root = transcript.parent()?;
    let target = root.join(format!("{id}.settings.json"));
    let file = open(root, &target)?;
    let meta = file.metadata().ok()?;
    let stamp = version(&meta);
    if meta.len() > 1024 * 1024 || p["stamp"] == stamp {
        return None;
    }
    let raw: Value = serde_json::from_reader(BufReader::new(file.take(meta.len()))).ok()?;
    Some(json!({"stamp":stamp,"value":settings(&raw)}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    #[test]
    fn complete_lines_only_and_no_reparse() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        let req = json!({"sessionId":"s","cwd":dir.path(),"root":dir.path(),"transcript":path});
        let msg =
            json!({"type":"message","id":"a","message":{"role":"assistant","content":"test"}})
                .to_string();
        fs::write(&path, &msg).unwrap();
        let mut reader = Reader::new(json!({})).unwrap();
        assert_eq!(reader.call("read", req.clone()).unwrap()["parsed"], 0);
        writeln!(OpenOptions::new().append(true).open(path).unwrap()).unwrap();
        let first = reader.call("read", req.clone()).unwrap();
        assert_eq!(first["parsed"], 1);
        assert_eq!(first["projection"]["entries"][0]["text"], "test");
        let next = reader.call("read", req).unwrap();
        assert_eq!(next["parsed"], 1);
        assert!(next.get("projection").is_none());
    }
    #[cfg(unix)]
    #[test]
    fn cached_paths_do_not_follow_replacements() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("sessions");
        fs::create_dir_all(&root).unwrap();
        let file = root.join("s.jsonl");
        let req = json!({"sessionId":"s","root":root,"cwd":root,"transcript":file});
        fs::write(&file, "{}\n").unwrap();
        let mut reader = Reader::new(json!({})).unwrap();
        assert!(reader.call("read", req.clone()).unwrap().is_object());
        let secret = dir.path().join("outside");
        fs::rename(&file, &secret).unwrap();
        symlink(&secret, &file).unwrap();
        assert!(reader.call("read", req.clone()).unwrap().is_null());
        fs::remove_file(&file).unwrap();
        fs::hard_link(&secret, &file).unwrap();
        assert!(reader.call("read", req).unwrap().is_null());
        symlink(&secret, root.join("s.settings.json")).unwrap();
        assert!(live(&json!({"file":file,"sessionId":"s"})).is_none());
    }
}
