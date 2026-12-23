//! Synchronous daemon lifecycle. Run open/stop and HTTP probes off the AppKit
//! thread. The host owns only children it starts, never an attached office.
mod http;
mod ipc;
mod runtime;
mod settings;
mod stream;

use ipc::Channel;
use runtime::{Runtime, capture};
#[cfg(target_os = "macos")]
pub use runtime::{quick_send, startup_check};
use serde_json::{Value, json};
pub use settings::{Settings, default_office_dir};
use std::{
    fs,
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::{self, Child, Command, ExitStatus},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

const DEFAULT_PORT: u16 = 4600;
const STOP_GRACE: Duration = Duration::from_secs(8);

#[derive(Debug, PartialEq)]
enum Port {
    Office,
    Other,
    Free,
}

fn get(port: u16, path: &str, limit: u64) -> Result<Vec<u8>, ureq::Error> {
    let config = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_millis(1500)))
        .build();
    let mut response = ureq::Agent::new_with_config(config)
        .get(format!("http://127.0.0.1:{port}/{path}"))
        .call()?;
    if response.status() != 200 {
        return Ok(Vec::new());
    }
    response.body_mut().with_config().limit(limit).read_to_vec()
}

pub fn status(port: u16) -> Option<Value> {
    serde_json::from_slice(&get(port, "api/status", 1024 * 1024).ok()?).ok()
}

fn probe(port: u16) -> Port {
    match get(port, "dashboard", 64 * 1024) {
        Ok(body) if String::from_utf8_lossy(&body).contains("<title>Droid Office</title>") => {
            Port::Office
        }
        Err(ureq::Error::Io(e)) if e.kind() == io::ErrorKind::ConnectionRefused => Port::Free,
        _ => Port::Other,
    }
}

fn check_cancelled(cancelled: &AtomicBool) -> Result<(), String> {
    if cancelled.load(Ordering::Relaxed) {
        Err("Office launch cancelled".into())
    } else {
        Ok(())
    }
}

fn find_port(
    first: u16,
    data: &Path,
    isolated: bool,
    cancelled: &AtomicBool,
) -> Result<(u16, bool), String> {
    if isolated {
        if first == DEFAULT_PORT || probe(first) != Port::Office {
            return Err(format!(
                "--user-data-dir is set: start an office on a port other than {DEFAULT_PORT} first and put that port in {}.",
                data.join("settings.json").display()
            ));
        }
        return Ok((first, true));
    }
    let last = first.saturating_add(19);
    for port in first..=last {
        check_cancelled(cancelled)?;
        match probe(port) {
            Port::Office => return Ok((port, true)),
            Port::Free => return Ok((port, false)),
            Port::Other => (),
        }
    }
    Err(format!("Ports {first} to {last} are all in use."))
}

fn listener(port: u16, cancelled: &AtomicBool) -> Option<i32> {
    let lsof = if cfg!(target_os = "macos") {
        "/usr/sbin/lsof"
    } else {
        "/usr/bin/lsof"
    };
    let output = capture(
        Command::new(lsof).args(["-nP", "-t", &format!("-iTCP:{port}"), "-sTCP:LISTEN"]),
        3,
        cancelled,
    )?;
    output.trim().parse::<i32>().ok().filter(|&pid| pid > 1)
}

fn matches_runtime(pid: i32, runtime: &Runtime, cancelled: &AtomicBool) -> bool {
    let Some(command) = capture(
        Command::new("/bin/ps").args(["-ww", "-o", "command=", "-p", &pid.to_string()]),
        3,
        cancelled,
    ) else {
        return false;
    };
    let prefix = format!("{} {}", runtime.node.display(), runtime.cli.display());
    command
        .trim()
        .strip_prefix(&prefix)
        .is_some_and(|suffix| suffix.is_empty() || suffix.starts_with(' '))
}

// A daemon left by a crashed host has lost its update channel. Replace it only
// if both the listener and the complete Node + CLI paths match this app.
fn stop_left(port: u16, runtime: &Runtime, cancelled: &AtomicBool) -> Result<bool, String> {
    let Some(pid) = listener(port, cancelled) else {
        return Ok(false);
    };
    if !matches_runtime(pid, runtime, cancelled) {
        return Ok(false);
    }
    check_cancelled(cancelled)?;
    signal(pid, libc::SIGTERM).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + STOP_GRACE;
    while signal(pid, 0).is_ok() {
        check_cancelled(cancelled)?;
        if Instant::now() >= deadline {
            if listener(port, cancelled) == Some(pid) && matches_runtime(pid, runtime, cancelled) {
                signal(pid, libc::SIGKILL).map_err(|e| e.to_string())?;
            }
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    Ok(true)
}

fn signal(pid: i32, sig: i32) -> io::Result<()> {
    // SAFETY: only positive single-process IDs from Child or the checked
    // listener above are accepted. No process group or broadcast signals.
    assert!(pid > 1);
    if unsafe { libc::kill(pid, sig) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

fn log_tail(path: &Path) -> io::Result<String> {
    let mut file = fs::File::open(path)?;
    let start = file.metadata()?.len().saturating_sub(32 * 1024);
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.take(32 * 1024).read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes);
    let mut lines: Vec<_> = text.trim_end().lines().rev().take(12).collect();
    lines.reverse();
    Ok(lines.join("\n"))
}

pub struct Office {
    pub port: u16,
    daemon: Option<(Child, Channel)>,
    endpoint: Option<PathBuf>,
    listener: Option<http::Listener>,
}

impl Office {
    pub fn open(
        settings: &Settings,
        data: &Path,
        logs: &Path,
        isolated: bool,
        cancelled: &AtomicBool,
    ) -> Result<Self, String> {
        let endpoint = data.join("quick-send.json");
        let _ = fs::remove_file(&endpoint);
        check_cancelled(cancelled)?;
        let (port, running) = find_port(
            settings.port.unwrap_or(DEFAULT_PORT),
            data,
            isolated,
            cancelled,
        )?;
        let mut office = Self {
            port,
            daemon: None,
            endpoint: None,
            listener: None,
        };
        if !isolated {
            let runtime = Runtime::discover().map_err(|e| e.to_string())?;
            if !running || stop_left(port, &runtime, cancelled)? {
                let dir = settings
                    .office_dir
                    .clone()
                    .unwrap_or_else(default_office_dir);
                let log = logs.join("office.log");
                let command = runtime
                    .command(&log, cancelled)
                    .map_err(|e| e.to_string())?;
                let public = runtime
                    .cli
                    .parent()
                    .unwrap()
                    .parent()
                    .unwrap()
                    .join("dist/public");
                let shipped = runtime.node.ends_with("Contents/Helpers/node");
                office.start_local(command, &dir, &log, cancelled, shipped.then_some(public))?;
            }
            check_cancelled(cancelled)?;
            runtime.install_browser(logs, cancelled);
        }
        check_cancelled(cancelled)?;
        let info = json!({"pid":process::id(),"port":port});
        match settings::write_json(&endpoint, &info) {
            Ok(()) => office.endpoint = Some(endpoint),
            Err(e) => eprintln!("Quick Send endpoint unavailable: {e}"),
        }
        Ok(office)
    }

    /// Exercise the packaged listener, private engine and dashboard with no
    /// settings, login shell, credentials or connection to an installed office.
    pub fn smoke(dir: &Path) -> Result<Self, String> {
        let runtime = Runtime::discover().map_err(|e| e.to_string())?;
        let root = runtime.cli.parent().unwrap().parent().unwrap();
        let log = dir.join("office.log");
        let output = fs::File::create_new(&log).map_err(|e| e.to_string())?;
        let path = std::env::join_paths([
            runtime.node.parent().unwrap(),
            Path::new("/usr/bin"),
            Path::new("/bin"),
        ])
        .map_err(|e| e.to_string())?;
        let mut cmd = Command::new(&runtime.node);
        cmd.arg(&runtime.cli)
            .stdin(std::process::Stdio::null())
            .stdout(output.try_clone().map_err(|e| e.to_string())?)
            .stderr(output)
            .current_dir(dir)
            .env_clear()
            .env("PATH", path)
            .env("HOME", dir)
            .env("TMPDIR", dir)
            .env("DROID_OFFICE_REMOTE_MCP", "off")
            .env("DROID_OFFICE_TAILNET_HTTPS", "off")
            .env("DROID_OFFICE_GUEST_SHARING", "off")
            .env("DROID_OFFICE_TELEMETRY", "off")
            .env("DROID_OFFICE_TAILSCALE_BIN", "/usr/bin/false")
            .env("DROID_OFFICE_AGENT", "/usr/bin/false");
        let port = std::net::TcpListener::bind(("127.0.0.1", 0))
            .and_then(|s| s.local_addr())
            .map_err(|e| e.to_string())?
            .port();
        if port == DEFAULT_PORT {
            return Err("Refusing the default office port".into());
        }
        let mut office = Self {
            port,
            daemon: None,
            endpoint: None,
            listener: None,
        };
        office.start_local(
            cmd,
            &dir.join("office"),
            &log,
            &AtomicBool::new(false),
            Some(root.join("dist/public")),
        )?;
        Ok(office)
    }

    fn start_local(
        &mut self,
        mut command: Command,
        dir: &Path,
        log: &Path,
        cancelled: &AtomicBool,
        public: Option<PathBuf>,
    ) -> Result<(), String> {
        let listener = http::Listener::bind(self.port, public).map_err(|err| err.to_string())?;
        command.env("DROID_OFFICE_HOST_SOCKET", listener.socket());
        self.listener = Some(listener);
        self.start(command, dir, log, cancelled)
    }

    fn start(
        &mut self,
        mut command: Command,
        dir: &Path,
        log: &Path,
        cancelled: &AtomicBool,
    ) -> Result<(), String> {
        if !settings::is_project(dir) {
            command.arg("--home");
        }
        command.arg(dir).arg("--port").arg(self.port.to_string());
        check_cancelled(cancelled)?;
        let node = command.get_program().to_string_lossy().into_owned();
        let (channel, child) =
            Channel::spawn(command).map_err(|e| format!("Cannot start {node}: {e}"))?;
        self.daemon = Some((child, channel));
        let deadline = Instant::now() + Duration::from_secs(90);
        let mut delay = Duration::from_millis(20);
        loop {
            check_cancelled(cancelled)?;
            if let Some(exit) = self.try_wait().map_err(|e| e.to_string())? {
                return Err(format!(
                    "The office stopped as it started ({exit}).\n\n{}",
                    log_tail(log).unwrap_or_default()
                ));
            }
            if probe(self.port) == Port::Office {
                return Ok(());
            }
            if Instant::now() >= deadline {
                return Err(format!(
                    "The office didn't open on port {} in time.\n\n{}",
                    self.port,
                    log_tail(log).unwrap_or_default()
                ));
            }
            thread::sleep(delay);
            delay = (delay * 2).min(Duration::from_millis(250));
        }
    }

    pub fn url(&self) -> String {
        format!("http://localhost:{}/", self.port)
    }
    pub fn owned(&self) -> bool {
        self.daemon.is_some()
    }
    pub fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
        match &mut self.daemon {
            Some((child, _)) => child.try_wait(),
            None => Ok(None),
        }
    }
    pub fn pump(&mut self, run: impl FnMut(Value) -> Result<Value, String>) {
        if let Some((_, channel)) = &mut self.daemon {
            channel.pump(run);
        }
    }
    pub fn report_error(&mut self, kind: &str, reason: &str, exit_code: Option<i32>) {
        if let Some((_, channel)) = &mut self.daemon {
            let reason = exit_code.map_or_else(
                || reason.to_owned(),
                |code| format!("{reason} (exit {code})"),
            );
            channel.send(
                json!({"t":"desktop.error","surface":"mac-companion","kind":kind,"reason":reason}),
            );
        }
    }
    pub fn stop(&mut self, keep_workers: bool) {
        self.listener.take();
        if let Some(endpoint) = self.endpoint.take() {
            let _ = fs::remove_file(endpoint);
        }
        let Some((mut child, _channel)) = self.daemon.take() else {
            return;
        };
        if !matches!(child.try_wait(), Ok(None)) {
            return;
        }
        let _ = signal(
            child.id() as i32,
            if keep_workers {
                libc::SIGTERM
            } else {
                libc::SIGINT
            },
        );
        let deadline = Instant::now() + STOP_GRACE;
        while Instant::now() < deadline {
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            thread::sleep(Duration::from_millis(40));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

impl Drop for Office {
    fn drop(&mut self) {
        self.stop(true);
    }
}

#[cfg(test)]
mod tests;
