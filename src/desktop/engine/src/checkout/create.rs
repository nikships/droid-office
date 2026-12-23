use super::*;
use std::{
    io::{self, Write},
    path::Component,
};

pub(super) struct Fork {
    source: PathBuf,
    staged: Vec<u8>,
    unstaged: Vec<u8>,
    untracked: Vec<PathBuf>,
}

fn destination(p: &V) -> Res<(PathBuf, PathBuf)> {
    let root = real(Path::new(text(p, "root")));
    let slug = text(p, "slug");
    let sub = text(p, "sub");
    if !single(slug) || (!sub.is_empty() && !single(sub)) {
        return Err("invalid worktree name".into());
    }
    let mut rel = PathBuf::from(HOME).join(slug);
    if !sub.is_empty() {
        rel.push(sub)
    }
    let mut target = root;
    for part in rel.components() {
        target.push(part);
        if target.is_symlink() {
            return Err("refusing to follow a symlink in the worktree path".into());
        }
    }
    Ok((target, rel))
}

fn copy_untracked(from: &Path, to: &Path, file: &Path) -> Res<()> {
    let bad = "unsafe path in untracked file";
    if !file
        .components()
        .all(|p| matches!(p,Component::Normal(n) if n!=".git" && n!=".droid-office"))
    {
        return Err(bad.into());
    }
    let mut src = from.to_owned();
    let mut dst = to.to_owned();
    for dir in file.parent().ok_or(bad)?.components() {
        src.push(dir);
        dst.push(dir);
        if src.is_symlink() || dst.is_symlink() {
            return Err(bad.into());
        }
        if !dst.exists() {
            fs::create_dir(&dst).map_err(err)?
        }
    }
    let src = from.join(file);
    let dst = to.join(file);
    let st = src.symlink_metadata().map_err(err)?;
    if st.is_symlink() {
        let target = fs::read_link(&src).map_err(err)?;
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, dst).map_err(err)?;
        #[cfg(windows)]
        if src.is_dir() {
            std::os::windows::fs::symlink_dir(target, dst)
        } else {
            std::os::windows::fs::symlink_file(target, dst)
        }
        .map_err(err)?;
    } else if st.is_file() {
        let mut input = fs::File::open(src).map_err(err)?;
        let mut output = fs::File::create_new(dst).map_err(err)?;
        io::copy(&mut input, &mut output).map_err(err)?;
        output.set_permissions(st.permissions()).map_err(err)?;
    } else {
        return Err("unsupported untracked file type".into());
    }
    Ok(())
}

impl Checkout {
    pub(super) fn ownership(&self, b: &str) -> Res<V> {
        let refs = self.git(&["for-each-ref", "--format=%(refname:strip=2)", "refs/heads"])?;
        Ok(json!({"branch":b,"existing":refs.lines().filter(|name|*name!=b).collect::<Vec<_>>()}))
    }
    pub(super) fn create(&self, p: &V) -> Res<V> {
        let mut out = self.start(&p["start"])?;
        let (target, rel) = destination(p)?;
        let b = p["requestedBranch"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| format!("office/{}", text(p, "slug")));
        if !valid(&b) || !valid(text(&out, "base")) {
            return Err("invalid branch or base".into());
        }
        if self.git(&["check-ref-format", "--branch", &b])? != b {
            return Err("invalid branch".into());
        }
        let ownership =
            if let Some(existing) = out.as_object_mut().and_then(|o| o.remove("existingHeads")) {
                json!({"branch":b,"existing":existing})
            } else {
                self.ownership(&b)?
            };
        self.git(&[
            "worktree",
            "add",
            "-b",
            &b,
            path(&target)?,
            text(&out, "base"),
        ])?;
        out["path"] = json!(rel);
        out["branch"] = json!(b);
        out["ownership"] = ownership;
        Ok(out)
    }
    pub(super) fn begin_fork(&mut self, p: &V) -> Res<V> {
        self.pending = None;
        let source = real(Path::new(text(p, "source")));
        let at = self
            .resolve("HEAD", &source)
            .filter(|_| {
                self.common(&source)
                    .is_some_and(|d| Some(d) == self.common(&self.dir))
            })
            .ok_or("The source is not a worktree of this repository")?;
        let read = |args: &[&str]| {
            self.raw(&source, args, 20, 64 * MIB)
                .map_err(|e| format!("Could not fork the git worktree: {}", last(&e)))
        };
        if !read(&["diff", "--name-only", "--diff-filter=U"])?.is_empty() {
            return Err("Resolve the source worktree conflicts before forking".into());
        }
        for args in [
            &[
                "diff",
                "--cached",
                "--raw",
                "HEAD",
                "--ignore-submodules=none",
            ][..],
            &["diff", "--raw", "--ignore-submodules=none"],
        ] {
            if String::from_utf8_lossy(&read(args)?).lines().any(|line| {
                line.starts_with(':')
                    && line
                        .split_whitespace()
                        .take(2)
                        .any(|mode| mode.trim_start_matches(':') == "160000")
            }) {
                return Err("Commit or clean up submodule changes before forking".into());
            }
        }
        let staged = read(&[
            "diff",
            "--cached",
            "--binary",
            "--full-index",
            "--no-ext-diff",
            "--no-textconv",
            text(&at, "commit"),
            "--",
            ".",
            ":(exclude).droid-office",
        ])?;
        let unstaged = read(&[
            "diff",
            "--binary",
            "--full-index",
            "--no-ext-diff",
            "--no-textconv",
            "--",
            ".",
            ":(exclude).droid-office",
        ])?;
        let files = read(&[
            "ls-files",
            "--others",
            "--exclude-standard",
            "-z",
            "--",
            ".",
            ":(exclude).droid-office",
        ])?;
        let untracked = std::str::from_utf8(&files)
            .map_err(|_| "Unsupported file name in source")?
            .split('\0')
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .collect();
        // Keep patches in Rust. Creation is a separate public operation so a
        // caller can provision or reject a destination before applying them.
        self.pending = Some(Fork {
            source,
            staged,
            unstaged,
            untracked,
        });
        Ok(at)
    }
    fn apply_fork(&self, fork: Fork, target: &Path) -> Res<()> {
        for (index, bytes) in [(true, fork.staged), (false, fork.unstaged)] {
            if bytes.is_empty() {
                continue;
            }
            let mut patch = tempfile::NamedTempFile::new().map_err(err)?;
            patch.write_all(&bytes).map_err(err)?;
            let mut args = vec!["apply", "--binary"];
            if index {
                args.push("--index")
            }
            args.push(path(patch.path())?);
            self.at(target, &args)?;
        }
        for file in fork.untracked {
            copy_untracked(&fork.source, target, &file)?
        }
        Ok(())
    }
    pub(super) fn finish_fork(&mut self, mut p: V) -> V {
        let Some(fork) = self.pending.take() else {
            return json!("Missing fork snapshot");
        };
        let made = p["made"].take();
        if made.is_string() {
            return made;
        }
        let Ok((target, rel)) = destination(&p) else {
            return json!("Invalid fork destination");
        };
        let b = text(&made, "branch");
        if made["path"] != json!(rel)
            || b != format!("office/{}", text(&p, "slug"))
            || self.validate_target(&target).is_err()
        {
            return json!("Invalid fork destination");
        }
        if let Err(e) = self.apply_fork(fork, &target) {
            let cleanup = (|| -> Res<()> {
                self.validate_target(&target)?;
                if self.local(b).as_deref() != made["base"].as_str()
                    || self.at(&target, &["rev-parse", "--abbrev-ref", "HEAD"])? != b
                {
                    return Err("the fork changed while copying".into());
                }
                self.git(&["worktree", "remove", "--force", path(&target)?])?;
                self.git(&["branch", "-D", "--", b])?;
                Ok(())
            })()
            .err()
            .map(|why| format!("; could not clean up the incomplete fork: {}", last(&why)))
            .unwrap_or_default();
            return json!(format!(
                "Could not fork the git worktree: {}{cleanup}",
                last(&e)
            ));
        }
        made
    }
}
