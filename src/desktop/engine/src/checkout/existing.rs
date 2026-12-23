use super::*;

pub(super) fn describe(s: &V) -> String {
    if let Some(why) = s["error"].as_str() {
        return format!("could not check it ({why})");
    }
    let mut parts = Vec::new();
    for (key, what) in [
        ("dirty", "uncommitted change"),
        ("unpushed", "unpushed commit"),
    ] {
        if let Some(n) = s[key].as_u64()
            && n > 0
        {
            parts.push(format!("{n} {what}{}", plural(n as usize)))
        }
    }
    parts.join(", ")
}
fn under(root: &Path, dir: &Path) -> bool {
    dir != root && dir.starts_with(root)
}
fn within_office(abs: &Path) -> bool {
    abs.ancestors().skip(1).any(|a| a.ends_with(HOME))
}
impl Checkout {
    pub(super) fn owns(&self, abs: &Path) -> bool {
        under(&self.dir.join(HOME), &real(abs))
    }
    fn target(&self, wt: &V) -> Option<PathBuf> {
        wt["path"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| self.dir.join(s))
    }
    // Workspaces may put one repository's linked worktree in a sibling
    // project's office. Check both the canonical location and registration.
    pub(super) fn validate_target(&self, target: &Path) -> Res<()> {
        let abs = real(target);
        if target.is_symlink()
            || abs == self.dir
            || !within_office(&abs)
            || !abs.join(".git").is_file()
        {
            return Err(
                "refusing to remove the main checkout or a worktree outside the owning office"
                    .into(),
            );
        }
        let common = self.common(&self.dir).ok_or("missing repository")?;
        if real(&abs.join(self.at(&abs, &["rev-parse", "--git-common-dir"])?)) != common {
            return Err("the worktree belongs to a different repository".into());
        }
        if !self
            .registered()?
            .split('\0')
            .filter_map(|line| line.strip_prefix("worktree "))
            .skip(1)
            .any(|name| real(Path::new(name)) == abs)
        {
            return Err("not a registered linked worktree".into());
        }
        Ok(())
    }
    pub(super) fn branch_of(&self, wt: &V) -> Option<String> {
        let abs = self.target(wt)?;
        self.at(&abs, &["rev-parse", "--abbrev-ref", "HEAD"])
            .ok()
            .filter(|s| !s.is_empty() && s != "HEAD")
    }
    fn created(&self, b: &str) -> Option<u64> {
        let log = self
            .git(&[
                "log",
                "-g",
                "--date=unix",
                "--format=%gd %gs",
                &format!("refs/heads/{b}"),
                "--",
            ])
            .ok()?;
        log.lines()
            .next_back()?
            .split_once("@{")?
            .1
            .split_once("} branch: Created from ")?
            .0
            .parse()
            .ok()
    }
    pub(super) fn made_since(&self, b: &str, than: &str) -> bool {
        matches!((self.created(b),self.created(than)),(Some(a),Some(b)) if a>=b)
    }
    pub(super) fn follow(&self, wt: &V) -> Option<V> {
        let live = self.branch_of(wt)?;
        let b = text(wt, "branch");
        let mut made = wt["made"].as_str().or_else(|| (live != b).then_some(b));
        if let Some(old) = made
            && (old == live
                || self
                    .git(&[
                        "log",
                        "-g",
                        "--format=%gs",
                        &format!("refs/heads/{live}"),
                        "--",
                    ])
                    .is_ok_and(|log| {
                        let rename =
                            format!("Branch: renamed refs/heads/{old} to refs/heads/{live}");
                        log.lines().any(|line| line == rename)
                    }))
        {
            made = None
        }
        if live == b && made == wt["made"].as_str() {
            return None;
        }
        let mut result = wt.clone();
        result["branch"] = json!(live);
        if let Some(m) = made {
            result["made"] = json!(m)
        } else {
            result.as_object_mut()?.remove("made");
        }
        Some(result)
    }
    pub(super) fn count(&self, tips: &[&str], besides: &[&str], remotes: bool) -> Res<usize> {
        if tips.iter().chain(besides).any(|s| !valid(s)) {
            return Err("invalid revision".into());
        }
        let mut args = vec!["rev-list", "--count"];
        args.extend_from_slice(tips);
        args.push("--not");
        if remotes {
            args.push("--remotes")
        }
        args.extend_from_slice(besides);
        args.push("--");
        self.git(&args)?
            .parse()
            .map_err(|_| "Invalid Git revision count".into())
    }
    pub(super) fn would_lose(&self, b: &str, besides: &[&str]) -> String {
        let mut exclude = vec!["HEAD"];
        exclude.extend_from_slice(besides);
        match self.count(&[b], &exclude, true) {
            Ok(n) => describe(&json!({"unpushed":n})),
            Err(e) => describe(&json!({"error":last(&e)})),
        }
    }
    pub(super) fn inspect(&self, wt: &V, landed: &str) -> V {
        let abs = self.target(wt).filter(|d| d.exists());
        let mut state = json!({"exists":abs.is_some(),"dirty":0,"ahead":0,"unpushed":0});
        let result = (|| -> Res<()> {
            let mut tips = vec![text(wt, "branch")];
            let head;
            if let Some(ref dir) = abs {
                state["dirty"] = json!(self.at(dir, &["status", "--porcelain"])?.lines().count());
                head = self.commit(dir, "HEAD");
                if let Some(ref sha) = head {
                    tips.push(sha)
                }
            }
            if let Some(m) = wt["made"].as_str()
                && wt["branch"] != m
                && self.local(m).is_some()
            {
                tips.push(m)
            }
            let mut besides = vec!["HEAD"];
            if (40..=64).contains(&landed.len())
                && landed
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                && self.commit(&self.dir, landed).is_some()
            {
                besides.push(landed)
            }
            let n = self.count(&tips, &besides, true)?;
            state["unpushed"] = json!(n);
            state["ahead"] = json!(
                self.count(&tips, &[wt["base"].as_str().unwrap_or("HEAD")], false)
                    .unwrap_or(n)
            );
            Ok(())
        })();
        if let Err(e) = result {
            state["error"] = json!(last(&e))
        }
        state
    }
    pub(super) fn remove_clean(&self, wt: &V, p: &V) -> Res<V> {
        let home = real(Path::new(text(p, "home"))).join(HOME);
        let abs = self.target(wt).filter(|d| under(&home, &real(d))).ok_or(
            "refusing to remove the main checkout or a worktree outside the owning office",
        )?;
        self.validate_target(&abs)?;
        let b = self
            .branch_of(wt)
            .ok_or("keep a detached worktree until its commits are on a local branch")?;
        if !self
            .at(&abs, &["status", "--porcelain", "--untracked-files=normal"])?
            .is_empty()
        {
            return Err(
                "worktree has uncommitted changes; commit them or keep the worktree".into(),
            );
        }
        self.git(&["worktree", "remove", path(&abs)?])?;
        let owner = &p["ownership"];
        let note = if p["keepBranch"] == true {
            format!("Removed worktree; kept branch {b}")
        } else if self.current().as_ref() == Some(&b)
            || (owner["branch"] != b && strings(&owner["existing"]).contains(&b.as_str()))
        {
            format!("Removed worktree; kept pre-existing branch {b}")
        } else if self.git(&["branch", "-d", "--", &b]).is_err() {
            format!("Removed worktree; kept branch {b} because Git refused safe deletion")
        } else {
            format!("Removed worktree and branch {b}")
        };
        Ok(json!({"note":note}))
    }
    pub(super) fn send_home(&self, wt: &V, mut all: bool) -> Res<V> {
        let target = self.target(wt);
        if let Some(ref abs) = target
            && abs.try_exists().map_err(err)?
        {
            self.validate_target(abs)?
        }
        let cur = self.follow(wt).unwrap_or_else(|| wt.clone());
        let mut branch = text(&cur, "branch");
        let mut extra = None;
        let mut kept = None;
        let mut why = String::new();
        if !all {
            kept = Some(branch)
        } else if let Some(m) = cur["made"].as_str() {
            if self.local(m).is_none() {
                all = false;
                kept = Some(branch)
            } else {
                let work = self.would_lose(m, &[branch]);
                if !work.is_empty() {
                    kept = Some(m);
                    why = format!(" — it has {work}")
                }
                if self.made_since(branch, m) {
                    if work.is_empty() && m != branch {
                        extra = Some(m)
                    }
                } else if work.is_empty() {
                    branch = m
                } else {
                    all = false
                }
            }
        }
        let mut note = if all {
            format!("worktree and branch {branch}")
        } else {
            "worktree".into()
        };
        if let Some(b) = kept {
            note += &format!("{} and kept branch {b}{why}", if all { "," } else { "" })
        }
        if let Some(abs) = target
            && abs.exists()
        {
            // Explicit discard may include uncommitted changes. Never fall back
            // to recursive removal if Git cannot confirm the worktree.
            self.git(&["worktree", "remove", "--force", "--force", path(&abs)?])?;
        }
        self.git(&["worktree", "prune"])?;
        if all {
            self.git(&["branch", "-D", "--", branch])?;
            if let Some(b) = extra {
                let _ = self.git(&["branch", "-D", "--", b]);
            }
        }
        Ok(json!({"note":note}))
    }
    fn registered(&self) -> Res<String> {
        self.git(&["worktree", "list", "--porcelain", "-z"])
    }
    pub(super) fn list(&self) -> Res<V> {
        let home = self.dir.join(HOME);
        let mut worktrees = vec![];
        let mut elsewhere = vec![];
        let mut known = vec![];
        for record in self.registered()?.split("\0\0") {
            let mut fields = record.split('\0');
            let Some(name) = fields.next().and_then(|s| s.strip_prefix("worktree ")) else {
                continue;
            };
            let abs = real(Path::new(name));
            let mut entry = json!({"head":""});
            for s in fields {
                if let Some(h) = s.strip_prefix("HEAD ") {
                    entry["head"] = json!(h)
                }
                if let Some(b) = s.strip_prefix("branch refs/heads/") {
                    entry["branch"] = json!(b)
                }
            }
            if under(&home, &abs) {
                entry["path"] = json!(abs.strip_prefix(&self.dir).map_err(|e| e.to_string())?);
                worktrees.push(entry);
                known.push(abs)
            } else if text(&entry, "branch").starts_with("office/") {
                elsewhere.push(json!([entry["branch"], abs]))
            }
        }
        let refs = self.git(&[
            "for-each-ref",
            "--format=%(refname:strip=2)",
            "refs/heads/office/",
        ])?;
        let mut strays = Vec::new();
        if home.exists() {
            for entry in fs::read_dir(&home).map_err(err)? {
                let entry = entry.map_err(err)?;
                if entry.file_type().map_err(err)?.is_dir()
                    && !known.iter().any(|k| k.starts_with(entry.path()))
                {
                    strays.push(PathBuf::from(HOME).join(entry.file_name()));
                }
            }
        }
        strays.sort();
        Ok(
            json!({"worktrees":worktrees,"elsewhere":elsewhere,"branches":refs.lines().collect::<Vec<_>>(),"strays":strays}),
        )
    }
}
