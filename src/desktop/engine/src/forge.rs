//! GitHub/GitLab CLI adapters. Credentials stay in each CLI's environment.
//! Requests execute on worker threads. The board owns canonical projections.
use crate::{board::Board, command::capture};
use regex::Regex;
use serde_json::{Value, json};
use std::{
    io,
    process::Command,
    sync::LazyLock,
    thread,
    time::{Duration, Instant},
};
mod github;
mod gitlab;
mod pipelines;

type Reply = Result<Value, String>;
const NORMAL: u64 = 30_000;
const LARGE: u64 = 60_000;
const PROJECT_NOT_FOUND: &str =
    "glab can't find this project on GitLab (check the remote and access)";
const LIMIT: usize = 32 * 1024 * 1024;
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn strings(v: &Value) -> Vec<&str> {
    list(v).iter().filter_map(Value::as_str).collect()
}
fn parse(s: &str) -> Reply {
    serde_json::from_str(s).map_err(|e| format!("Invalid CLI response: {e}"))
}
fn encode(s: &str) -> String {
    use std::fmt::Write;
    let mut out = String::new();
    for byte in s.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char)
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}
fn number(p: &Value) -> Result<String, String> {
    p["n"]
        .as_u64()
        .filter(|n| *n > 0)
        .map(|n| n.to_string())
        .ok_or("Invalid issue or pull request number".into())
}
fn project(key: &str, p: Value) -> Reply {
    Board::new(Value::Null)?.call(key, p)
}
fn friendly(lab: bool, raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| lower.contains(w));
    if has(&["not a git repository"]) {
        return "This folder isn't a git repository".into();
    }
    if lab {
        if has(&[
            "401",
            "unauthorized",
            "auth login",
            "not logged in",
            "no token",
        ]) {
            return "glab isn't logged in on the server — run `glab auth login`".into();
        }
        if has(&["404", "not found"]) {
            return PROJECT_NOT_FOUND.into();
        }
    } else {
        if has(&["no git remotes found", "none of the git remotes"]) {
            return "This project has no GitHub remote yet. Push it to GitHub (git remote add origin <url>) to fill the boards.".into();
        }
        if has(&["auth login", "not logged in", "authentication"]) {
            return "gh isn't logged in on the server — run `gh auth login`".into();
        }
        if has(&["could not resolve to a repository", "not found"]) {
            return "gh can't find this repository on GitHub (check the remote and access)".into();
        }
    }
    raw.into()
}
fn transient(raw: &str) -> bool {
    static RETRY: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\bHTTP (?:502|503|504)\b|connection reset by peer|temporary failure in name resolution").unwrap()
    });
    RETRY.is_match(raw)
}

pub struct Forge {
    started: Instant,
    dir: String,
    lab: bool,
    host: String,
    path: String,
    url: String,
    base: String,
    hosts: Option<Vec<String>>,
    cached: Option<(i64, Value)>,
}
impl Forge {
    pub fn new(init: Value) -> Result<Self, String> {
        let repo = text(&init["repo"]);
        let (host, path) = repo.split_once('/').unwrap_or_default();
        Ok(Self {
            started: Instant::now(),
            dir: text(&init["dir"]).into(),
            lab: init["forge"] == "gitlab",
            host: host.into(),
            path: path.into(),
            url: format!("https://{repo}"),
            base: format!("projects/{}", encode(path)),
            hosts: None,
            cached: None,
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        self.started = Instant::now();
        match action {
            "raw" => self
                .command(
                    &strings(&p["args"]),
                    p["timeout"].as_u64().unwrap_or(NORMAL),
                    false,
                )
                .map(Value::String),
            "host" => Ok(json!(self.is_gitlab(text(&p)))),
            "api" => self
                .api(
                    text(&p["path"]),
                    &strings(&p["args"]),
                    p["timeout"].as_u64().unwrap_or(NORMAL),
                    false,
                )
                .map(Value::String),
            "release.get" => Ok(self
                .cached
                .as_ref()
                .filter(|(at, _)| {
                    p["now"].as_i64().unwrap_or_default().saturating_sub(*at)
                        < p["ttl"].as_i64().unwrap_or_default()
                })
                .map(|(_, value)| value.clone())
                .unwrap_or_default()),
            "release.save" => {
                self.cached = Some((p["now"].as_i64().unwrap_or_default(), p["release"].clone()));
                Ok(Value::Null)
            }
            _ if action.starts_with("ci.") => self.ci(action, &p),
            _ if self.lab => self.gitlab(action, &p),
            _ => self.github(action, &p),
        }
    }
    fn command(&self, args: &[&str], ms: u64, read_only: bool) -> Result<String, String> {
        let cli = if self.lab { "glab" } else { "gh" };
        let mut cmd = Command::new(cli);
        cmd.args(args);
        if !self.dir.is_empty() {
            cmd.current_dir(&self.dir);
        }
        if self.lab {
            cmd.env("GLAB_NO_PROMPT", "1")
                .env("NO_PROMPT", "1")
                .env("GLAB_PAGER", "cat")
                .env("PAGER", "cat")
                .env("NO_COLOR", "1");
        }
        // Pagination, retries and remote workflow fallbacks share a budget.
        // Never start another mutation after a multi-step request times out.
        let budget = Duration::from_secs(120).saturating_sub(self.started.elapsed());
        if budget.is_zero() {
            return Err(format!("{cli} request timed out."));
        }
        let timeout = Duration::from_millis(ms.max(1)).min(budget);
        let start = Instant::now();
        let mut retry = read_only;
        loop {
            let remaining = timeout.saturating_sub(start.elapsed());
            if remaining.is_zero() {
                return Err(format!("{cli} request timed out."));
            }
            let out = capture(&mut cmd, remaining, LIMIT).map_err(|e| match e.kind() {
                io::ErrorKind::NotFound if self.lab => {
                    "GitLab CLI (glab) is not installed on the server".to_owned()
                }
                io::ErrorKind::NotFound => {
                    "GitHub CLI (gh) is not installed on the server".to_owned()
                }
                _ => e.to_string(),
            })?;
            if out.status.success() {
                return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
            }
            let bytes = if self.lab && out.stderr.is_empty() {
                &out.stdout
            } else {
                &out.stderr
            };
            let stderr = String::from_utf8_lossy(bytes);
            let mut parts = stderr
                .trim()
                .lines()
                .rev()
                .filter(|line| !self.lab || !line.is_empty())
                .take(2)
                .collect::<Vec<_>>();
            parts.reverse();
            let raw = parts.join(" ");
            if retry && transient(&raw) && start.elapsed() + Duration::from_millis(300) < timeout {
                retry = false;
                thread::sleep(Duration::from_millis(200));
                continue;
            }
            return Err(if raw.is_empty() {
                format!("{cli} failed ({})", out.status)
            } else {
                friendly(self.lab, &raw)
            });
        }
    }
    fn api(&self, route: &str, args: &[&str], ms: u64, read_only: bool) -> Result<String, String> {
        let mut argv = vec!["api"];
        if self.lab {
            argv.extend(["--hostname", &self.host]);
        }
        argv.extend_from_slice(args);
        argv.push(route);
        self.command(&argv, ms, read_only)
    }
    fn write(&self, args: &[&str], ms: u64) -> Reply {
        self.command(args, ms, false).map(|_| Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expired_request_wont_start_another_process() {
        let mut service = Forge::new(Value::Null).unwrap();
        service.started = Instant::now() - Duration::from_secs(125);
        assert!(
            service
                .command(&[], NORMAL, false)
                .unwrap_err()
                .contains("timed out")
        );
    }
    #[test]
    fn provider_route_components_cannot_add_paths_or_parameters() {
        assert_eq!(encode("nested/repo+# ?%"), "nested%2Frepo%2B%23%20%3F%25");
        assert_eq!(encode("é"), "%C3%A9");
    }
}
