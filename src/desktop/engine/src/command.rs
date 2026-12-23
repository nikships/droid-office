//! Run a noninteractive CLI with separate bounded output streams. Waiting for
//! both pipes before reaping the child keeps the Unix group ID reserved while
//! its descendants (including CLI pagers and credential helpers) hold a pipe.
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::{
    io::{self, Read},
    process::{Command, Output, Stdio},
    thread,
    time::{Duration, Instant},
};
fn drain(
    pipe: impl Read + Send + 'static,
    limit: usize,
) -> io::Result<thread::JoinHandle<io::Result<Vec<u8>>>> {
    thread::Builder::new().spawn(move || {
        let mut bytes = vec![];
        pipe.take(limit as u64 + 1).read_to_end(&mut bytes)?;
        if bytes.len() > limit {
            return Err(io::Error::other("Command output exceeded the limit."));
        }
        Ok(bytes)
    })
}
pub(crate) fn capture(cmd: &mut Command, timeout: Duration, limit: usize) -> io::Result<Output> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    cmd.process_group(0);
    let mut child = cmd.spawn()?;
    let mut wait = || {
        let mut out = Some(drain(child.stdout.take().unwrap(), limit)?);
        let mut err = Some(drain(child.stderr.take().unwrap(), limit)?);
        let mut bytes = [Vec::new(), Vec::new()];
        let start = Instant::now();
        loop {
            for (slot, pipe) in bytes.iter_mut().zip([&mut out, &mut err]) {
                if pipe.as_ref().is_some_and(|t| t.is_finished()) {
                    *slot = pipe
                        .take()
                        .unwrap()
                        .join()
                        .map_err(|_| io::Error::other("Command reader failed."))??;
                }
            }
            if out.is_none()
                && err.is_none()
                && let Some(status) = child.try_wait()?
            {
                let [stdout, stderr] = bytes;
                return Ok(Output {
                    status,
                    stdout,
                    stderr,
                });
            }
            if start.elapsed() >= timeout {
                return Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    "Command timed out.",
                ));
            }
            thread::sleep(Duration::from_millis(10));
        }
    };
    match wait() {
        Ok(output) => Ok(output),
        Err(error) => {
            // SAFETY: Child is still unreaped and leads its own process group.
            #[cfg(unix)]
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.kill();
            let _ = child.wait();
            Err(error)
        }
    }
}
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn rejects_truncated_output() {
        let mut cmd = Command::new("/bin/echo");
        cmd.arg("longer");
        assert!(
            capture(&mut cmd, Duration::from_secs(5), 4)
                .unwrap_err()
                .to_string()
                .contains("limit")
        );
    }
}
