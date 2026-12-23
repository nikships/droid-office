use super::*;
use std::collections::BTreeMap;

fn refusal(e: &str) -> String {
    let mut lines = e.lines();
    let Some(why) = lines.find_map(|s| {
        s.strip_prefix("error:")
            .or_else(|| s.strip_prefix("fatal:"))
    }) else {
        return last(e).to_owned();
    };
    let mut why = why.trim().trim_end_matches(':').to_owned();
    let files: Vec<_> = lines
        .filter(|l| l.starts_with('\t'))
        .map(str::trim)
        .collect();
    if !files.is_empty() {
        why += &format!(": {}", files[..3.min(files.len())].join(", "));
        if files.len() > 3 {
            why += &format!(" and {} more", files.len() - 3)
        }
    }
    why
}
fn working(names: &[&str]) -> String {
    match names.split_last() {
        Some((last, [])) => format!("{last} is working in it"),
        Some((last, rest)) => format!("{} and {last} are working in it", rest.join(", ")),
        None => String::new(),
    }
}
impl Checkout {
    pub(super) fn default_branch(&self) -> Option<String> {
        if let Ok(head) = self.git(&[
            "symbolic-ref",
            "--quiet",
            "--short",
            "refs/remotes/origin/HEAD",
        ]) && let Some(b) = head.strip_prefix("origin/")
            && !b.is_empty()
        {
            return Some(b.into());
        }
        ["main", "master"]
            .into_iter()
            .find(|b| self.remote(b).is_some() || self.local(b).is_some())
            .map(String::from)
    }
    pub(super) fn start(&self, start: &V) -> Res<V> {
        if start.is_object() {
            let mut out = json!({"base":start["commit"]});
            if start["branch"].is_string() {
                out["from"] = start["branch"].clone()
            }
            return Ok(out);
        }
        // One snapshot identifies both the starting commit and the branches
        // that predate this worker, even when the floor has thousands of refs.
        let mut heads = BTreeMap::new();
        let mut remotes = BTreeMap::new();
        let mut default = None;
        let refs = self
            .git(&[
                "for-each-ref",
                "--format=%(refname)%00%(objectname)%00%(symref)",
                "refs/heads/",
                "refs/remotes/origin/",
            ])
            .unwrap_or_default();
        for line in refs.lines() {
            let mut fields = line.split('\0');
            let (Some(name), Some(sha)) = (fields.next(), fields.next()) else {
                continue;
            };
            if name == "refs/remotes/origin/HEAD" {
                default = fields
                    .next()
                    .and_then(|s| s.strip_prefix("refs/remotes/origin/"))
            } else if let Some(b) = name.strip_prefix("refs/heads/") {
                heads.insert(b, sha);
            } else if let Some(b) = name.strip_prefix("refs/remotes/origin/") {
                remotes.insert(b, sha);
            }
        }
        let cur = self.current();
        let from = if start == "main" {
            default.or_else(|| {
                ["main", "master"]
                    .into_iter()
                    .find(|b| heads.contains_key(b) || remotes.contains_key(b))
            })
        } else {
            None
        }
        .or(cur.as_deref());
        let head = match cur.as_deref().and_then(|b| heads.get(b)) {
            Some(sha) => sha.to_string(),
            None => self.git(&["rev-parse", "HEAD"])?,
        };
        let mut out = json!({"base":head,"existingHeads":heads.keys().collect::<Vec<_>>()});
        let Some(b) = from else { return Ok(out) };
        out["from"] = json!(b);
        let local = if Some(b) == cur.as_deref() {
            Some(head.as_str())
        } else {
            heads.get(b).copied()
        };
        let Some(remote) = remotes.get(b) else {
            out["base"] = json!(local.unwrap_or(&head));
            return Ok(out);
        };
        out["base"] = json!(remote);
        if let Some(local) = local
            && local != *remote
            && !self.ancestor(local, remote)
        {
            if self.ancestor(remote, local) {
                out["base"] = json!(local)
            } else {
                let n = self.count(&[local], &[remote], false)?;
                out["note"] = json!(format!(
                    "starts from origin/{b}, without the {n} commit{} on {b} that origin doesn't have",
                    plural(n)
                ));
            }
        }
        Ok(out)
    }
    pub(super) fn resolve(&self, r: &str, cwd: &Path) -> Option<V> {
        if r == "HEAD" {
            let mut out = json!({"commit":self.commit(cwd,"HEAD")?});
            let b = self.at(cwd, &["rev-parse", "--abbrev-ref", "HEAD"]).ok()?;
            if b != "HEAD" {
                out["branch"] = json!(b)
            }
            return Some(out);
        }
        for (name, b) in [
            (format!("refs/heads/{r}"), Some(r)),
            (format!("refs/remotes/{r}"), r.strip_prefix("origin/")),
            (format!("refs/remotes/origin/{r}"), Some(r)),
            (r.to_owned(), None),
        ] {
            if let Some(sha) = self.commit(cwd, &name) {
                let mut at = json!({"commit":sha});
                if let Some(b) = b {
                    at["branch"] = json!(b)
                }
                return Some(at);
            }
        }
        None
    }
    pub(super) fn delivered(&self, p: &V) -> bool {
        let Some(b) = self.current() else {
            return false;
        };
        let Some(sha) = self.commit(&self.dir, "HEAD") else {
            return false;
        };
        self.default_branch().as_ref() != Some(&b)
            && p.as_array()
                .into_iter()
                .flatten()
                .any(|v| v["state"] == "MERGED" && v["headRefName"] == b && v["headRefOid"] == sha)
    }
    pub(super) fn caught_up(&self, mut p: V) -> V {
        if let Some(b) = p["branch"].as_str()
            && let Some(remote) = self.remote(b)
            && p["commit"] != remote
            && self.ancestor(text(&p, "commit"), &remote)
        {
            p["commit"] = json!(remote)
        }
        p
    }
    pub(super) fn prepare_fetch(&self, p: &V, cwd: &Path) -> Option<String> {
        let b = if let Some(r) = p["ref"].as_str() {
            if r == "HEAD" {
                return None;
            }
            if let Some(remote) = r
                .strip_prefix("origin/")
                .or_else(|| r.strip_prefix("refs/remotes/origin/"))
            {
                if remote == "HEAD" {
                    self.default_branch()?
                } else {
                    remote.into()
                }
            } else {
                if let Some(at) = self.resolve(r, cwd)
                    && (!at["branch"].is_string() || self.local(r).is_some())
                {
                    return None;
                }
                r.into()
            }
        } else if let Some(branch) = p["refresh"].as_str() {
            self.remote(branch)?;
            branch.into()
        } else if p["start"] == "main" {
            self.default_branch().or_else(|| self.current())?
        } else {
            self.current()?
        };
        if !valid(&b)
            || self
                .fetched
                .get(&b)
                .is_some_and(|t| p["now"].as_u64().unwrap_or_default().saturating_sub(*t) < 15_000)
        {
            return None;
        }
        self.git(&["check-ref-format", &format!("refs/heads/{b}")])
            .ok()?;
        self.git(&["remote", "get-url", "origin"])
            .ok()
            .filter(|s| !s.is_empty())?;
        Some(b)
    }
    pub(super) fn fetch(&self, b: &str) -> Res<()> {
        self.git(&["check-ref-format", &format!("refs/heads/{b}")])?;
        self.raw(
            &self.dir,
            &[
                "fetch",
                "--quiet",
                "--no-tags",
                "origin",
                &format!("+refs/heads/{b}:refs/remotes/origin/{b}"),
            ],
            15,
            16 * MIB,
        )
        .map(|_| ())
        .map_err(|e| {
            let reason = e
                .lines()
                .find(|l| l.starts_with("fatal:") || l.starts_with("error:"))
                .unwrap_or_else(|| last(&e));
            if reason.contains("://") || reason.contains('@') {
                "remote unavailable".into()
            } else {
                reason.into()
            }
        })
    }
    pub(super) fn finish_fetch(&mut self, p: &V) -> V {
        let b = text(p, "branch");
        self.fetched
            .insert(b.into(), p["now"].as_u64().unwrap_or_default());
        let error = p["error"].as_str().map(str::to_owned);
        let warn=error.as_ref().filter(|_|error!=self.last_error).map(|why|format!("droid-office: couldn't fetch origin/{b} in {}, so new workers start from what's here: {why}",self.dir.display()));
        self.last_error = error;
        json!(warn)
    }
    pub(super) fn freshen(&self, p: &V) -> Res<V> {
        let Some(b) = p["main"].as_str().filter(|s| valid(s)) else {
            return Ok(json!({}));
        };
        let mut out = json!({"main":b});
        let current = self.current();
        if let Some(ref cur) = current {
            out["branch"] = json!(cur)
        }
        let latest = self.remote(b);
        if current.as_deref() == Some(b)
            && latest.as_ref().is_none_or(|sha| {
                self.commit(&self.dir, "HEAD")
                    .is_some_and(|h| self.ancestor(sha, &h))
            })
        {
            return Ok(out);
        }
        let kept = |why: String| {
            let mut k = out.clone();
            k["kept"] = json!(why);
            Ok(k)
        };
        let busy = strings(&p["busy"]);
        if !busy.is_empty() {
            return kept(working(&busy));
        }
        let git = self.dirs(&self.dir).map(|(d, _)| d).or_else(|| {
            self.git(&["rev-parse", "--git-dir"])
                .ok()
                .map(|d| self.dir.join(d))
        });
        if git.is_some_and(|git| {
            [
                "MERGE_HEAD",
                "rebase-merge",
                "rebase-apply",
                "CHERRY_PICK_HEAD",
                "REVERT_HEAD",
                "BISECT_LOG",
            ]
            .iter()
            .any(|file| git.join(file).exists())
        }) {
            return kept("a merge, rebase or cherry-pick is under way there".into());
        }
        let Some(cur) = current else {
            return kept("it isn't on a branch".into());
        };
        if cur != b {
            let parked = strings(&p["parked"]);
            if !parked.is_empty() {
                return kept(working(&parked));
            }
            let dirty = self
                .git(&["status", "--porcelain", "--untracked-files=no"])?
                .lines()
                .count();
            if dirty > 0 {
                return kept(format!(
                    "it has {dirty} uncommitted change{} on {cur}",
                    plural(dirty)
                ));
            }
            let local = self.local(b);
            let mut switch = vec!["switch", "--quiet", "--no-overwrite-ignore"];
            let origin = format!("origin/{b}");
            if let Some(ref tip) = latest
                && local.as_ref().is_none_or(|l| self.ancestor(l, tip))
            {
                if local.is_some() {
                    // Use the actual SHA we checked, even if another fetch moves origin.
                    if self.local(b) != local {
                        return kept(format!("{b} changed during checkout"));
                    }
                    switch.extend(["-C", b, tip])
                } else {
                    switch.extend(["--create", b, "--track", &origin])
                }
            } else if local.is_some() {
                switch.push(b)
            } else {
                return kept(format!("it has no {b} branch"));
            }
            if let Err(e) = self.git(&switch) {
                return kept(format!("git wouldn't switch it to {b}: {}", refusal(&e)));
            }
            out["switchedFrom"] = json!(cur);
            out["branch"] = json!(b);
        }
        if let Some(tip) = latest
            && let Some(now) = self.commit(&self.dir, "HEAD")
            && !self.ancestor(&tip, &now)
        {
            if !self.ancestor(&now, &tip) {
                let n = self.count(&[&now], &[&tip], false)?;
                out["kept"] = json!(format!(
                    "{b} here has {n} commit{} that origin doesn't have, so it wasn't brought up to origin/{b}",
                    plural(n)
                ));
            } else if let Err(e) = self.git(&[
                "merge",
                "--ff-only",
                "--quiet",
                "--no-overwrite-ignore",
                &tip,
            ]) {
                out["kept"] = json!(format!(
                    "git wouldn't bring {b} up to origin/{b}: {}",
                    refusal(&e)
                ))
            }
        }
        Ok(out)
    }
}
