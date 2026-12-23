use super::*;
use std::{process::Command, time::Duration};
pub(super) fn command(cmd: &mut Command, timeout: u64) -> io::Result<(bool, String)> {
    match process::run(cmd, Duration::from_secs(timeout), 16384, true) {
        Ok(out) => Ok((
            out.status.success(),
            String::from_utf8_lossy(&out.stdout).trim().into(),
        )),
        Err(e) if e.kind() == io::ErrorKind::TimedOut => {
            Ok((false, "Cloning timed out after 5 minutes".into()))
        }
        Err(e) => Err(e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repo {
    name: String,
    repo: String,
    clone_url: String,
    forge: String,
    ssh: bool,
}
impl Repo {
    fn error(&self, raw: &str) -> String {
        let (site, cli) = if self.forge == "gitlab" {
            ("GitLab", "glab")
        } else {
            ("GitHub", "gh")
        };
        let repo = &self.repo;
        if pattern!(r"(?i)timed out").is_match(raw) {
            return format!(
                "Cloning {repo} timed out. Try again or clone it manually in a terminal."
            );
        }
        if pattern!(r"(?i)permission denied \(publickey\)|host key verification failed")
            .is_match(raw)
        {
            return format!(
                "SSH authentication failed for {repo}. Check your SSH key on the office's machine, or paste the HTTPS URL instead."
            );
        }
        if pattern!(r"(?i)authentication failed|could not read username|terminal prompts disabled|invalid username or token|unauthorized|no token").is_match(raw){
            return format!("Couldn't authenticate with {site} to clone {repo}. Sign in with \x60{cli} auth login\x60 or configure git credentials on the office's machine.");
        }
        if pattern!(r"(?i)repository not found|project not found|does not exist|could not resolve to a repository|404").is_match(raw){
            if self.ssh{return format!("Couldn't find {repo} on {site}. Check the URL and your SSH access to the repository.");}
            return format!("Couldn't find {repo} on {site}. Check the URL and your {site} access (sign in with \x60{cli} auth login\x60 for private repositories).");
        }
        if pattern!(
            r"(?i)could not resolve host|unable to access|failed to connect|network is unreachable"
        )
        .is_match(raw)
        {
            return format!(
                "Couldn't reach {site} to clone {repo}. Check the office's network connection."
            );
        }
        let mut lines = raw
            .lines()
            .rev()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.to_ascii_lowercase().starts_with("cloning into "))
            .take(2)
            .collect::<Vec<_>>();
        lines.reverse();
        if lines.is_empty() {
            format!("Couldn't clone {repo}")
        } else {
            format!("Couldn't clone {repo}: {}", lines.join(" "))
        }
    }
}

impl Building {
    pub(super) fn reserve(&mut self, parsed: &Value) -> Result<Value, String> {
        let repo: Repo = serde_json::from_value(parsed.clone()).map_err(|e| e.to_string())?;
        let root = resolve(self.projects());
        let target = root.join(&repo.name);
        if repo.name.is_empty()
            || !matches!(
                Path::new(&repo.name).components().next(),
                Some(Component::Normal(_))
            )
            || target.parent() != Some(&root)
        {
            return Ok(json!("Invalid repository name"));
        }
        let shown = self.shown(&target);
        if self.cloning.contains(&target) {
            return Ok(json!(format!("Already cloning {} into {shown}", repo.repo)));
        }
        if target.symlink_metadata().is_ok() {
            if let Some(existing) = repos::origin(&target) {
                if existing.eq_ignore_ascii_case(&repo.repo) {
                    return Ok(json!({"target":target,"reuse":true}));
                }
                return Ok(json!(format!(
                    "{shown} already exists ({existing}). Pick another workspace folder or add it directly."
                )));
            }
            return Ok(json!(format!(
                "{shown} already exists. Remove or rename it, or pick another workspace folder."
            )));
        }
        if self.list().len() >= self.max {
            return Ok(json!(format!("The building is full ({} floors)", self.max)));
        }
        if !root.exists()
            && let Err(e) = fs::create_dir_all(&root)
        {
            return Ok(json!(format!("Couldn't create {}: {e}", self.shown(&root))));
        }
        if !root.is_dir() {
            return Ok(json!(format!("{} isn't a folder", self.shown(&root))));
        }
        if !accessible(&root, true) {
            return Ok(json!(format!(
                "{} isn't a folder the office can write to",
                self.shown(&root)
            )));
        }
        self.cloning.insert(target.clone());
        Ok(json!({"target":target,"parsed":parsed}))
    }
}

pub(super) fn run(payload: &Value) -> Result<Value, String> {
    let target = Path::new(text(payload, "target")?);
    let root = target.parent().ok_or("Invalid clone destination")?;
    let repo: Repo =
        serde_json::from_value(payload["parsed"].clone()).map_err(|e| e.to_string())?;
    // Own only the private staging directory. A failed clone must never
    // recursively delete a checkout created by another process in the meantime.
    let staging = tempfile::Builder::new()
        .prefix(".office-clone-")
        .tempdir_in(root)
        .map_err(|e| e.to_string())?;
    let mut detail = String::new();
    for fallback in [false, true] {
        let dest = staging.path().join(if fallback { "forge" } else { "git" });
        let mut cmd = if !fallback {
            let mut c = Command::new("git");
            c.args(["clone", "--", &repo.clone_url]);
            c
        } else if repo.forge == "gitlab" {
            let mut c = Command::new("glab");
            c.args(["repo", "clone", &repo.clone_url]).envs([
                ("GLAB_NO_PROMPT", "1"),
                ("NO_PROMPT", "1"),
                ("GLAB_PAGER", "cat"),
                ("PAGER", "cat"),
                ("NO_COLOR", "1"),
            ]);
            c
        } else {
            let mut c = Command::new("gh");
            c.args(["repo", "clone", &repo.repo])
                .env("GH_PROMPT_DISABLED", "1");
            c
        };
        let result = command(
            cmd.current_dir(root)
                .arg(&dest)
                .env("GIT_TERMINAL_PROMPT", "0"),
            300,
        );
        match result {
            Ok((true, _))
                if dest.symlink_metadata().is_ok_and(|m| m.is_dir())
                    && dest.join(".git").exists() =>
            {
                if target.symlink_metadata().is_ok() {
                    return Ok(json!(format!("{} already exists.", target.display())));
                }
                fs::rename(dest, target).map_err(|e| e.to_string())?;
                return Ok(Value::Null);
            }
            Err(e) if !fallback && e.kind() == io::ErrorKind::NotFound => {
                return Ok(json!("git is not installed on the office's machine"));
            }
            Err(e) if !fallback => detail = e.to_string(),
            Ok((ok, out)) if !fallback || (!ok && !out.is_empty()) => detail = out,
            _ => {}
        }
        if repo.ssh || !pattern!(r"(?i)authentication|could not read username|terminal prompts disabled|repository not found|project not found|access denied|permission denied|403|401|404").is_match(&detail){break;}
    }
    Ok(json!(repo.error(&detail)))
}
