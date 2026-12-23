//! Supervise an isolated build group. A leader can exit while a grandchild
//! still holds the output pipe, so the deadline must outlive the leader.
use super::*;
use std::{
    io::Read,
    process::{Child, Command, ExitStatus, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Default)]
pub struct Cancellation(Arc<AtomicBool>);

fn kill(child: &mut Child) {
    #[cfg(unix)]
    {
        // SAFETY: the child is a session leader. A negative PID addresses just its group.
        if unsafe { libc::kill(-(child.id() as i32), libc::SIGKILL) } == 0 {
            return;
        }
    }
    let _ = child.kill();
}
#[cfg(unix)]
fn signal(status: ExitStatus) -> Option<String> {
    use std::os::unix::process::ExitStatusExt;
    let sig = status.signal()?;
    Some(
        match sig {
            libc::SIGKILL => "SIGKILL",
            libc::SIGTERM => "SIGTERM",
            libc::SIGINT => "SIGINT",
            libc::SIGHUP => "SIGHUP",
            libc::SIGSEGV => "SIGSEGV",
            libc::SIGABRT => "SIGABRT",
            libc::SIGPIPE => "SIGPIPE",
            libc::SIGILL => "SIGILL",
            libc::SIGBUS => "SIGBUS",
            libc::SIGQUIT => "SIGQUIT",
            libc::SIGTRAP => "SIGTRAP",
            libc::SIGFPE => "SIGFPE",
            libc::SIGALRM => "SIGALRM",
            libc::SIGUSR1 => "SIGUSR1",
            libc::SIGUSR2 => "SIGUSR2",
            _ => return Some(format!("signal {sig}")),
        }
        .into(),
    )
}
#[cfg(not(unix))]
fn signal(_: ExitStatus) -> Option<String> {
    None
}

fn command(p: &Value) -> Result<Command, String> {
    let mut cmd = Command::new(text(p, "cmd")?);
    for arg in p["args"].as_array().ok_or("Missing arguments")? {
        cmd.arg(arg.as_str().ok_or("Invalid argument")?);
    }
    if let Some(dir) = p["cwd"].as_str() {
        cmd.current_dir(dir);
    }
    if let Some(path) = p["browserPath"].as_str() {
        cmd.env("PLAYWRIGHT_BROWSERS_PATH", path);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
    }
    if let Some(env) = p["env"].as_object() {
        cmd.env_clear();
        for (key, value) in env {
            if let Some(value) = value.as_str() {
                cmd.env(key, value);
            }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: after fork we only call setsid, which is async-signal-safe.
        unsafe {
            cmd.pre_exec(|| {
                if libc::setsid() == -1 {
                    Err(io::Error::last_os_error())
                } else {
                    Ok(())
                }
            });
        }
    }
    Ok(cmd)
}
const KEEP: usize = 64 * 1024;
fn append(out: &mut Vec<u8>, chunk: &[u8]) {
    out.extend_from_slice(chunk);
    if out.len() > KEEP * 2 {
        out.drain(..out.len() - KEEP);
    }
}
impl Cancellation {
    pub fn cancel(&self) {
        self.0.store(true, Ordering::Release)
    }
    pub fn run(&self, p: &Value) -> Value {
        let outcome = match p["task"].as_str() {
            Some("probe") => toolchain::probe(self, p),
            Some("prime") => apps::prime(self, p).map(|dir| json!({"code":0,"output":dir})),
            Some("clone") => apps::clone_modules(self, p).map(|()| json!({"code":0})),
            _ => self.supervise(p, |_| {}),
        };
        outcome.unwrap_or_else(
            |e| json!({"code":null,"signal":null,"timedOut":false,"output":"","error":e}),
        )
    }
    pub(super) fn supervise(
        &self,
        p: &Value,
        mut progress: impl FnMut(&[u8]),
    ) -> Result<Value, String> {
        let timeout =
            Duration::from_millis(p["timeoutMs"].as_u64().ok_or("Missing command timeout")?);
        let grace = Duration::from_millis(p["graceMs"].as_u64().unwrap_or(2000));
        let mut cmd = command(p)?;
        let (mut reader, writer) = io::pipe().map_err(err)?;
        cmd.stdin(Stdio::null())
            .stdout(writer.try_clone().map_err(err)?)
            .stderr(writer);
        if self.0.load(Ordering::Acquire) {
            return Err("Cancelled".into());
        }
        let mut child = cmd.spawn().map_err(err)?;
        drop(cmd);
        let start = Instant::now();
        // A bounded channel applies backpressure even if a broken build logs forever.
        let (tx, rx) = mpsc::sync_channel(4);
        if let Err(e) = thread::Builder::new()
            .name("whiteboard-log".into())
            .spawn(move || {
                let mut buf = [0; 8192];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            if tx.send(buf[..n].to_vec()).is_err() {
                                break;
                            }
                        }
                        Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
            })
        {
            kill(&mut child);
            let _ = child.wait();
            return Err(err(e));
        }
        let mut log = Vec::new();
        let mut status = None;
        let mut eof = false;
        let mut timed_out = false;
        let mut exited = None;
        let mut killed = None;
        let tick = Duration::from_millis(10);
        loop {
            if status.is_none() {
                match child.try_wait() {
                    Ok(Some(code)) => {
                        status = Some(code);
                        exited = Some(Instant::now());
                    }
                    Ok(None) => {}
                    Err(e) => {
                        kill(&mut child);
                        let _ = child.wait();
                        return Err(err(e));
                    }
                }
            }
            if eof && status.is_some() {
                break;
            }
            if let Some(when) = killed {
                // A descendant can detach from the group entirely. Never block waiting
                // for that process to close inherited stdout after group cancellation.
                if Instant::now().duration_since(when) >= Duration::from_millis(200) {
                    break;
                }
            } else if start.elapsed() >= timeout
                || self.0.load(Ordering::Acquire)
                || exited.is_some_and(|when| when.elapsed() >= grace)
            {
                timed_out = start.elapsed() >= timeout;
                kill(&mut child);
                killed = Some(Instant::now());
            }
            if eof {
                thread::sleep(tick);
                continue;
            }
            match rx.recv_timeout(tick) {
                Ok(chunk) => {
                    progress(&chunk);
                    append(&mut log, &chunk)
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => eof = true,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
        let status = match status {
            Some(status) => status,
            None => child.wait().map_err(err)?,
        };
        Ok(
            json!({"code":status.code(),"signal":signal(status),"timedOut":timed_out,"output":String::from_utf8_lossy(&log)}),
        )
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn deadline_survives_leader_exit() {
        let start = Instant::now();
        let result = Cancellation::default()
            .run(&json!({"cmd":"/bin/sh","args":["-c","echo ready; sleep 20 &"],"timeoutMs":300}));
        assert_eq!(result["timedOut"], true);
        assert_eq!(result["output"], "ready\n");
        assert!(start.elapsed() < Duration::from_secs(5));
    }
    #[test]
    fn cancellation_and_large_logs() {
        let token = Cancellation::default();
        token.cancel();
        assert!(token.run(&json!({"cmd":"/bin/true","args":[],"timeoutMs":500}))["code"].is_null());
        let mut log = Vec::new();
        for _ in 0..300 {
            append(&mut log, &[0; 8192]);
        }
        assert!(log.len() <= 2 * KEEP);
    }
}
