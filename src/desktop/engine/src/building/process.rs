use super::*;
use std::{
    io::Read,
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

fn pump(
    mut pipe: impl Read + Send + 'static,
    output: Arc<Mutex<Vec<u8>>>,
    limit: usize,
    tail: bool,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        while let Ok(n) = pipe.read(&mut buf) {
            if n == 0 {
                break;
            }
            let Ok(mut out) = output.lock() else {
                break;
            };
            out.extend_from_slice(&buf[..n]);
            if !tail && out.len() > limit {
                break;
            }
            let excess = out.len().saturating_sub(limit);
            out.drain(..excess);
        }
    })
}

pub(crate) fn run(
    cmd: &mut Command,
    timeout: Duration,
    limit: usize,
    tail: bool,
) -> io::Result<std::process::Output> {
    capture(cmd, timeout, limit, tail, false, Stdio::null())
}

// Read-only Git inspection returns a bounded prefix, even when closing the
// stdout pipe early caused Git to exit with SIGPIPE. Other callers retain
// strict overflow handling.
pub(crate) fn prefix(
    cmd: &mut Command,
    timeout: Duration,
    limit: usize,
) -> io::Result<std::process::Output> {
    capture(cmd, timeout, limit, false, true, Stdio::null())
}

// Let the SSH transport stream a private, anonymous file to the CLI.
// Neither credentials nor uploaded bytes belong in process arguments.
pub(crate) fn run_input(
    cmd: &mut Command,
    timeout: Duration,
    limit: usize,
    input: std::fs::File,
) -> io::Result<std::process::Output> {
    capture(cmd, timeout, limit, false, false, Stdio::from(input))
}

fn capture(
    cmd: &mut Command,
    timeout: Duration,
    limit: usize,
    tail: bool,
    prefix: bool,
    input: Stdio,
) -> io::Result<std::process::Output> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd
        .stdin(input)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let output = Arc::new(Mutex::new(Vec::new()));
    let errors = if tail {
        output.clone()
    } else {
        Arc::new(Mutex::new(Vec::new()))
    };
    let stdout = pump(child.stdout.take().unwrap(), output.clone(), limit, tail);
    let stderr = pump(child.stderr.take().unwrap(), errors.clone(), limit, tail);
    let start = Instant::now();
    let mut wait_ms = 1;
    loop {
        if let Some(status) = child.try_wait()?
            && stdout.is_finished()
            && stderr.is_finished()
        {
            let take = |buf: Arc<Mutex<Vec<u8>>>| -> io::Result<Vec<u8>> {
                let mut buf = buf
                    .lock()
                    .map_err(|_| io::Error::other("Could not read command output"))?;
                if !prefix && buf.len() > limit {
                    return Err(io::Error::other("Command output exceeded its limit"));
                }
                Ok(std::mem::take(&mut *buf))
            };
            return Ok(std::process::Output {
                status,
                stdout: take(output)?,
                stderr: take(errors)?,
            });
        }
        if start.elapsed() >= timeout {
            if child.try_wait()?.is_none() {
                #[cfg(unix)]
                {
                    // Only signal the private process group of our unreaped child.
                    let group = -(child.id() as i32);
                    unsafe {
                        libc::kill(group, libc::SIGTERM);
                    }
                    let deadline = Instant::now() + Duration::from_secs(5);
                    while Instant::now() < deadline && child.try_wait()?.is_none() {
                        thread::sleep(Duration::from_millis(20));
                    }
                    if child.try_wait()?.is_none() {
                        unsafe {
                            libc::kill(group, libc::SIGKILL);
                        }
                    }
                }
                let _ = child.kill();
                let _ = child.wait();
            }
            return Err(io::Error::from(io::ErrorKind::TimedOut));
        }
        thread::sleep(Duration::from_millis(wait_ms));
        wait_ms = (wait_ms * 2).min(25);
    }
}

pub(super) fn files(cwd: &Path, tracked_only: bool) -> Option<Vec<String>> {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args(["ls-files", "-z", "--cached"]);
    if !tracked_only {
        cmd.args(["--others", "--exclude-standard"]);
    }
    let (ms, mb) = if tracked_only { (1500, 8) } else { (10000, 64) };
    let result = run(&mut cmd, Duration::from_millis(ms), mb * 1024 * 1024, false).ok()?;
    if !result.status.success() {
        return None;
    }
    Some(
        String::from_utf8_lossy(&result.stdout)
            .split('\0')
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect(),
    )
}
