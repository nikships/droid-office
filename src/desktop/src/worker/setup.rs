use crate::hook::report;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    ffi::OsStr,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::{
        ffi::OsStrExt,
        fs::{OpenOptionsExt, PermissionsExt, symlink},
    },
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
struct Plan {
    steps: Vec<Step>,
    key: Option<String>,
}

#[derive(Deserialize)]
struct Step {
    root: PathBuf,
    dir: PathBuf,
    copy: Vec<String>,
    setup: Option<String>,
    label: Option<String>,
    from: Option<String>,
    problem: Option<String>,
}

fn say(message: &str) {
    let _ = writeln!(io::stdout(), "{message}");
}

// Match the floor preview's ignored/untracked patterns, never the tracked
// destination files. Keep the CLI's deadline and bound its output.
fn list(step: &Step) -> io::Result<Vec<u8>> {
    const LIMIT: u64 = 64 * 1024 * 1024;
    let mut git = Command::new("git")
        .args(["ls-files", "-z", "--others", "--ignored"])
        .args(step.copy.iter().map(|p| format!("--exclude={p}")))
        .args(["--", ".", ":(exclude).droid-office"])
        .current_dir(&step.root)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()?;
    let output = git.stdout.take().unwrap();
    let reader = thread::spawn(move || {
        let mut paths = Vec::new();
        output.take(LIMIT + 1).read_to_end(&mut paths)?;
        Ok::<_, io::Error>(paths)
    });
    let start = Instant::now();
    loop {
        if let Some(status) = git.try_wait()? {
            let files = reader
                .join()
                .map_err(|_| io::Error::other("Could not read git output"))??;
            if status.success() && files.len() as u64 <= LIMIT {
                return Ok(files);
            }
            return Err(io::Error::other(
                "Could not list the files to copy from the checkout.",
            ));
        }
        if start.elapsed() >= Duration::from_secs(10) {
            let _ = git.kill();
            let _ = git.wait();
            return Err(io::Error::other("Timed out listing files to copy"));
        }
        thread::sleep(Duration::from_millis(10));
    }
}

fn copy_file(step: &Step, rel: &Path) -> io::Result<bool> {
    if !rel
        .components()
        .all(|part| matches!(part,Component::Normal(p) if p != ".git" && p != ".droid-office"))
    {
        return Ok(false);
    }
    let mut parent = step.dir.clone();
    if !parent.symlink_metadata()?.is_dir() {
        return Err(io::Error::other("Destination is not a directory"));
    }
    for part in rel.parent().unwrap_or(Path::new("")).components() {
        parent.push(part);
        match parent.symlink_metadata() {
            Ok(meta) if !meta.is_dir() => {
                return Err(io::Error::other("Destination parent is not a directory"));
            }
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => fs::create_dir(&parent)?,
            Err(e) => return Err(e),
        }
    }
    let from = step.root.join(rel);
    let to = step.dir.join(rel);
    if to.symlink_metadata().is_ok() {
        return Ok(false);
    }
    let info = from.symlink_metadata()?;
    if info.is_symlink() {
        symlink(fs::read_link(from)?, to)?;
    } else if info.is_file() {
        let mut src = File::options()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&from)?;
        let mut dst = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(info.permissions().mode() & 0o777)
            .open(&to)?;
        if let Err(err) = io::copy(&mut src, &mut dst) {
            let _ = fs::remove_file(to);
            return Err(err);
        }
    } else {
        return Err(io::Error::other("Not a regular file or symlink"));
    }
    Ok(true)
}

fn copy(step: &Step) -> io::Result<()> {
    if step.copy.is_empty() {
        return Ok(());
    }
    let files = list(step)?;
    let mut copied = Vec::new();
    let mut errors = Vec::new();
    for raw in files
        .split(|&b| b == 0)
        .filter(|s| !s.is_empty() && !s.ends_with(b"/"))
    {
        let rel = Path::new(OsStr::from_bytes(raw));
        match copy_file(step, rel) {
            Ok(true) => copied.push(rel.to_string_lossy()),
            Err(e) if errors.len() < 10 => {
                errors.push(format!("Could not copy {}: {e}", rel.display()))
            }
            _ => (),
        }
    }
    if !copied.is_empty() {
        say(&format!(
            "\x1b[2mCopied from the checkout: {}\x1b[0m",
            copied.join(", ")
        ));
    }
    if !errors.is_empty() {
        return Err(io::Error::other(errors.join("\n")));
    }
    Ok(())
}

fn tail(text: &str, n: usize) -> &str {
    text.char_indices()
        .rev()
        .nth(n - 1)
        .map_or(text, |(offset, _)| &text[offset..])
}

fn clean_output(output: &str) -> String {
    let mut clean = String::new();
    let mut chars = output.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            let mut rest = chars.clone();
            rest.next();
            while rest
                .next_if(|c| c.is_ascii_digit() || matches!(c, ';' | '?'))
                .is_some()
            {}
            if rest.next_if(char::is_ascii_alphabetic).is_some() {
                chars = rest;
                continue;
            }
        }
        if c != '\r' {
            clean.push(c);
        }
    }
    let lines: Vec<_> = clean.trim().lines().collect();
    lines[lines.len().saturating_sub(40)..].join("\n")
}

fn execute(step: &Step, command: &str) -> io::Result<(i32, String)> {
    // Use a single pipe for both streams so the office sees the terminal's
    // ordering even when a command alternates rapidly between stdout/stderr.
    let (mut output, writer) = io::pipe()?;
    let mut child = Command::new("/bin/sh")
        .args(["-c", command])
        .current_dir(&step.dir)
        .env("DROID_OFFICE_ROOT_PATH", &step.root)
        .env("DROID_OFFICE_WORKTREE_PATH", &step.dir)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .stdout(writer.try_clone()?)
        .stderr(writer)
        .spawn()?;
    let mut bytes = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        let n = output.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        let _ = io::stdout().write_all(&buffer[..n]);
        bytes.extend_from_slice(&buffer[..n]);
        if bytes.len() > 24000 {
            bytes.drain(..bytes.len() - 24000);
        }
    }
    let code = child.wait()?.code().unwrap_or(1);
    Ok((
        code,
        clean_output(tail(&String::from_utf8_lossy(&bytes), 6000)),
    ))
}

fn failure(command: &str, code: i32, output: &str, label: Option<&str>) -> Value {
    let mut row = json!({"command":command,"code":code,"output":output});
    if let Some(name) = label {
        row["label"] = json!(name);
    }
    row
}

fn read_plan(path: &Path) -> Option<Plan> {
    let data = fs::read(path).ok()?;
    fs::remove_file(path).ok()?;
    let plan: Plan = serde_json::from_slice(&data).ok()?;
    (!plan.steps.is_empty()
        && plan
            .steps
            .iter()
            .all(|step| step.root.is_absolute() && step.dir.is_absolute()))
    .then_some(plan)
}

pub fn run(path: &Path) {
    let Some(plan) = read_plan(path) else {
        let output = "Could not read the worktree setup plan. The agent starts anyway.";
        say(output);
        report(json!({"phase":"done","failed":[failure("Read setup plan",1,output,None)]}));
        return;
    };
    let commands: Vec<_> = plan
        .steps
        .iter()
        .filter_map(|s| s.setup.as_ref().filter(|c| !c.is_empty()))
        .collect();
    report(json!({"phase":"start","commands":commands}));
    let mut failed = Vec::new();
    for step in &plan.steps {
        let label = step.label.as_deref();
        if let Some(label) = label {
            say(&format!("\x1b[1m{label}\x1b[0m"));
        }
        let mut problem = |command: &str, output: &str| {
            say(output);
            failed.push(failure(command, 1, tail(output, 2000), label));
        };
        if let Some(reason) = &step.problem {
            problem("Read worktree setup", reason);
        }
        if let Err(err) = copy(step) {
            problem("Copy local files", &err.to_string());
        }
        let Some(command) = step.setup.as_ref().filter(|s| !s.is_empty()) else {
            continue;
        };
        let source = step
            .from
            .as_ref()
            .map(|s| format!("\x1b[2m ({s})\x1b[0m"))
            .unwrap_or_default();
        say(&format!(
            "\x1b[1;38;5;208m› Setting up this worktree:\x1b[0m {command}{source}"
        ));
        let start = Instant::now();
        let (code, output) = execute(step, command).unwrap_or_else(|err| (127, err.to_string()));
        let seconds = start.elapsed().as_secs_f64().round();
        if code == 0 {
            say(&format!("\x1b[32m✓ Set up in {seconds}s\x1b[0m"));
        } else {
            failed.push(failure(command, code, &output, label));
            say(&format!(
                "\x1b[31m✗ Setup failed with exit code {code} after {seconds}s. The agent starts anyway.\x1b[0m"
            ));
        }
    }
    say("");
    let mut done = json!({"phase":"done","failed":failed});
    if let Some(key) = plan.key {
        done["key"] = json!(key);
    }
    report(done);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn setup_tail_keeps_the_last_lines_without_terminal_colors() {
        let log = format!("{}\r\x1b[31mfailed 🦀\x1b[0m\r\n", "output\n".repeat(100));
        let output = clean_output(&log);
        assert_eq!(output.lines().count(), 40);
        assert!(output.ends_with("failed 🦀"));
        assert_eq!(tail(&output, 2), " 🦀");
    }

    #[test]
    fn plans_are_single_use_and_require_absolute_paths() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("plan.json");
        fs::write(
            &file,
            json!({"steps":[{"root":dir.path(),"dir":dir.path(),"copy":[]}]}).to_string(),
        )
        .unwrap();
        assert!(read_plan(&file).is_some());
        assert!(read_plan(&file).is_none());
        fs::write(
            &file,
            json!({"steps":[{"root":".","dir":"..","copy":[]}]}).to_string(),
        )
        .unwrap();
        assert!(read_plan(&file).is_none());
    }

    #[test]
    fn setup_reports_signals_as_failure_and_spawn_errors_separately() {
        let dir = tempfile::tempdir().unwrap();
        let mut step: Step =
            serde_json::from_value(json!({"root":dir.path(),"dir":dir.path(),"copy":[]})).unwrap();
        let result = execute(&step, "kill -TERM $$").unwrap();
        assert_eq!(result.0, 1);
        step.dir.push("missing");
        assert!(execute(&step, "true").is_err());
    }
}
