//! Team Git operations run on the native worker pool, never on the event loop.
//! Pin revisions before writes; no user-controlled text is interpreted by a shell.
use super::{Value, json, rows, text};
use crate::building::process;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

type Outcome<T> = Result<T, String>;
const READ_ERROR: &str = "Git could not read this worker’s repository or revision.";
const DIFF_LIMIT: usize = 48_000;
fn command(cwd: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_MERGE_AUTOEDIT", "no");
    cmd
}
fn git(cwd: &Path, args: &[&str]) -> Outcome<String> {
    let out = process::run(
        &mut command(cwd, args),
        Duration::from_secs(120),
        2_000_000,
        false,
    )
    .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&out.stderr);
    Err(if !stderr.trim().is_empty() {
        stderr.trim().into()
    } else if !stdout.trim().is_empty() {
        stdout.trim().into()
    } else {
        format!("git {} failed", args.first().unwrap_or(&""))
    })
}

fn valid_sha(value: &str) -> bool {
    (40..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
fn inspection_sha(cwd: &Path, revision: &str) -> Outcome<String> {
    let (sha, _) = inspect(
        cwd,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{revision}^{{commit}}"),
        ],
        1024,
    )?;
    let sha = sha.trim();
    if !valid_sha(sha) {
        return Err("The base does not resolve to a commit.".into());
    }
    Ok(sha.into())
}
fn worker_diff(p: &Value) -> Outcome<Value> {
    let dir = Path::new(text(&p["dir"]));
    let worker = &p["worker"];
    let name = text(&worker["name"]);
    let wt = &worker["worktree"];
    let mut cwd = Path::new(text(&p["cwd"]));
    let mut tip = "HEAD".to_owned();
    if worker["dismissed"] == true {
        if !wt.is_object() {
            return Err(format!(
                "{name} was already sent home and had no isolated worktree or branch to diff."
            ));
        }
        if !cwd.exists() {
            cwd = dir;
            let branch = text(&wt["branch"]);
            let resolved = if !branch.is_empty()
                && !branch.starts_with('-')
                && !branch.contains(char::is_whitespace)
            {
                inspection_sha(cwd, &format!("refs/heads/{branch}")).ok()
            } else {
                None
            };
            let branch = if branch.is_empty() { "unknown" } else { branch };
            tip = resolved.ok_or_else(|| {
                format!("{name} was sent home and its worktree and branch ({branch}) were removed.")
            })?;
        }
    }
    let commits = p["commits"].as_u64();
    let revision = if let Some(n) = commits {
        format!("{tip}~{n}")
    } else {
        p["base"]
            .as_str()
            .or(wt["base"].as_str())
            .unwrap_or(&tip)
            .into()
    };
    if revision.is_empty()
        || revision.starts_with('-')
        || revision.encode_utf16().count() > 200
        || revision.contains(char::is_whitespace)
        || revision.contains('\u{feff}')
    {
        return Err("Use a branch, tag or commit without spaces or a leading dash.".into());
    }
    let sha = inspection_sha(cwd, &revision)?;
    let mut args = vec!["diff", "--no-ext-diff", "--no-textconv", "--no-color", &sha];
    if commits.is_some() || tip != "HEAD" {
        args.push(&tip)
    }
    args.push("--");
    let (diff, a) = inspect(cwd, &args, DIFF_LIMIT)?;
    args.insert(4, "--stat");
    let (stat, b) = inspect(cwd, &args, 8000)?;
    let mut result =
        json!({"worker":worker["id"],"base":sha,"diff":diff,"stat":stat,"truncated":a||b});
    if let Some(n) = commits {
        result["commits"] = json!(n)
    }
    Ok(result)
}
fn pushed(cwd: &Path, p: &Value) -> Value {
    let revision = |r: &str| {
        inspect(cwd, &["rev-parse", "--verify", r], 1024)
            .ok()
            .map(|(sha, _)| sha.trim().to_owned())
    };
    let sha = revision("@{upstream}").unwrap_or_default();
    if valid_sha(&sha) && p["base"] != sha && revision("HEAD").as_deref() == Some(sha.as_str()) {
        json!(sha)
    } else {
        Value::Null
    }
}
fn inspect(cwd: &Path, args: &[&str], limit: usize) -> Outcome<(String, bool)> {
    let mut cmd = command(cwd, args);
    cmd.env("GIT_OPTIONAL_LOCKS", "0");
    let out = process::prefix(&mut cmd, Duration::from_secs(10), limit).map_err(|_| READ_ERROR)?;
    let truncated = out.stdout.len() > limit;
    if !out.status.success() && !truncated {
        return Err(READ_ERROR.into());
    }
    Ok((
        String::from_utf8_lossy(&out.stdout[..limit.min(out.stdout.len())]).into_owned(),
        truncated,
    ))
}

fn branch(cwd: &Path) -> Outcome<String> {
    Ok(git(cwd, &["symbolic-ref", "--short", "HEAD"])?
        .trim()
        .into())
}
fn commit(cwd: &Path, revision: &str) -> Outcome<String> {
    let sha = git(
        cwd,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{revision}^{{commit}}"),
        ],
    )?;
    if !valid_sha(sha.trim()) {
        return Err("The revision does not resolve to a commit.".into());
    }
    Ok(sha.trim().into())
}
struct Worktree {
    path: PathBuf,
    branch: Option<String>,
}
fn worktrees(dir: &Path) -> Outcome<Vec<Worktree>> {
    let raw = git(dir, &["worktree", "list", "--porcelain", "-z"])?;
    raw.split("\0\0")
        .filter(|entry| !entry.is_empty())
        .map(|entry| {
            let field = |prefix: &str| entry.split('\0').find_map(|s| s.strip_prefix(prefix));
            Ok(Worktree {
                path: PathBuf::from(field("worktree ").ok_or("Malformed Git worktree record.")?),
                branch: field("branch refs/heads/").map(str::to_owned),
            })
        })
        .collect()
}
fn handoff(dir: &Path, cwd: &Path, p: &Value) -> Outcome<Value> {
    let err = "The handoff path must name a registered Git worktree of this repository.";
    let path = cwd.canonicalize().map_err(|_| err)?;
    let tree = worktrees(dir)?
        .into_iter()
        .find(|w| w.path.canonicalize().is_ok_and(|v| v == path))
        .ok_or(err)?;
    let sha = commit(&tree.path, "HEAD")?;
    let name = p["name"]
        .as_str()
        .or_else(|| tree.path.file_name()?.to_str())
        .unwrap_or_default();
    let branch = tree
        .branch
        .as_deref()
        .or(p["branch"].as_str())
        .unwrap_or(&sha[..8]);
    let mut result = json!({"name":name,"branch":branch,"commit":sha});
    if let Some(id) = p.get("worker") {
        result["worker"] = id.clone()
    }
    Ok(result)
}
fn verify(cwd: &Path, branch: &str) -> Outcome<Value> {
    let head = commit(cwd, "HEAD")?;
    let remote = git(
        cwd,
        &[
            "ls-remote",
            "--exit-code",
            "origin",
            &format!("refs/heads/{branch}"),
        ],
    )?;
    if remote.split_whitespace().next() != Some(head.as_str()) {
        return Err(format!(
            "Push {branch} to origin first: its remote branch does not match local HEAD {}.",
            &head[..8]
        ));
    }
    Ok(Value::Null)
}

fn operations(cwd: &Path) -> Outcome<Vec<&'static str>> {
    let names = [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
        "BISECT_LOG",
        "sequencer",
    ];
    let mut args = vec!["rev-parse"];
    args.extend(names.into_iter().flat_map(|s| ["--git-path", s]));
    let paths = git(cwd, &args)?;
    if paths.lines().count() != names.len() {
        return Err("Could not determine the Git operation in progress.".into());
    }
    Ok(names
        .into_iter()
        .zip(paths.lines())
        .filter_map(|(name, path)| cwd.join(path).exists().then_some(name))
        .collect())
}
fn hunks(diff: &str) -> Vec<Value> {
    let mut result = vec![];
    let mut header = "";
    let mut side = None;
    for line in diff.lines() {
        if line.starts_with("\\ No newline at end of file") {
            continue;
        }
        if line.starts_with("@@") {
            header = line;
            side = None;
            continue;
        }
        if header.is_empty() {
            continue;
        }
        let Some(content) = line.get(2..) else {
            continue;
        };
        let marker = |c: char| {
            let rest = content.trim_start_matches(c);
            content.len() - rest.len() >= 7 && rest.starts_with(' ')
        };
        if marker('<') {
            result.push(json!({"header":header,"ours":"","theirs":""}));
            side = Some("ours")
        } else if marker('|') || marker('>') {
            side = None
        } else if content.len() >= 7 && content.bytes().all(|c| c == b'=') {
            side = Some("theirs")
        } else if let (Some(key), Some(hunk)) = (side, result.last_mut())
            && let Value::String(buf) = &mut hunk[key]
        {
            buf.push_str(content);
            buf.push('\n')
        }
    }
    result
}
fn conflicts(cwd: &Path) -> Outcome<Vec<Value>> {
    let names = git(cwd, &["diff", "--name-only", "--diff-filter=U", "-z"])?;
    let mut files = vec![];
    for file in names.split('\0').filter(|s| !s.is_empty()) {
        let raw = git(
            cwd,
            &["--literal-pathspecs", "ls-files", "-u", "-z", "--", file],
        )?;
        let stages: Vec<_> = raw
            .split('\0')
            .filter_map(|entry| {
                let mut fields = entry.split_once('\t')?.0.split_whitespace();
                let mode = fields.next()?;
                let sha = fields.next()?;
                let stage = fields.next()?.parse::<u8>().ok()?;
                Some(json!({"mode":mode,"sha":sha,"stage":stage}))
            })
            .collect();
        let (diff, truncated) = inspect(
            cwd,
            &[
                "--literal-pathspecs",
                "diff",
                "--cc",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--",
                file,
            ],
            DIFF_LIMIT,
        )?;
        files.push(json!({"path":file,"stages":stages,"hunks":hunks(&diff),"truncated":truncated}));
    }
    Ok(files)
}

fn path_str(path: &Path) -> Outcome<&str> {
    path.to_str().ok_or_else(|| "Invalid checkout path".into())
}
fn allocate(dir: &Path, target: &str) -> Outcome<PathBuf> {
    let parent = dir.join(".droid-office/worktrees");
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let tmp = tempfile::Builder::new()
        .prefix("integration-")
        .tempdir_in(parent)
        .map_err(|e| e.to_string())?;
    let cwd = path_str(tmp.path())?;
    if let Err(error) = git(dir, &["worktree", "add", cwd, target]) {
        // A failing post-checkout hook can leave an otherwise valid registration.
        let _ = git(dir, &["worktree", "remove", "--force", cwd]);
        return Err(error);
    }
    Ok(tmp.keep())
}

fn integrate(dir: &Path, source_cwd: &Path, p: &Value) -> Outcome<Value> {
    let source = branch(source_cwd)?;
    let source_sha = commit(source_cwd, "HEAD")?;
    let target = text(&p["target"]);
    let target = target.strip_prefix("refs/heads/").unwrap_or(target);
    if target.starts_with('-') {
        return Err("Invalid target branch".into());
    }
    git(dir, &["check-ref-format", "--branch", target])?;
    let before = commit(dir, &format!("refs/heads/{target}"))?;
    let mode = text(&p["mode"]);
    if !matches!(mode, "merge" | "cherry-pick") {
        return Err("mode takes merge or cherry-pick.".into());
    }
    let common = json!({"source":source,"sourceSha":source_sha,"before":before,"head":before,"target":target,"mode":mode});
    let existing = worktrees(dir)?
        .into_iter()
        .find(|tree| tree.branch.as_deref() == Some(target))
        .map(|tree| tree.path);
    let blocked = |cwd: &Path, summary: String, remaining: String| {
        let mut result = common.clone();
        result["status"] = json!("blocked");
        result["worktree"] = json!(cwd);
        result["summary"] = json!(summary);
        result["remaining"] = json!([remaining]);
        result
    };
    if source == target {
        return Ok(blocked(
            existing.as_deref().unwrap_or(dir),
            format!("Cannot integrate {source} into itself."),
            "Choose a different target branch.".into(),
        ));
    }
    if let Some(path) = &existing {
        let target_path = path.canonicalize().map_err(|e| e.to_string())?;
        let shared = dir.canonicalize().map_err(|e| e.to_string())? == target_path;
        for w in rows(&p["workers"]) {
            if w["id"] == p["lead"] {
                continue;
            }
            let occupied = if let Some(path) = w["cwd"].as_str() {
                Path::new(path)
                    .canonicalize()
                    .is_ok_and(|v| v == target_path)
            } else {
                shared && matches!(text(&w["status"]), "starting" | "working" | "needs_input")
            };
            if occupied {
                let id = text(&w["id"]);
                let name = text(&w["name"]);
                return Ok(blocked(
                    path,
                    format!("Target {target} is occupied by {name} ({id})."),
                    format!("Ask {name} to finish or release this checkout before integration."),
                ));
            }
        }
    }
    let temporary = existing.is_none();
    let path = match existing {
        Some(v) => v,
        None => allocate(dir, target)?,
    };
    let cwd = &path;
    let display = path_str(cwd)?;
    let mut retain = false;
    let mut run = || -> Outcome<Value> {
        let active = operations(cwd)?;
        if !active.is_empty() {
            return Ok(blocked(
                cwd,
                format!(
                    "Target {target} has a Git operation in progress ({}).",
                    active.join(", ")
                ),
                format!("Finish or abort the existing operation in {display} before integrating."),
            ));
        }
        if !git(cwd, &["status", "--porcelain"])?.trim().is_empty() {
            return Ok(blocked(
                cwd,
                format!("Target {target} has uncommitted changes in {display}."),
                "Commit or move these changes before integrating.".into(),
            ));
        }
        let mut picks = Vec::new();
        if mode == "cherry-pick" {
            if let Some(refs) = p["commits"].as_array() {
                for rev in refs {
                    picks.push(commit(source_cwd, text(rev))?)
                }
            } else {
                let base = match p["base"].as_str() {
                    Some(v) => commit(dir, v)?,
                    None => git(dir, &["merge-base", &before, &source_sha])?
                        .trim()
                        .into(),
                };
                picks = git(
                    dir,
                    &[
                        "rev-list",
                        "--reverse",
                        "--topo-order",
                        "--no-merges",
                        "--cherry-pick",
                        "--right-only",
                        &format!("{before}...{source_sha}"),
                        &format!("^{base}"),
                    ],
                )?
                .lines()
                .map(str::to_owned)
                .collect()
            }
        }
        if branch(cwd)? != target || commit(cwd, "HEAD")? != before {
            return Err(
                "Target branch changed before integration. Recheck its HEAD and retry.".into(),
            );
        }
        let outcome = if mode == "merge" {
            git(
                cwd,
                &[
                    "merge",
                    "--no-edit",
                    "-m",
                    &format!("Merge {source} into {target}"),
                    &source_sha,
                ],
            )
        } else if !picks.is_empty() {
            let mut args = vec!["cherry-pick"];
            args.extend(picks.iter().map(String::as_str));
            git(cwd, &args)
        } else {
            Ok(String::new())
        };
        let mut result = common.clone();
        if let Err(err) = outcome {
            // If inspection itself fails, leave the worktree for recovery.
            retain = true;
            let files = conflicts(cwd)?;
            if files.is_empty() {
                if !operations(cwd)?.is_empty() {
                    git(cwd, &[mode, "--abort"]).or_else(|_| git(cwd, &[mode, "--quit"]))?;
                }
                retain = false
            }
            let head = commit(cwd, "HEAD")?;
            let landed = git(
                cwd,
                &["rev-list", "--reverse", &format!("{before}..{head}")],
            )?;
            let commits: Vec<_> = landed.lines().collect();
            let filenames: Vec<_> = files.iter().map(|v| text(&v["path"])).collect();
            let hint = if retain {
                format!(
                    "Resolve in {display}, git add the files, then git {mode} --continue; or git {mode} --abort."
                )
            } else {
                format!(
                    "Git's operation was cleared. Correct the Git error before trying again: {err}"
                )
            };
            result["summary"] = json!(if retain {
                format!(
                    "Blocked integrating {source} into {target}: {}.",
                    filenames.join(", ")
                )
            } else {
                format!("Integration of {source} into {target} failed: {err}")
            });
            result["status"] = json!(if retain {
                "blocked"
            } else if !commits.is_empty() {
                "partial"
            } else {
                "failed"
            });
            result["artifacts"] = json!({"commits":commits,"files":filenames});
            result["remaining"] = json!([hint]);
            result["conflicts"] = json!(files);
            result["head"] = json!(head);
            result["temporaryWorktree"] = json!(temporary);
            if retain || !temporary {
                result["worktree"] = json!(cwd)
            }
            return Ok(result);
        }
        let head = commit(cwd, "HEAD")?;
        let stat = git(cwd, &["diff", "--shortstat", &before, &head, "--"])?;
        let stat = stat.trim();
        let log = git(
            cwd,
            &["log", "--format=%H%x09%s", &format!("{before}..{head}")],
        )?;
        let commits: Vec<_> = log
            .lines()
            .filter_map(|line| {
                line.split_once('\t')
                    .map(|(sha, subject)| json!({"sha":sha,"subject":subject}))
            })
            .collect();
        let files = git(cwd, &["diff", "--name-only", "-z", &before, &head, "--"])?;
        let names: Vec<_> = files.split('\0').filter(|f| !f.is_empty()).collect();
        let count = format!("{} commits", commits.len());
        let summary = if head == before {
            format!("{source} has no new commits to land on {target}.")
        } else {
            format!(
                "Landed {source} on {target} at {} ({mode}; {}).",
                &head[..8],
                if stat.is_empty() { &count } else { stat }
            )
        };
        result["artifacts"] =
            json!({"commits":commits.iter().map(|c|&c["sha"]).collect::<Vec<_>>(),"files":names});
        if head != before && mode == "merge" {
            result["artifacts"]["mergeCommit"] = json!(head)
        }
        result["head"] = json!(head);
        result["status"] = json!("ok");
        result["summary"] = json!(summary);
        result["commits"] = json!(commits);
        result["stat"] = json!(stat);
        Ok(result)
    };
    let result = run();
    if temporary && !retain {
        git(dir, &["worktree", "remove", "--force", display])?;
    }
    result
}

pub(super) fn call(action: &str, p: &Value) -> Outcome<Value> {
    let cwd = Path::new(text(&p["cwd"]));
    let dir = Path::new(text(&p["dir"]));
    match action {
        "git.inspect" => {
            let args: Vec<_> = rows(&p["args"]).iter().map(text).collect();
            let (text, truncated) = inspect(
                cwd,
                &args,
                p["limit"].as_u64().unwrap_or(DIFF_LIMIT as u64) as usize,
            )?;
            Ok(json!({"text":text,"truncated":truncated}))
        }
        "git.diff" => worker_diff(p),
        "git.pushed" => Ok(pushed(cwd, p)),
        "git.branch" => Ok(json!(branch(cwd)?)),
        "git.verify" => verify(cwd, text(&p["branch"])),
        "git.handoff" => handoff(dir, cwd, p),
        "git.integrate" => integrate(dir, cwd, p),
        _ => Err("unknown team git action".into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diff3_base_is_omitted_from_conflict_sides() {
        let diff = "@@@ -1 -1 +1 @@@\n++<<<<<<< HEAD\n +target\n++||||||| base\n++original\n++=======\n+ source\n++>>>>>>> topic\n";
        assert_eq!(
            hunks(diff),
            vec![json!({"header":"@@@ -1 -1 +1 @@@","ours":"target\n","theirs":"source\n"})]
        );
    }

    #[test]
    fn inspection_keeps_only_the_requested_prefix() {
        let dir = tempfile::tempdir().unwrap();
        let (prefix, truncated) = inspect(dir.path(), &["--version"], 3).unwrap();
        assert_eq!(prefix, "git");
        assert!(truncated);
    }
}
