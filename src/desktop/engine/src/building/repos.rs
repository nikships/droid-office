use super::*;
use std::process::Command;
use std::sync::OnceLock;

// Same normalization as shared/floors.ts. Persist only owner/repo or
// host/group/.../repo, never remote credentials, ports or query strings.
pub(super) fn normalize(raw: &str) -> Option<String> {
    let s = pattern!(r"(?i)^(https?://)[^/@\s]+@").replace(raw.trim(), "$1");
    if s.encode_utf16().count() > 400 {
        return None;
    }
    let (host,path)=if let Some(m)=pattern!(r"^(?:(?:https?|ssh|git)://)?(?:[a-zA-Z0-9_.~%-]+@)?([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})(?::[0-9]+)?[/:](.*)$").captures(&s){
        (Some(m[1].to_ascii_lowercase()),m.get(2)?.as_str())
    }else if s.contains('@') || pattern!(r"(?i)^[a-z]+://").is_match(&s) {return None;}
    else {(None,s.as_ref())};
    let path = path.split(['?', '#']).next()?.trim_matches('/');
    let host = host.as_deref().unwrap_or_else(|| {
        if path.split('/').count() >= 3 {
            "gitlab.com"
        } else {
            "github.com"
        }
    });
    let git = pattern!(r"(?i)\.git$");
    if host == "github.com" {
        let path = git.replace(path, "");
        let mut parts = path.split('/');
        let (owner, repo) = (parts.next()?, parts.next()?);
        return (pattern!(r"(?i-u)^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$").is_match(owner)
            && pattern!(r"(?i-u)^[a-z0-9_.-]{1,100}$").is_match(repo)
            && !matches!(repo, "." | ".."))
        .then(|| format!("{owner}/{repo}"));
    }
    if !pattern!(
        r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
    )
    .is_match(host)
    {
        return None;
    }
    let path = pattern!(r"/-(?:/.*)?$").replace(path, "");
    let path = git.replace(&path, "");
    let mut parts = path.split('/');
    ((2..=21).contains(&parts.clone().count())
        && parts.all(|p| {
            pattern!(r"(?i-u)^[a-z0-9_](?:[a-z0-9_.-]{0,253}[a-z0-9_-])?$").is_match(p)
                && !pattern!(r"(?i)\.(?:git|atom)$").is_match(p)
        }))
    .then(|| format!("{host}/{path}"))
}

fn remote(url: &str) -> Option<String> {
    let repo = normalize(url)?;
    if pattern!(r"(?i)github\.com[/:]").is_match(url) {
        return Some(repo);
    }
    let host = repo.split_once('/')?.0;
    if !host.contains('.') || !url.to_ascii_lowercase().contains(host) {
        return None;
    }
    if pattern!(r"(^|\.)gitlab\.").is_match(host) {
        return Some(repo);
    }
    static HOSTS: OnceLock<Vec<String>> = OnceLock::new();
    let hosts = HOSTS.get_or_init(|| {
        let (_, output) = super::clone::command(
            Command::new("glab")
                .args(["auth", "status"])
                .env("NO_COLOR", "1"),
            10,
        )
        .unwrap_or_default();
        output
            .lines()
            .map(|v| v.trim().to_ascii_lowercase())
            .filter(|v| pattern!(r"^[a-z0-9.-]+\.[a-z]{2,}(?::[0-9]+)?$").is_match(v))
            .collect()
    });
    hosts.iter().any(|h| h == host).then_some(repo)
}

pub(super) fn config_origin(dir: &Path) -> Option<String> {
    let dot = dir.join(".git");
    let mut conf = dot.join("config");
    if dot.is_file()
        && let Ok(pointer) = fs::read_to_string(&dot)
        && let Some(git) = pointer.trim().strip_prefix("gitdir:")
    {
        let git = dir.join(git.trim());
        let common = fs::read_to_string(git.join("commondir"))
            .map(|s| git.join(s.trim()))
            .unwrap_or(git);
        conf = common.join("config");
    }
    let mut origin = false;
    for line in fs::read_to_string(conf).ok()?.lines().map(str::trim) {
        if line.starts_with('[') {
            origin = pattern!(r#"^\[remote\s+"origin"\]"#).is_match(line);
        } else if origin && let Some(m) = pattern!(r"^url\s*=\s*(.+)$").captures(line) {
            return Some(m[1].trim().to_owned());
        }
    }
    None
}
pub(super) fn origin(dir: &Path) -> Option<String> {
    if !dir.join(".git").exists() {
        return None;
    }
    if let Some(repo) = config_origin(dir).as_deref().and_then(remote) {
        return Some(repo);
    }
    let (ok, url) = super::clone::command(
        Command::new("git")
            .args(["remote", "get-url", "origin"])
            .current_dir(dir),
        10,
    )
    .ok()?;
    if ok { remote(url.trim()) } else { None }
}

pub(super) fn find(root: &Path) -> Value {
    fn visit(found: &mut Vec<Value>, budget: &mut usize, dir: &Path, depth: usize) {
        if found.len() >= 1000 || *budget == 0 {
            return;
        }
        if let Ok(meta) = dir.join(".git").metadata() {
            let repo = config_origin(dir).as_deref().and_then(remote);
            let mut v = json!({"dir":dir,"name":repo.clone().unwrap_or_else(||basename(dir))});
            if let Some(repo) = repo {
                v["forge"] = json!(
                    if repo.split('/').next().unwrap_or_default().contains('.') {
                        "gitlab"
                    } else {
                        "github"
                    }
                );
                v["repo"] = json!(repo);
            }
            if let Ok(mtime) = meta.modified() {
                let dt = time::OffsetDateTime::from(mtime);
                v["activeAt"] = json!(format!(
                    "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
                    dt.year(),
                    dt.month() as u8,
                    dt.day(),
                    dt.hour(),
                    dt.minute(),
                    dt.second(),
                    dt.millisecond()
                ));
            }
            found.push(v);
            return;
        }
        if depth >= 4 {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut dirs = vec![];
        for entry in entries.flatten() {
            *budget -= 1;
            if *budget == 0 {
                return;
            }
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            if !name.starts_with('.')
                && !matches!(
                    name,
                    "node_modules"
                        | "Library"
                        | "Applications"
                        | "Movies"
                        | "Music"
                        | "Pictures"
                        | "Downloads"
                        | "AppData"
                )
                && entry.file_type().is_ok_and(|t| t.is_dir())
            {
                dirs.push(entry.path());
            }
        }
        dirs.sort();
        for path in dirs {
            visit(found, budget, &path, depth + 1);
        }
    }
    let mut found = Vec::new();
    let mut budget = 20_000;
    visit(&mut found, &mut budget, root, 0);
    Value::Array(found)
}

impl Building {
    pub(super) fn folders(&self, raw: &str) -> Value {
        let typed = if raw.trim().is_empty() {
            self.projects().into()
        } else {
            self.expand(raw)
        };
        if !typed.is_absolute() {
            return json!({"dir":self.projects(),"shown":self.shown(self.projects()),"git":false,"folders":[],"error":"Use a full path, like ~/Workspace"});
        }
        let dir = resolve(&typed);
        let git = dir.join(".git").exists();
        let mut base = json!({"dir":dir,"shown":self.shown(&dir),"git":git,"folders":[]});
        if let Some(up) = dir.parent() {
            base["parent"] = json!(up);
        }
        if dir.exists()
            && let Some(why) = self.problem(&dir, git)
        {
            base["blocked"] = json!(why);
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            base["error"] = json!(format!("{} can't be opened", self.shown(&dir)));
            return base;
        };
        let mut folders = Vec::new();
        for e in entries.flatten() {
            let Ok(name) = e.file_name().into_string() else {
                continue;
            };
            if !name.starts_with('.')
                && e.file_type()
                    .is_ok_and(|t| t.is_dir() || (t.is_symlink() && e.path().is_dir()))
            {
                folders.push(json!({"name":name,"dir":e.path(),"git":false}));
            }
        }
        base["folders"] = Value::Array(folders);
        base
    }
}
