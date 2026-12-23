//! Git comparison and desk actions. Never forward the HTTP client's path to
//! git: select a fresh entry from porcelain output and use literal pathspecs.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{collections::HashMap, process::Command, time::Duration};

const MAX_IMAGE: usize = 10 * 1024 * 1024;
const MAX_DIFF: usize = 200_000;
const TOO_BIG: &str = "That picture is over 10 MB";
const NO_IMAGE: &str = "Only pictures can be previewed";
const NO_CHANGES: &str = "That file has no changes";
#[derive(Default, Serialize, Debug)]
struct File {
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    status: char,
    additions: u64,
    deletions: u64,
    binary: bool,
    uncommitted: bool,
    sig: String,
}
type Files = HashMap<String, File>;
fn fields(s: &str) -> impl Iterator<Item = &str> {
    s.split_terminator('\0')
}
fn parse_diff(names: &str, numstat: &str) -> Files {
    let mut files = Files::new();
    let mut records = fields(names);
    while let Some(kind) = records.next() {
        let status = match kind.chars().next() {
            Some('R' | 'C') => 'R',
            Some(c @ ('A' | 'D' | 'T')) => c,
            _ => 'M',
        };
        let from = if status == 'R' {
            records.next().map(str::to_owned)
        } else {
            None
        };
        let Some(path) = records.next() else { break };
        files.insert(
            path.into(),
            File {
                path: path.into(),
                from,
                status,
                ..File::default()
            },
        );
    }
    let mut records = fields(numstat);
    while let Some(entry) = records.next() {
        let mut columns = entry.splitn(3, '\t');
        let (Some(add), Some(del), Some(path)) = (columns.next(), columns.next(), columns.next())
        else {
            continue;
        };
        let path = if path.is_empty() {
            let Some(new) = records.nth(1) else { break };
            new
        } else {
            path
        };
        if let Some(file) = files.get_mut(path) {
            file.binary = add == "-";
            file.additions = add.parse().unwrap_or_default();
            file.deletions = del.parse().unwrap_or_default();
        }
    }
    files
}
fn dirty(raw: &str) -> Files {
    let mut files = Files::new();
    let mut entries = fields(raw);
    while let Some(entry) = entries.next() {
        let (Some(xy), Some(path)) = (entry.get(..2), entry.get(3..)) else {
            continue;
        };
        let status = if xy == "??" {
            '?'
        } else if xy.contains(['R', 'C']) {
            'R'
        } else {
            ['D', 'A', 'T']
                .into_iter()
                .find(|&c| xy.contains(c))
                .unwrap_or('M')
        };
        let from = if status == 'R' {
            entries.next().map(str::to_owned)
        } else {
            None
        };
        files.insert(
            path.into(),
            File {
                path: path.into(),
                from,
                status,
                uncommitted: true,
                ..File::default()
            },
        );
    }
    files
}
fn inside(cwd: &Path, name: &str) -> Option<PathBuf> {
    let root = cwd.canonicalize().ok()?;
    let abs = resolve(&root.join(name)).canonicalize().ok()?;
    (abs != root && abs.starts_with(root)).then_some(abs)
}
struct Base {
    commit: String,
    label: String,
    branch: String,
}
struct Desk<'a> {
    cwd: &'a Path,
    p: &'a Value,
}
impl Desk<'_> {
    fn run(&self, args: &[&str], limit: usize) -> Result<Vec<u8>, String> {
        let timeout = if args[0] == "commit" { 120 } else { 30 };
        let mut cmd = Command::new("git");
        cmd.current_dir(self.cwd)
            .args(args)
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_LITERAL_PATHSPECS", "1");
        let result = process::run(&mut cmd, Duration::from_secs(timeout), limit, false).map_err(
            |e| match e.kind() {
                io::ErrorKind::NotFound => "git is not installed on the server".into(),
                io::ErrorKind::TimedOut => {
                    format!("git {} took more than {timeout}s and was stopped", args[0])
                }
                _ => e.to_string(),
            },
        )?;
        if result.status.success()
            || (args.starts_with(&["diff", "--no-index"]) && result.status.code() == Some(1))
        {
            return Ok(result.stdout);
        }
        let error = String::from_utf8_lossy(&result.stderr);
        let prefix = pattern!(r"(?i)^(fatal|error):\s*");
        let mut lines = error.lines().map(str::trim).filter(|s| !s.is_empty());
        Err(lines
            .clone()
            .find(|s| prefix.is_match(s))
            .or_else(|| lines.next_back())
            .map(|line| prefix.replace(line, "").into_owned())
            .unwrap_or_else(|| format!("git {} failed", args[0])))
    }
    fn git(&self, args: &[&str]) -> Result<String, String> {
        let mut out = self.run(args, 64 * 1024 * 1024)?;
        if out.last() == Some(&b'\n') {
            out.pop();
        }
        Ok(String::from_utf8_lossy(&out).into_owned())
    }
    fn base(&self) -> Result<Base, String> {
        let head = self
            .git(&["rev-parse", "--verify", "--quiet", "HEAD"])
            .map_err(|_| "No commits yet")?;
        let branch = self
            .git(&["rev-parse", "--abbrev-ref", "HEAD"])
            .unwrap_or_else(|_| "HEAD".into());
        let base = self.p["baseBranch"]
            .as_str()
            .filter(|b| !b.is_empty() && *b != "HEAD");
        let exists = |r: &str| self.git(&["rev-parse", "--verify", "--quiet", r]).is_ok();
        let mut refs = vec!["merge-base", "HEAD"];
        let remote;
        let upstream;
        let label = if let Some(b) = base
            && b != branch
            && exists(&format!("refs/heads/{b}"))
        {
            refs.push(b);
            remote = format!("refs/remotes/origin/{b}");
            if exists(&remote) {
                refs.push(&remote);
            }
            b.to_owned()
        } else if let Some(worktree) = self.p["worktreeBase"].as_str().filter(|s| !s.is_empty())
            && Some(branch.as_str()) != base
        {
            refs.push(worktree);
            worktree.chars().take(7).collect()
        } else if let Ok(up) = self.git(&[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ]) {
            upstream = up;
            refs.push(&upstream);
            upstream.clone()
        } else {
            "HEAD".to_owned()
        };
        let commit = if refs.len() > 2 {
            self.git(&refs).unwrap_or(head)
        } else {
            head
        };
        Ok(Base {
            commit,
            branch,
            label,
        })
    }
    fn diff_files(&self, commit: Option<&str>) -> Result<Files, String> {
        let query = |format: &str| {
            let mut args = vec!["diff", format, "-M", "-z"];
            args.extend(commit);
            self.git(&args)
        };
        Ok(parse_diff(&query("--name-status")?, &query("--numstat")?))
    }
    fn status(&self) -> Result<Files, String> {
        Ok(dirty(&self.git(&[
            "status",
            "--porcelain=v1",
            "-z",
            "-uall",
        ])?))
    }
    fn files(&self, base: &Base) -> Result<(Vec<File>, usize), String> {
        let mut files = self.diff_files(Some(&base.commit))?;
        let dirty = self.status()?;
        // A working-tree edit can undo a branch change, or undo an index
        // change. In either case retain a diff against the nearest other side.
        for reference in [Some("HEAD"), None] {
            let missing = dirty
                .values()
                .filter(|f| f.status != '?' && !files.contains_key(&f.path))
                .map(|f| &f.path)
                .collect::<Vec<_>>();
            if missing.is_empty() {
                break;
            }
            let mut fallback = self.diff_files(reference)?;
            for path in missing {
                if let Some(file) = fallback.remove(path) {
                    files.insert(path.clone(), file);
                }
            }
        }
        for (path, mut file) in dirty {
            if let Some(from) = &file.from
                && let Some(old) = files.get_mut(from)
            {
                old.uncommitted = true;
            }
            if file.status != '?'
                && let Some(f) = files.get_mut(&path)
            {
                f.uncommitted = true;
            } else {
                file.uncommitted = true;
                files.insert(path, file);
            }
        }
        let mut files: Vec<_> = files.into_values().collect();
        files.sort_by(|a, b| {
            b.uncommitted
                .cmp(&a.uncommitted)
                .then_with(|| a.path.cmp(&b.path))
        });
        let more = files.len().saturating_sub(400);
        files.truncate(400);
        Ok((files, more))
    }
    fn snapshot(&self, base: Base, mut files: Vec<File>, more: usize) -> Value {
        for f in &mut files {
            if f.status == 'D' {
                continue;
            }
            let Some(path) = inside(self.cwd, &f.path) else {
                continue;
            };
            if f.status == '?'
                && let Ok(buf) = workspace::read_bounded(&path, 8 * 1024 * 1024, "")
            {
                f.binary = buf[..buf.len().min(8000)].contains(&0);
                if !f.binary {
                    f.additions = workspace::line_count(&buf) as u64;
                }
            }
            if let Ok(stat) = path.metadata()
                && let Ok(mtime) = stat.modified()
                && let Ok(t) = mtime.duration_since(SystemTime::UNIX_EPOCH)
            {
                f.sig = format!("{}:{}", stat.len(), (t.as_nanos() + 500000) / 1000000);
            }
        }
        let ahead = self
            .git(&["rev-list", "--count", &format!("{}..HEAD", base.commit)])
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let mut snapshot =
            json!({"files":files,"more":more,"base":base.label,"branch":base.branch,"ahead":ahead});
        if ahead > 0
            && let Ok(subject) = self.git(&["log", "-1", "--format=%s"])
        {
            snapshot["subject"] = json!(subject);
        }
        snapshot
    }
    fn compare(&self, base: &Base, f: &File) -> Result<(String, String), String> {
        if f.status == '?' {
            let raw = self.run(
                &["diff", "--no-index", "--", "/dev/null", &f.path],
                64 * 1024 * 1024,
            )?;
            return Ok((String::from_utf8_lossy(&raw).into_owned(), String::new()));
        }
        for reference in [Some(base.commit.as_str()), Some("HEAD"), None] {
            let mut args = vec!["diff", "-M"];
            args.extend(reference);
            args.push("--");
            args.extend(f.from.as_deref());
            args.push(&f.path);
            let diff = self.git(&args)?;
            if !diff.is_empty() || !f.uncommitted || reference.is_none() {
                return Ok((diff, reference.unwrap_or_default().to_owned()));
            }
        }
        Ok((String::new(), base.commit.clone()))
    }
    fn image(&self, base: &Base, f: &File) -> Result<Value, String> {
        let old = self.p["side"] == "old";
        let name = if old {
            f.from.as_ref().unwrap_or(&f.path)
        } else {
            &f.path
        };
        let error = |status: u16, message: &str| json!({"status":status,"error":message});
        let Some(kind) = image_type(name) else {
            return Ok(error(415, NO_IMAGE));
        };
        let data = if old {
            if matches!(f.status, '?' | 'A') {
                return Ok(error(404, "That file is new"));
            }
            let (_, commit) = self.compare(base, f)?;
            let object = format!("{commit}:{name}");
            let size = self
                .git(&["cat-file", "-s", &object])?
                .parse::<usize>()
                .unwrap_or(usize::MAX);
            if size > MAX_IMAGE {
                return Ok(error(413, TOO_BIG));
            }
            self.run(&["cat-file", "blob", &object], MAX_IMAGE + 1)?
        } else {
            if f.status == 'D' {
                return Ok(error(404, "That file was deleted"));
            }
            let Some(file) = inside(self.cwd, name) else {
                return Ok(error(404, "That file is not in the checkout"));
            };
            match workspace::read_bounded(&file, MAX_IMAGE, TOO_BIG) {
                Ok(bytes) => bytes,
                Err(err) => return Ok(err),
            }
        };
        Ok(json!({"type":kind,"body":STANDARD.encode(data)}))
    }
    fn discard(&self) -> Result<Value, String> {
        if self.p["all"] == true {
            self.git(&["reset", "-q", "--hard"])?;
            self.git(&["clean", "-fd"])?;
            return Ok(Value::Null);
        }
        let name = text(self.p, "path")?;
        let files = self.status()?;
        let f = files
            .get(name)
            .or_else(|| files.values().find(|f| f.from.as_deref() == Some(name)))
            .ok_or("That file has no uncommitted changes")?;
        if f.status == '?'
            && self
                .git(&["cat-file", "-e", &format!("HEAD:{}", f.path)])
                .is_err()
        {
            self.git(&["clean", "-f", "--", &f.path])?;
        } else {
            let mut args = vec!["restore", "--source=HEAD", "--staged", "--worktree", "--"];
            args.extend(f.from.as_deref());
            args.push(&f.path);
            self.git(&args)?;
        }
        Ok(json!(basename(Path::new(&f.path))))
    }
}
fn image_type(path: &str) -> Option<&'static str> {
    let (base, ext) = path.rsplit('/').next()?.rsplit_once('.')?;
    if base.is_empty() {
        return None;
    }
    Some(match ext.to_ascii_lowercase().as_str() {
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        _ => return workspace::image_type(path),
    })
}
pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    let desk = Desk {
        cwd: Path::new(text(p, "cwd")?),
        p,
    };
    match action {
        "changes.inside" => return Ok(json!(inside(desk.cwd, text(p, "path")?))),
        "changes.commit" => {
            let message = text(p, "message")?.trim();
            if message.is_empty() {
                return Err("The commit needs a message".into());
            }
            desk.git(&["add", "-A"])?;
            desk.git(&["commit", "-q", "-m", message])?;
            return Ok(Value::Null);
        }
        "changes.discard" => return desk.discard(),
        "changes.state" | "changes.diff" | "changes.image" => {}
        _ => return Err("Unknown changes action".into()),
    }
    let base = desk.base()?;
    let (files, more) = desk.files(&base)?;
    if action == "changes.state" {
        return Ok(desk.snapshot(base, files, more));
    }
    let path = text(p, "path")?;
    let Some(file) = files.iter().find(|f| f.path == path) else {
        return Ok(if action == "changes.image" {
            json!({"status":404,"error":NO_CHANGES})
        } else {
            json!(NO_CHANGES)
        });
    };
    if action == "changes.image" {
        return desk.image(&base, file);
    }
    let (diff, _) = desk.compare(&base, file)?;
    let mut units = 0;
    let end = diff
        .char_indices()
        .find(|(_, c)| {
            units += c.len_utf16();
            units > MAX_DIFF
        })
        .map(|(i, _)| i)
        .unwrap_or(diff.len());
    Ok(json!({"diff":&diff[..end],"truncated":end<diff.len()}))
}
