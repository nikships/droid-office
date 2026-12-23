//! Floor registration, alias-aware ordering, and workspace selection. The
//! registry keeps the paths the user chose. Canonical paths are for comparison.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs, io,
    path::{Component, Path, PathBuf},
    time::SystemTime,
};

macro_rules! pattern {
    ($source:literal) => {{
        static RE: std::sync::LazyLock<regex::Regex> =
            std::sync::LazyLock::new(|| regex::Regex::new($source).unwrap());
        &*RE
    }};
}
mod changes;
mod cleanup;
mod clone;
mod http;
pub(crate) mod process;
mod repos;
mod terminal;
pub(crate) mod workspace;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Floor {
    id: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    repo: Option<String>,
    dir: PathBuf,
    palette: u64,
    added_by: String,
    added_at: serde_json::Number,
}

#[derive(Serialize, Clone)]
struct Choice {
    dir: PathBuf,
    by: String,
    at: serde_json::Number,
}

pub struct Building {
    office: PathBuf,
    tmp: PathBuf,
    user_home: PathBuf,
    home: PathBuf,
    default_projects: PathBuf,
    max: usize,
    palettes: usize,
    picked: Option<Choice>,
    local_off: Option<Choice>,
    local: Option<PathBuf>,
    local_id: Option<String>,
    defs: Vec<Floor>,
    loaded_all: bool,
    cloning: HashSet<PathBuf>,
}

fn now() -> serde_json::Number {
    (SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64)
        .into()
}
fn basename(dir: &Path) -> String {
    dir.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

fn resolve(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            _ => out.push(part),
        }
    }
    out
}
fn key(dir: &Path) -> PathBuf {
    dir.canonicalize().unwrap_or_else(|_| resolve(dir))
}
fn write_registry(path: &Path, value: &impl Serialize) -> io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
    serde_json::to_writer_pretty(&mut file, value)?;
    file.persist(path)?;
    Ok(())
}
fn load_choice(path: PathBuf) -> Option<Choice> {
    let v: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let dir = PathBuf::from(v["dir"].as_str()?);
    dir.is_absolute().then(|| Choice {
        dir,
        by: v["by"].as_str().unwrap_or("?").into(),
        at: v["at"].as_number().cloned().unwrap_or_else(now),
    })
}
fn text<'a>(value: &'a Value, field: &str) -> Result<&'a str, String> {
    value[field]
        .as_str()
        .ok_or_else(|| format!("Missing {field}"))
}
fn accessible(dir: &Path, write: bool) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let Ok(path) = std::ffi::CString::new(dir.as_os_str().as_bytes()) else {
            return false;
        };
        let mode = libc::R_OK | libc::X_OK | if write { libc::W_OK } else { 0 };
        // SAFETY: path is a live, NUL-terminated CString.
        unsafe { libc::access(path.as_ptr(), mode) == 0 }
    }
    #[cfg(not(unix))]
    {
        fs::read_dir(dir).is_ok()
            && (!write || dir.metadata().is_ok_and(|m| !m.permissions().readonly()))
    }
}

impl Building {
    pub fn new(init: Value) -> Result<Self, String> {
        let path = |key: &str| PathBuf::from(init[key].as_str().unwrap_or_default());
        let mut this = Self {
            office: path("office"),
            tmp: path("tmp"),
            user_home: path("home"),
            home: path("home"),
            default_projects: path("projects"),
            max: init["max"].as_u64().unwrap_or(16) as usize,
            palettes: init["palettes"].as_u64().unwrap_or(10).max(1) as usize,
            picked: None,
            local_off: init["localOff"].as_str().map(|path| Choice {
                dir: path.into(),
                by: String::new(),
                at: now(),
            }),
            local: None,
            local_id: None,
            defs: Vec::new(),
            loaded_all: false,
            cloning: HashSet::new(),
        };
        if init["registry"] == true {
            this.load();
            this.picked = load_choice(this.office.join("projects-folder.json"));
            this.local_off = load_choice(this.office.join("local-floor.json"));
        }
        Ok(this)
    }

    fn load(&mut self) {
        let file = self.office.join("floors.json");
        if !file.exists() {
            return;
        }
        let saved =
            fs::read(&file).and_then(|data| Ok(serde_json::from_slice::<Vec<Value>>(&data)?));
        let saved = match saved {
            Ok(saved) => saved,
            Err(e) => {
                eprintln!(
                    "droid-office: {} couldn't be read, so the building starts empty: {e}",
                    file.display()
                );
                return;
            }
        };
        let mut seen = HashSet::new();
        for s in &saved {
            let (Some(id), Some(dir)) = (s["id"].as_str(), s["dir"].as_str()) else {
                continue;
            };
            let dir = PathBuf::from(dir);
            if !pattern!(r"^[a-z0-9-]{1,40}$").is_match(id)
                || !dir.is_absolute()
                || !seen.insert(id)
            {
                continue;
            }
            let name = s["name"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| {
                    let mut budget = 100usize;
                    s.chars()
                        .take_while(|ch| {
                            if let Some(left) = budget.checked_sub(ch.len_utf16()) {
                                budget = left;
                                true
                            } else {
                                false
                            }
                        })
                        .collect()
                })
                .unwrap_or_else(|| basename(&dir));
            self.defs.push(Floor {
                id: id.into(),
                name,
                repo: s["repo"].as_str().and_then(repos::normalize),
                dir,
                palette: s["palette"].as_u64().unwrap_or(0),
                added_by: s["addedBy"].as_str().unwrap_or("?").into(),
                added_at: s["addedAt"].as_number().cloned().unwrap_or_else(now),
            });
        }
        self.loaded_all = self.defs.len() == saved.len();
    }
    fn projects(&self) -> &Path {
        self.picked
            .as_ref()
            .map_or(&self.default_projects, |p| &p.dir)
    }
    fn shown(&self, dir: &Path) -> String {
        match dir.strip_prefix(&self.user_home) {
            Ok(rest) if !self.user_home.as_os_str().is_empty() => Path::new("~")
                .join(rest)
                .display()
                .to_string()
                .trim_end_matches(std::path::MAIN_SEPARATOR)
                .into(),
            _ => dir.display().to_string(),
        }
    }
    fn expand(&self, raw: &str) -> PathBuf {
        let s = raw.trim();
        if s == "~" {
            return self.user_home.clone();
        }
        if let Some(rest) = s.strip_prefix("~/") {
            return resolve(&self.user_home.join(rest.trim_start_matches('/')));
        }
        PathBuf::from(s)
    }

    fn set_projects(&mut self, raw: &str, by: &str) -> Value {
        let dir = if raw.trim().is_empty() {
            self.default_projects.clone()
        } else {
            self.expand(raw)
        };
        if !dir.is_absolute() {
            return json!("Use a full path, like ~/Workspace");
        }
        let dir = resolve(&dir);
        if dir != self.default_projects {
            if dir.exists() && !dir.is_dir() {
                return json!(format!("{} isn't a folder", self.shown(&dir)));
            }
            if !accessible(&dir, false) {
                return json!(format!(
                    "{} isn't a folder the office can read",
                    self.shown(&dir)
                ));
            }
        }
        self.picked = (dir != self.default_projects).then(|| Choice {
            dir,
            by: by.into(),
            at: now(),
        });
        let value = self.picked.as_ref().map_or(json!({}), |p| json!(p));
        if let Err(e) = write_registry(&self.office.join("projects-folder.json"), &value) {
            eprintln!("droid-office: couldn't save the workspace folder: {e}");
        }
        Value::Null
    }
    fn set_off(&mut self, choice: Option<Choice>) -> io::Result<()> {
        let file = self.office.join("local-floor.json");
        if let Some(off) = &choice {
            write_registry(&file, off)?;
        } else if let Err(e) = fs::remove_file(&file)
            && e.kind() != io::ErrorKind::NotFound
        {
            eprintln!("droid-office: couldn't clear {}: {e}", file.display());
            return Ok(());
        }
        self.local_off = choice;
        Ok(())
    }
    fn known(&self, dir: &Path) -> Option<&Floor> {
        let k = key(dir);
        self.defs.iter().find(|f| key(&f.dir) == k)
    }
    fn list(&self) -> Vec<&Floor> {
        let mut seen = HashSet::new();
        self.defs
            .iter()
            .filter(|f| seen.insert(key(&f.dir)))
            .collect()
    }
    fn replace(&mut self, next: Vec<Floor>) -> bool {
        if let Err(e) = write_registry(&self.office.join("floors.json"), &next) {
            eprintln!("droid-office: couldn't save the floors: {e}");
            return false;
        }
        self.defs = next;
        true
    }
    fn reorder(&mut self, id: &str, before: Option<&str>) -> Value {
        // Group aliases using one snapshot of canonical paths so a retargeted
        // link cannot duplicate or drop registry entries during the move.
        let mut groups: Vec<(PathBuf, Vec<Floor>)> = vec![];
        for f in &self.defs {
            let k = key(&f.dir);
            if let Some((_, group)) = groups.iter_mut().find(|(p, _)| p == &k) {
                group.push(f.clone());
            } else {
                groups.push((k, vec![f.clone()]));
            }
        }
        let stale =
            json!("That floor is no longer in the building. Reopen the floor list and try again.");
        let Some(from) = groups.iter().position(|(_, items)| items[0].id == id) else {
            return stale;
        };
        if before != Some(id) {
            let item = groups.remove(from);
            let pos = match before {
                Some(other) => match groups.iter().position(|(_, items)| items[0].id == other) {
                    Some(i) => i,
                    None => return stale,
                },
                None => groups.len(),
            };
            groups.insert(pos, item);
        }
        let next: Vec<_> = groups.into_iter().flat_map(|(_, group)| group).collect();
        if next.iter().zip(&self.defs).all(|(a, b)| a.id == b.id) || self.replace(next) {
            Value::Null
        } else {
            json!("Couldn't save the floor order. Nothing was reordered.")
        }
    }
    fn insert(&mut self, dir: PathBuf, by: &str, kind: &str) -> Option<Floor> {
        let repo = repos::origin(&dir);
        let name = match kind {
            "home" => "Home".into(),
            "local" => basename(&dir),
            _ => repo
                .as_deref()
                .and_then(|r| r.rsplit('/').next())
                .map(str::to_owned)
                .unwrap_or_else(|| basename(&dir)),
        };
        let lower = name.to_lowercase();
        let slug = pattern!(r"[^a-z0-9]+").replace_all(&lower, "-");
        let base = slug.trim_matches('-');
        let base = if base.is_empty() {
            "floor"
        } else {
            &base[..32.min(base.len())]
        };
        let mut id = base.to_string();
        let mut n = 2;
        while self.defs.iter().any(|f| f.id == id) {
            id = format!("{base}-{n}");
            n += 1;
        }
        let palette = (0..self.palettes)
            .find(|&i| self.defs.iter().all(|f| f.palette != i as u64))
            .unwrap_or(self.defs.len() % self.palettes);
        let f = Floor {
            id,
            name,
            repo,
            dir,
            palette: palette as u64,
            added_by: by.into(),
            added_at: now(),
        };
        let mut next = self.defs.clone();
        next.insert(if kind == "local" { 0 } else { next.len() }, f.clone());
        self.replace(next).then_some(f)
    }
    fn ensure_local(&mut self, dir: PathBuf, by: &str) -> Option<Floor> {
        self.local = Some(dir.clone());
        if let Some(f) = self.known(&dir).cloned() {
            self.local_id = Some(f.id.clone());
            if self.local_off.is_some() {
                let _ = self.set_off(None);
            }
            return Some(f);
        }
        if self
            .local_off
            .as_ref()
            .is_some_and(|off| key(&off.dir) == key(&dir))
        {
            return None;
        }
        let f = self.insert(dir, by, "local")?;
        self.local_id = Some(f.id.clone());
        Some(f)
    }
    fn ensure_home(&mut self, dir: PathBuf) -> Option<Floor> {
        self.home = dir.clone();
        if let Some(f) = self.known(&dir) {
            return Some(f.clone());
        }
        if self.list().len() >= self.max {
            eprintln!(
                "droid-office: the building is full ({} floors), so the home floor ({}) can't be added",
                self.max,
                self.shown(&dir)
            );
            return None;
        }
        self.insert(dir, "the office", "home")
    }

    fn remove(&mut self, id: &str, by: &str, identity: Option<&str>) -> Value {
        let Some(f) = self.defs.iter().find(|f| f.id == id).cloned() else {
            return json!("No such floor");
        };
        let k = key(&f.dir);
        if k == key(&self.home) {
            return json!(format!(
                "{} is the home floor: it's always in the building",
                f.name
            ));
        }
        let opened = self.list().iter().any(|d| d.id == id);
        let local = self.local_id.as_deref() == Some(id);
        let next = self
            .defs
            .iter()
            .filter(|d| d.id != id && (!opened || key(&d.dir) != k))
            .cloned()
            .collect();
        let record = (|| -> io::Result<()> {
            if !opened && identity.is_some() {
                return Err(io::Error::other(
                    "The floor folder has changed. Restart the office first.",
                ));
            }
            if opened {
                self.record(&f.dir, local, identity)?;
            }
            if local {
                self.set_off(Some(Choice {
                    dir: self.local.clone().unwrap_or_else(|| f.dir.clone()),
                    by: by.into(),
                    at: now(),
                }))?;
            }
            Ok(())
        })();
        if let Err(e) = record {
            return json!(format!("Couldn't remove {}: {e}", f.name));
        }
        if !self.replace(next) {
            return json!("Couldn't save the floors. Nothing was removed.");
        }
        if local {
            self.local_id = None;
        }
        // The owning runtime must stop the floor before finishing its purge.
        json!({"def":f,"opened":opened})
    }

    fn problem(&self, dir: &Path, git: bool) -> Option<String> {
        let real = key(dir);
        let shown = self.shown(dir);
        if real.parent().is_none() {
            return Some(format!(
                "{shown} is the top of the disk: pick a folder in it"
            ));
        }
        if real.iter().any(|part| part == ".droid-office") {
            return Some(format!("{shown} is inside the office's own data"));
        }
        if !dir.is_dir() {
            return Some(format!("{shown} isn't a folder"));
        }
        if !accessible(dir, true) {
            return Some(format!(
                "{shown} isn't a folder the office can read and write"
            ));
        }
        if git
            && !self
                .local_off
                .as_ref()
                .is_some_and(|off| resolve(&off.dir) == dir)
            && !real.starts_with(key(self.projects()))
        {
            return Some(format!(
                "{shown} isn't in the workspace folder ({}). Pick another workspace folder in ⚙️ Settings",
                self.shown(self.projects())
            ));
        }
        None
    }
    fn add(&mut self, input: &str, by: &str, stopped: &Value) -> Value {
        if input.trim().is_empty() {
            return json!(
                "Pick a project from the list, browse to a folder, or type its full path, like ~/Workspace/my-project"
            );
        }
        let dir = self.expand(input);
        if !dir.is_absolute() {
            return json!("Use the folder’s full path, like ~/Workspace/my-project");
        }
        let dir = resolve(&dir);
        let shown = self.shown(&dir);
        if !dir.exists() {
            return json!(format!("{shown} doesn't exist"));
        }
        if let Some(why) = self.problem(&dir, dir.join(".git").exists()) {
            return json!(why);
        }
        if let Some(f) = self.known(&dir) {
            return json!(format!("{shown} already has a floor ({})", f.name));
        }
        if self.list().len() >= self.max {
            return json!(format!("The building is full ({} floors)", self.max));
        }
        if let Err(e) = self.finish(&dir, &self.defs, &self.home, stopped) {
            return json!(format!("Couldn't finish cleaning the removed floor: {e}"));
        }
        let local = self
            .local_off
            .as_ref()
            .is_some_and(|off| key(&off.dir) == key(&dir));
        let Some(f) = self.insert(dir, by, "project") else {
            return json!("Couldn't save the floors. Nothing was added.");
        };
        if local {
            self.local_id = Some(f.id.clone());
            let _ = self.set_off(None);
        }
        json!(f)
    }

    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let by = p["by"].as_str().unwrap_or("?");
        let dir = || text(&p, "dir").map(Path::new);
        let err = |e: io::Error| e.to_string();
        Ok(match action {
            a if a.starts_with("http.") => return http::call(a, &p),
            a if a.starts_with("changes.") => return changes::call(a, &p),
            a if a.starts_with("ws.") => return workspace::call(a, &p),
            a if a.starts_with("term.") => return terminal::call(a, &p),
            "projects" => json!(self.projects()),
            "home" => json!(self.home),
            "browser" => {
                json!({"home":self.user_home,"projects":self.projects(),"localOff":self.local_off.as_ref().map(|p|&p.dir)})
            }
            "workspace" => {
                if let Some(picked) = &self.picked {
                    json!({"dir":self.shown(self.projects()),"custom":true,"by":picked.by,"at":picked.at})
                } else {
                    json!({"dir":self.shown(self.projects()),"custom":false})
                }
            }
            "setProjects" => self.set_projects(text(&p, "raw")?, by),
            "list" => json!(self.list()),
            "reorder" => self.reorder(text(&p, "id")?, p["before"].as_str()),
            "ensureLocal" => json!(self.ensure_local(resolve(dir()?), by)),
            "ensureHome" => json!(self.ensure_home(resolve(dir()?))),
            "isHome" => json!(
                self.defs
                    .iter()
                    .any(|f| p["id"] == f.id && key(&f.dir) == key(&self.home))
            ),
            "isLocal" => json!(self.local_id.as_ref().is_some_and(|id| p["id"] == *id)),
            "hasProjects" => json!(self.defs.iter().any(|f| key(&f.dir) != key(&self.home))),
            "remove" => self.remove(text(&p, "id")?, by, p["identity"].as_str()),
            "add" => self.add(text(&p, "input")?, by, &p["stopped"]),
            "configOrigin" => json!(repos::config_origin(dir()?)),
            "origin" => json!(repos::origin(dir()?)),
            "repos" => repos::find(self.projects()),
            "folders" => self.folders(p["raw"].as_str().unwrap_or_default()),
            "folderGit" => Value::Array(
                p.as_array()
                    .ok_or("Expected folders")?
                    .iter()
                    .map(|v| {
                        json!(
                            v.as_str()
                                .is_some_and(|d| Path::new(d).join(".git").exists())
                        )
                    })
                    .collect(),
            ),
            "reserve" => return self.reserve(&p),
            "clone" => return clone::run(&p),
            "release" => {
                self.cloning.remove(dir()?);
                Value::Null
            }
            "write" => {
                write_registry(Path::new(text(&p, "file")?), &p["value"]).map_err(err)?;
                Value::Null
            }
            "identity" => json!(cleanup::identity(dir()?).map_err(err)?),
            "record" => {
                self.record(dir()?, p["local"] == true, p["identity"].as_str())
                    .map_err(err)?;
                Value::Null
            }
            "probe" => self.probe(&self.expand(text(&p, "dir")?)).map_err(err)?,
            "inactive" => return cleanup::inactive(Path::new(text(&p, "socket")?)),
            "pending" => {
                if p["registry"] == true && !self.loaded_all {
                    return Ok(json!([]));
                }
                self.pending(
                    p["localOff"]
                        .as_str()
                        .map(Path::new)
                        .or_else(|| self.local_off.as_ref().map(|off| off.dir.as_path())),
                )
                .map_err(err)?
            }
            "finish" => {
                let active;
                let defs = if let Some(items) = p["active"].as_array() {
                    active = serde_json::from_value::<Vec<Floor>>(Value::Array(items.clone()))
                        .map_err(|e| e.to_string())?;
                    &active
                } else {
                    &self.defs
                };
                self.finish(
                    dir()?,
                    defs,
                    p["home"].as_str().map(Path::new).unwrap_or(&self.home),
                    &p["stopped"],
                )
                .map_err(err)?;
                Value::Null
            }
            _ => return Err(format!("Unknown building action {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worktree_discovery_reads_common_origin_and_never_stores_credentials() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join(".shared/trees/one")).unwrap();
        fs::write(
            root.join(".shared/config"),
            "[remote \"origin\"]\nurl = https://name:token@gitlab.com/org/group/api.git",
        )
        .unwrap();
        fs::write(root.join(".shared/trees/one/commondir"), "../..\n").unwrap();
        fs::create_dir(root.join("one")).unwrap();
        fs::write(root.join("one/.git"), "gitdir: ../.shared/trees/one\n").unwrap();
        fs::create_dir_all(root.join("one/nested/.git")).unwrap();
        fs::create_dir_all(root.join("node_modules/dep/.git")).unwrap();
        let repos = repos::find(root);
        assert_eq!(repos.as_array().unwrap().len(), 1);
        assert_eq!(repos[0]["repo"], "gitlab.com/org/group/api");
        assert_eq!(repos[0]["forge"], "gitlab");
        assert!(!repos.to_string().contains("token"));
    }

    #[test]
    fn preferences_and_local_opt_out_survive_restart() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let local = root.join("user project");
        fs::create_dir(&local).unwrap();
        let init = json!({"office":root,"home":root,"projects":root,"registry":true});
        let mut b = Building::new(init.clone()).unwrap();
        assert!(b.set_projects("~/user project", "sam").is_null());
        let f = b.ensure_local(local.clone(), "sam").unwrap();
        assert_eq!(f.id, "user-project");
        assert_eq!(b.remove(&f.id, "sam", None)["opened"], true);
        let mut b = Building::new(init.clone()).unwrap();
        assert_eq!(b.projects(), local);
        assert!(b.ensure_local(local.clone(), "sam").is_none());
        assert_eq!(b.add("~/user project", "sam", &Value::Null)["id"], f.id);
        assert_eq!(b.local_id.as_deref(), Some(f.id.as_str()));
        assert!(!root.join("local-floor.json").exists());
        assert!(b.set_projects("", "sam").is_null());
        assert_eq!(Building::new(init).unwrap().projects(), root);
    }

    #[cfg(unix)]
    #[test]
    fn reorder_moves_aliases_together_and_keeps_registry_private() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::create_dir(root.join("first")).unwrap();
        symlink(root.join("first"), root.join("alias")).unwrap();
        let path = root.join("floors.json");
        let saved = ["first", "second", "alias"].map(|id| json!({"dir":root.join(id),"id":id}));
        fs::write(&path, serde_json::to_vec(&saved).unwrap()).unwrap();
        let mut b = Building::new(json!({"registry":true,"office":root})).unwrap();
        assert!(b.reorder("first", None).is_null());
        assert_eq!(
            b.defs.iter().map(|f| f.id.as_str()).collect::<Vec<_>>(),
            ["second", "first", "alias"]
        );
        assert_eq!(path.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    }
}
