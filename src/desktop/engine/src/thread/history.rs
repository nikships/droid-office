//! Per-office saved-session index. Scan in a background task and cache only
//! public projections of unchanged transcripts. Never reuse cached file handles.
pub(crate) mod model;
mod preview;

use preview::{Item, valid_id};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, Metadata, OpenOptions},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

fn read_window(f: &mut File, from: u64, limit: u64) -> Option<String> {
    f.seek(SeekFrom::Start(from)).ok()?;
    let mut bytes = Vec::new();
    f.take(limit).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}
#[cfg(unix)]
fn same(a: &Metadata, b: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev()
        && a.ino() == b.ino()
        && a.ctime() == b.ctime()
        && a.ctime_nsec() == b.ctime_nsec()
        && a.modified().ok() == b.modified().ok()
        && a.len() == b.len()
}
#[cfg(not(unix))]
fn same(a: &Metadata, b: &Metadata) -> bool {
    a.created().ok() == b.created().ok()
        && a.modified().ok() == b.modified().ok()
        && a.len() == b.len()
}
fn open(path: &Path, stat: &Metadata) -> Option<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let f = options.open(path).ok()?;
    let verified = f.metadata().ok()?;
    (verified.is_file() && same(&verified, stat) && fs::canonicalize(path).ok()? == path)
        .then_some(f)
}
struct Entry {
    id: String,
    file: PathBuf,
    stat: Metadata,
}
impl Entry {
    fn details(&self, mut v: Value) -> Value {
        let path = self
            .file
            .with_file_name(format!("{}.settings.json", self.id));
        if let Some(Value::Object(choice)) = model::choice(&path)
            && let Some(row) = v.as_object_mut()
        {
            row.extend(choice);
        }
        if let Some(dir) = v["cwd"].as_str() {
            match fs::metadata(dir) {
                Ok(m) => v["cwdExists"] = m.is_dir().into(),
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
                    ) =>
                {
                    v["cwdExists"] = false.into()
                }
                _ => {}
            }
        }
        v
    }
}
struct Cached {
    stat: Metadata,
    cwd: Option<String>,
    item: Option<Item>,
}
pub struct History {
    models: model::Models,
    root: PathBuf,
    names: Value,
    cache: HashMap<PathBuf, Cached>,
}
fn directory(root: &Path) -> bool {
    fs::symlink_metadata(root).is_ok_and(|m| m.is_dir())
}
impl History {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            models: model::Models::default(),
            root: PathBuf::from(init["root"].as_str().ok_or("Missing session root")?),
            names: init["names"].clone(),
            cache: HashMap::new(),
        })
    }
    fn scan(&mut self) -> Vec<Entry> {
        let mut entries = Vec::new();
        if !directory(&self.root) || !self.root.parent().is_some_and(directory) {
            self.cache.clear();
            return entries;
        }
        let Ok(root) = self.root.canonicalize() else {
            return entries;
        };
        let mut paths = HashSet::new();
        for folder in fs::read_dir(root).into_iter().flatten().flatten() {
            if !folder.file_type().is_ok_and(|f| f.is_dir()) {
                continue;
            }
            for file in fs::read_dir(folder.path()).into_iter().flatten().flatten() {
                let path = file.path();
                let Some(id) = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .and_then(|s| s.strip_suffix(".jsonl"))
                    .filter(|s| valid_id(s))
                else {
                    continue;
                };
                let Ok(stat) = path.symlink_metadata() else {
                    continue;
                };
                if !stat.is_file() || stat.len() == 0 {
                    continue;
                }
                if self
                    .cache
                    .get(&path)
                    .is_some_and(|old| same(&old.stat, &stat))
                {
                    paths.insert(path.clone());
                }
                entries.push(Entry {
                    id: id.into(),
                    file: path,
                    stat,
                });
            }
        }
        self.cache.retain(|path, _| paths.contains(path));
        entries.sort_by(|a, b| {
            b.stat
                .modified()
                .ok()
                .cmp(&a.stat.modified().ok())
                .then_with(|| a.file.cmp(&b.file))
        });
        entries
    }
    fn item(&mut self, entry: &Entry, scope: Option<&str>, alias: Option<&str>) -> Option<Item> {
        let cached = self
            .cache
            .entry(entry.file.clone())
            .or_insert_with(|| Cached {
                stat: entry.stat.clone(),
                cwd: None,
                item: None,
            });
        let matches = |dir: &str| scope.is_none() || scope == Some(dir) || alias == Some(dir);
        if let Some(item) = cached.item.as_ref() {
            return matches(item.session["cwd"].as_str()?).then(|| item.clone());
        }
        if let Some(dir) = cached.cwd.as_deref()
            && !matches(dir)
        {
            return None;
        }
        let mut file = open(&entry.file, &entry.stat)?;
        if scope.is_some() && cached.cwd.is_none() {
            let dir = preview::cwd(&mut file, entry)?;
            let include = matches(&dir);
            cached.cwd = Some(dir);
            if !include {
                return None;
            }
        }
        let item = preview::preview(&mut file, entry, &self.names)?;
        if !matches(item.session["cwd"].as_str()?) {
            return None;
        }
        cached.item = Some(item.clone());
        Some(item)
    }
    fn resolve(&mut self, id: &str) -> Option<Value> {
        if !valid_id(id) {
            return None;
        }
        let entry = self.scan().into_iter().find(|e| e.id == id)?;
        let mut file = open(&entry.file, &entry.stat)?;
        Some(entry.details(preview::preview(&mut file, &entry, &self.names)?.session))
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match action {
            "resolve" => Ok(self
                .resolve(p.as_str().unwrap_or_default())
                .unwrap_or_default()),
            "list" => Ok(self.list(&p)),
            "model" => Ok(self.models.lookup(&self.root, &p).unwrap_or_default()),
            _ => Err("Unknown history request".into()),
        }
    }
    fn list(&mut self, p: &Value) -> Value {
        let scope = p["cwd"].as_str().filter(|s| !s.is_empty());
        let alias = p["alias"].as_str();
        let library = p["library"] == true;
        let offset = p["offset"].as_u64().unwrap_or_default() as usize;
        let limit = p["limit"].as_u64().unwrap_or(30) as usize;
        let needle = p["q"].as_str().unwrap_or_default().to_lowercase();
        let mut seen = HashSet::new();
        let mut folders = serde_json::Map::new();
        let mut total = 0;
        let mut found = Vec::new();
        let entries = self.scan();
        for batch in entries.chunks(24) {
            for entry in batch {
                let Some(Item {
                    mut session,
                    mut search,
                }) = self.item(entry, if library { None } else { scope }, alias)
                else {
                    continue;
                };
                let worker = &p["workers"][&entry.id];
                let crew = session["crew"] == true
                    || worker["lead"].as_bool() == Some(true)
                    || worker["lead"].as_str().is_some_and(|s| !s.is_empty());
                if (crew && p["crew"] != true) || !seen.insert(&entry.id) {
                    continue;
                }
                let dir = session["cwd"].as_str().unwrap_or_default();
                if library {
                    let n = folders.entry(dir).or_insert(json!(0));
                    *n = (n.as_u64().unwrap_or_default() + 1).into();
                }
                if scope.is_some() && scope != Some(dir) && alias != Some(dir) {
                    continue;
                }
                total += 1;
                let summary = preview::clean(worker["summary"].as_str().unwrap_or_default());
                if !summary.is_empty() {
                    search.push(' ');
                    search.push_str(&summary.to_lowercase());
                    session["summary"] = summary.into();
                }
                if !needle.split_whitespace().all(|word| search.contains(word)) {
                    continue;
                }
                if crew {
                    session["crew"] = true.into();
                }
                found.push((entry, session));
            }
            if p["recent"] == true && found.len() > limit {
                break;
            }
        }
        found.sort_by_key(|(_, s)| std::cmp::Reverse(s["updatedAt"].as_i64().unwrap_or_default()));
        let count = found.len();
        let page = found
            .into_iter()
            .skip(offset)
            .take(limit)
            .map(|(entry, item)| entry.details(item))
            .collect::<Vec<_>>();
        let more = count > offset.saturating_add(limit);
        let mut result = json!({"sessions":page,"more":more});
        if p["recent"] == true && more {
            return result;
        }
        result["total"] = json!(total);
        result["matching"] = json!(count);
        if library {
            result["folders"] = Value::Array(
                folders
                    .into_iter()
                    .map(|(cwd, count)| json!({"cwd":cwd,"count":count}))
                    .collect(),
            );
            result["allCount"] = json!(seen.len());
        }
        result
    }
}
