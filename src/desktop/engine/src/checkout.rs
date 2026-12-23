//! Git floor and linked worktree operations. The caller selects a domain
//! operation, never a program or an arbitrary list of Git arguments.
mod branches;
mod create;
mod existing;
mod setup;

use crate::building::process::run;
use serde_json::{Value as V, json};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

type Res<T> = Result<T, String>;
const HOME: &str = ".droid-office/worktrees";
const MIB: usize = 1024 * 1024;
pub struct Checkout {
    dir: PathBuf,
    ceiling: Option<PathBuf>,
    fetched: HashMap<String, u64>,
    last_error: Option<String>,
    pending: Option<create::Fork>,
}
fn text<'a>(v: &'a V, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}
fn strings(v: &V) -> Vec<&str> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
        .collect()
}
fn real(p: &Path) -> PathBuf {
    let resolved = fs::canonicalize(p)
        .or_else(|_| std::path::absolute(p))
        .unwrap_or_else(|_| p.into());
    #[cfg(windows)]
    {
        let s = resolved.to_string_lossy();
        if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{unc}"));
        }
        if let Some(s) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(s);
        }
    }
    resolved
}
fn path(p: &Path) -> Res<&str> {
    p.to_str().ok_or_else(|| "Invalid path encoding".into())
}
fn last(e: &str) -> &str {
    e.trim().lines().next_back().unwrap_or("git failed")
}
fn err(e: std::io::Error) -> String {
    e.to_string()
}
fn valid(s: &str) -> bool {
    !s.is_empty() && !s.starts_with('-') && !s.contains('\0')
}
fn plural(n: usize) -> &'static str {
    if n == 1 { "" } else { "s" }
}
fn single(s: &str) -> bool {
    !matches!(s, "" | "." | ".." | ".git") && !s.contains(['/', '\\', '\0', ':'])
}

impl Checkout {
    pub fn new(init: V) -> Res<Self> {
        let dir = real(Path::new(init["dir"].as_str().unwrap_or(".")));
        let ceiling = (init["plain"] == true).then(|| dir.parent().unwrap_or(&dir).to_owned());
        Ok(Self {
            dir,
            ceiling,
            fetched: HashMap::new(),
            last_error: None,
            pending: None,
        })
    }
    pub fn call(&mut self, action: &str, p: V) -> Res<V> {
        let branch = text(&p, "branch");
        let cwd = p["cwd"].as_str().map(Path::new).unwrap_or(&self.dir);
        let wt = &p["wt"];
        Ok(match action {
            "ceiling" => json!(self.ceiling),
            "commonDir" => json!(self.common(&self.dir)),
            "currentBranch" => json!(self.current()),
            "defaultBranch" => json!(self.default_branch()),
            "startOf" => self.start(&p)?,
            "resolve" => self.resolve(text(&p, "ref"), cwd).unwrap_or_default(),
            "prepareFetch" => json!(self.prepare_fetch(&p, cwd)),
            "fetch" => json!(self.fetch(branch).err()),
            "finishFetch" => self.finish_fetch(&p),
            "freshen" => self.freshen(&p)?,
            "delivered" => json!(self.delivered(&p)),
            "caughtUp" => self.caught_up(p),
            "pushedBranch" => json!(
                strings(&p["candidates"])
                    .into_iter()
                    .find(|c| !c.is_empty() && *c != text(&p, "not") && self.remote(c).is_some())
            ),
            "branchState" => json!(if self.local(branch).is_some() {
                "here"
            } else if self.remote(branch).is_some() {
                "origin"
            } else {
                "gone"
            }),
            "hasBranch" => json!(self.local(branch).is_some()),
            "ownership" => self.ownership(branch)?,
            "create" => self.create(&p).unwrap_or_else(|why| {
                json!(format!("Could not create a git worktree: {}", last(&why)))
            }),
            "beginFork" => self.begin_fork(&p).unwrap_or_else(V::String),
            "finishFork" => self.finish_fork(p),
            "branchOf" => json!(self.branch_of(wt)),
            "madeSince" => json!(self.made_since(branch, text(&p, "than"))),
            "followed" => self.follow(wt).unwrap_or_default(),
            "wouldLose" => json!(self.would_lose(branch, &strings(&p["besides"]))),
            "inspect" => self.inspect(wt, text(&p, "landed")),
            "sendHome" => self
                .send_home(wt, p["cleanup"] == "all")
                .unwrap_or_else(|e| json!({"error":last(&e)})),
            "removeClean" => self
                .remove_clean(wt, &p)
                .unwrap_or_else(|e| json!({"error":last(&e)})),
            "list" => self.list()?,
            "owns" => json!(self.owns(Path::new(text(&p, "abs")))),
            "describe" => json!(existing::describe(&p)),
            _ => return self.setup(action, &p),
        })
    }
    fn raw(&self, cwd: &Path, args: &[&str], timeout: u64, max: usize) -> Res<Vec<u8>> {
        let mut cmd = Command::new("git");
        cmd.args(args)
            .current_dir(cwd)
            .env("GIT_TERMINAL_PROMPT", "0");
        if let Some(ref ceiling) = self.ceiling {
            let mut paths = vec![ceiling.clone()];
            if let Some(old) = std::env::var_os("GIT_CEILING_DIRECTORIES") {
                paths.extend(std::env::split_paths(&old))
            }
            cmd.env(
                "GIT_CEILING_DIRECTORIES",
                std::env::join_paths(paths).map_err(|e| e.to_string())?,
            );
        }
        if timeout == 5 {
            cmd.env("GIT_NO_LAZY_FETCH", "1");
        }
        if args
            .first()
            .is_some_and(|v| matches!(*v, "status" | "diff" | "ls-files"))
        {
            cmd.env("GIT_OPTIONAL_LOCKS", "0");
        }
        let out = run(&mut cmd, Duration::from_secs(timeout), max, false).map_err(err)?;
        if out.status.success() {
            Ok(out.stdout)
        } else {
            let e = String::from_utf8_lossy(&out.stderr);
            Err(if e.trim().is_empty() {
                "git failed".to_owned()
            } else {
                e.trim().to_owned()
            })
        }
    }
    fn at(&self, cwd: &Path, args: &[&str]) -> Res<String> {
        Ok(String::from_utf8_lossy(&self.raw(cwd, args, 20, 16 * MIB)?)
            .trim()
            .into())
    }
    fn git(&self, args: &[&str]) -> Res<String> {
        self.at(&self.dir, args)
    }
    fn commit(&self, cwd: &Path, r: &str) -> Option<String> {
        self.at(
            cwd,
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                "--end-of-options",
                &format!("{r}^{{commit}}"),
            ],
        )
        .ok()
    }
    fn local(&self, b: &str) -> Option<String> {
        self.commit(&self.dir, &format!("refs/heads/{b}"))
    }
    fn remote(&self, b: &str) -> Option<String> {
        self.commit(&self.dir, &format!("refs/remotes/origin/{b}"))
    }
    fn ancestor(&self, a: &str, b: &str) -> bool {
        valid(a) && valid(b) && self.git(&["merge-base", "--is-ancestor", a, b]).is_ok()
    }
    fn dirs(&self, dir: &Path) -> Option<(PathBuf, PathBuf)> {
        if self.ceiling.is_some() {
            return None;
        }
        let dot = dir.join(".git");
        if dot.is_dir() {
            return Some((dot.clone(), dot));
        }
        if !dot.is_file() {
            return None;
        }
        let git = dir.join(
            fs::read_to_string(dot)
                .ok()?
                .trim()
                .strip_prefix("gitdir:")?
                .trim(),
        );
        let common = git.join("commondir");
        let common = if common.exists() {
            git.join(fs::read_to_string(common).ok()?.trim())
        } else {
            git.clone()
        };
        Some((git, common))
    }
    fn common(&self, dir: &Path) -> Option<PathBuf> {
        if let Some((_, common)) = self.dirs(dir) {
            return Some(real(&common));
        }
        Some(real(&dir.join(
            self.at(dir, &["rev-parse", "--git-common-dir"]).ok()?,
        )))
    }
    fn current(&self) -> Option<String> {
        if let Some((git, _)) = self.dirs(&self.dir)
            && let Ok(s) = fs::read_to_string(git.join("HEAD"))
        {
            return Some(
                s.trim()
                    .strip_prefix("ref:")?
                    .trim()
                    .strip_prefix("refs/heads/")?
                    .to_owned(),
            );
        }
        self.at(&self.dir, &["rev-parse", "--abbrev-ref", "HEAD"])
            .ok()
            .filter(|b| b != "HEAD")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_plans_are_private_and_cannot_escape_the_data_directory() {
        let tmp = tempfile::tempdir().unwrap();
        let mut c = Checkout::new(json!({"dir":tmp.path()})).unwrap();
        let step = json!({"setup":"npm ci","copy":["/.env"]});
        let key = c.call("planKey", step.clone()).unwrap();
        let mut p = json!({"dir":tmp.path(),"workerId":"../outside","steps":[step]});
        assert!(c.call("writePlan", p.clone()).is_err());
        assert!(!tmp.path().join("outside.json").exists());
        p["workerId"] = json!("test");
        let file = c.call("writePlan", p).unwrap();
        let file = Path::new(file.as_str().unwrap());
        let plan: V = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        assert_eq!(plan["key"], key);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(file.metadata().unwrap().permissions().mode() & 0o077, 0);
        }
    }
    #[test]
    fn invalid_inputs_do_not_trigger_git_argument_parsing() {
        let tmp = tempfile::tempdir().unwrap();
        let mut c = Checkout::new(json!({"dir":tmp.path()})).unwrap();
        assert_eq!(
            c.call("setupInputs", json!({"dir":tmp.path(),"base":"--help"}))
                .unwrap_err(),
            "invalid commit"
        );
        assert_eq!(
            c.count(&["--all"], &["HEAD"], true).unwrap_err(),
            "invalid revision"
        );
        assert_eq!(
            c.call("prepareFetch", json!({"ref":"origin/--upload-pack=other"}))
                .unwrap(),
            V::Null
        );
    }
    #[test]
    fn plain_floor_never_discovers_parent_git_repository() {
        let tmp = tempfile::tempdir().unwrap();
        let mut repo = Checkout::new(json!({"dir":tmp.path()})).unwrap();
        repo.git(&["init", "-q", "-b", "main"]).unwrap();
        assert_eq!(repo.call("currentBranch", V::Null).unwrap(), "main");
        let child = tmp.path().join("plain");
        fs::create_dir(&child).unwrap();
        let mut inner = Checkout::new(json!({"dir":child,"plain":true})).unwrap();
        assert_eq!(inner.call("commonDir", V::Null).unwrap(), V::Null);
    }
}
