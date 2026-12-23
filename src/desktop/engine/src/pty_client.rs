//! Ownership of the Unix PTY helper belongs to the office. Both detached
//! workers and private sign-in sessions use protocol 9. A local channel uses
//! an inherited socket pair and never creates a token or a listener.
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::{self, BufRead, BufReader, Read, Write},
    net::Shutdown,
    os::{
        fd::AsRawFd,
        unix::{
            fs::{FileTypeExt, MetadataExt, OpenOptionsExt},
            net::UnixStream,
            process::CommandExt,
        },
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering},
        mpsc::{self, Receiver, SyncSender},
    },
    thread,
    time::{Duration, Instant},
};

const LIVE: u8 = 0;
const DETACH: u8 = 1;
const STOP: u8 = 2;
const WAIT: Duration = Duration::from_secs(3);
const MAX_FRAME: u64 = 128 * 1024 * 1024;
const STOP_FRAME: &[u8] = b"{\"t\":\"stop\"}\n";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    executable: PathBuf,
    directory: PathBuf,
    data_dir: Option<PathBuf>,
    tmp_dir: PathBuf,
    version: u32,
}

pub fn socket_path(data: &Path, tmp: &Path) -> PathBuf {
    let socket = data.join("pty.sock");
    if socket.as_os_str().len() < 100 {
        return socket;
    }
    let hash = format!("{:x}", Sha256::digest(data.as_os_str().as_encoded_bytes()));
    tmp.join(format!("droid-office-{}.sock", &hash[..16]))
}

pub struct Link {
    commands: Option<SyncSender<String>>,
    state: Arc<AtomicU8>,
}

impl Link {
    pub fn start(
        config: Config,
        event: impl Fn(String) -> bool + Send + 'static,
    ) -> io::Result<Self> {
        let (commands, pending) = mpsc::sync_channel(4096);
        let state = Arc::new(AtomicU8::new(LIVE));
        let flag = state.clone();
        thread::Builder::new()
            .name("office-pty-events".into())
            .spawn(move || {
                let result = run(config, pending, flag, &event);
                let mut closed = json!({"t":"disconnected"});
                if let Err(e) = result {
                    closed["error"] = e.to_string().into();
                }
                event(closed.to_string());
            })?;
        Ok(Self {
            commands: Some(commands),
            state,
        })
    }

    pub fn send(&mut self, mut message: String) -> io::Result<()> {
        if let Some(sender) = &self.commands {
            if message.contains(['\r', '\n']) {
                return Err(io::Error::other("Invalid terminal frame"));
            }
            message.push('\n');
            // The writer may already have seen EOF. The reader reports the
            // authoritative disconnect after delivering any last exit event.
            if let Err(mpsc::TrySendError::Full(_)) = sender.try_send(message) {
                self.close(false);
                return Err(io::Error::other("Terminal input backlog exceeded"));
            }
        }
        Ok(())
    }

    pub fn close(&mut self, stop: bool) {
        if self.commands.is_some() {
            self.state
                .store(if stop { STOP } else { DETACH }, Ordering::Release);
            self.commands.take();
        }
    }
}
impl Drop for Link {
    fn drop(&mut self) {
        self.close(false);
    }
}

type Reader = BufReader<UnixStream>;
fn frame(reader: &mut Reader, limit: u64) -> io::Result<Option<String>> {
    let mut line = String::new();
    if reader.take(limit + 1).read_line(&mut line)? == 0 {
        return Ok(None);
    }
    if !line.ends_with('\n') || line.len() as u64 > limit {
        return Err(io::Error::other("Invalid terminal response"));
    }
    line.pop();
    Ok(Some(line))
}

fn run(
    config: Config,
    pending: Receiver<String>,
    state: Arc<AtomicU8>,
    event: &impl Fn(String) -> bool,
) -> io::Result<()> {
    let (mut input, hello) = if let Some(data) = &config.data_dir {
        let (input, ready) = hosted(&config, data, &state)?;
        (input, Some(ready))
    } else {
        (BufReader::new(private(&config)?), None)
    };
    let mut output = input.get_ref().try_clone()?;
    output.set_write_timeout(Some(Duration::from_secs(30)))?;
    thread::Builder::new()
        .name("office-pty-writes".into())
        .spawn(move || {
            for command in pending {
                if output.write_all(command.as_bytes()).is_err() {
                    break;
                }
            }
            if state.load(Ordering::Acquire) == STOP {
                let _ = output.write_all(STOP_FRAME);
            }
            let _ = output.shutdown(Shutdown::Both);
        })?;
    if hello.is_some_and(|ready| !event(ready)) {
        return Ok(());
    }
    while let Some(message) = frame(&mut input, MAX_FRAME)? {
        if !event(message) {
            break;
        }
    }
    Ok(())
}

fn child(config: &Config) -> Command {
    let mut command = Command::new(&config.executable);
    command
        .env_clear()
        .current_dir(&config.directory)
        .stdin(Stdio::null())
        .stdout(Stdio::null());
    command
}

fn spawn(command: &mut Command) -> io::Result<()> {
    let mut process = command.spawn()?;
    // Never block the JS loop or retain zombies. A detached host continues
    // after this office exits and is reparented by the OS.
    thread::Builder::new()
        .name("office-pty-reaper".into())
        .spawn(move || {
            let _ = process.wait();
        })?;
    Ok(())
}

fn private(config: &Config) -> io::Result<UnixStream> {
    let (reader, writer) = UnixStream::pair()?;
    let fd = writer.as_raw_fd();
    let mut command = child(config);
    // Keep compatibility with the existing helper's inherited fd contract.
    command.arg("--local").env("NODE_CHANNEL_FD", "3");
    // SAFETY: the socket is held until spawn returns. Only async-signal-safe
    // syscalls run in the child before exec. A dup to itself keeps CLOEXEC.
    unsafe {
        command.pre_exec(move || {
            if libc::dup2(fd, 3) < 0 || libc::fcntl(3, libc::F_SETFD, 0) < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    spawn(&mut command)?;
    Ok(reader)
}

fn token(socket: &Path, info: &Path) -> io::Result<String> {
    let meta = fs::symlink_metadata(socket)?;
    // SAFETY: geteuid has no preconditions.
    if !meta.file_type().is_socket() || meta.uid() != unsafe { libc::geteuid() } {
        return Err(io::Error::other("Unsafe terminal socket"));
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(info)?;
    let stat = file.metadata()?;
    if !stat.is_file() || stat.uid() != meta.uid() || stat.mode() & 0o077 != 0 || stat.len() > 4096
    {
        return Err(io::Error::other("Unsafe terminal host token file"));
    }
    let value: Value = serde_json::from_reader(file.take(4096))
        .map_err(|_| io::Error::other("Invalid terminal token"))?;
    value["token"]
        .as_str()
        .filter(|token| !token.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| io::Error::other("Missing terminal token"))
}

fn handshake(socket: &Path, info: &Path, version: u32) -> io::Result<(Reader, String)> {
    let key = token(socket, info)?;
    let mut stream = UnixStream::connect(socket)?;
    stream.set_read_timeout(Some(WAIT))?;
    stream.set_write_timeout(Some(WAIT))?;
    writeln!(stream, "{}", json!({"t":"hello","token":key}))?;
    let mut reader = BufReader::new(stream);
    let ready = frame(&mut reader, 1024 * 1024)?
        .ok_or_else(|| io::Error::other("Terminal authentication failed"))?;
    let response: Value =
        serde_json::from_str(&ready).map_err(|_| io::Error::other("Invalid terminal handshake"))?;
    if response["t"] != "ready" || !response["version"].is_u64() {
        return Err(io::Error::other("Invalid terminal greeting"));
    }
    if response["version"] != version {
        let stream = reader.get_mut();
        stream.write_all(STOP_FRAME)?;
        let _ = stream.shutdown(Shutdown::Write);
        let _ = stream.read(&mut [0; 1]);
        return Err(io::Error::other("Replaced earlier terminal protocol"));
    }
    reader.get_ref().set_read_timeout(None)?;
    Ok((reader, ready))
}

fn hosted(config: &Config, data: &Path, state: &AtomicU8) -> io::Result<(Reader, String)> {
    let socket = socket_path(data, &config.tmp_dir);
    let info = data.join("pty-host.json");
    if let Ok(found) = handshake(&socket, &info, config.version) {
        return Ok(found);
    }
    if state.load(Ordering::Acquire) != LIVE {
        return Err(io::Error::other("Office closed"));
    }
    if !config.executable.is_file() {
        return Err(io::Error::other(
            "Missing office-pty. Run npm run build:desktop to build the Rust helpers.",
        ));
    }
    let path = data.join("pty-host.log");
    let log = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(&path)?;
    let mut command = child(config);
    command.arg(&socket).arg(&info).stderr(log);
    // SAFETY: setsid is async-signal-safe and called once in the forked child.
    unsafe {
        command.pre_exec(|| {
            if libc::setsid() < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    spawn(&mut command)?;
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut delay = 10;
    while Instant::now() < deadline {
        thread::sleep(Duration::from_millis(delay));
        delay = (delay * 2).min(100);
        if let Ok(found) = handshake(&socket, &info, config.version) {
            return Ok(found);
        }
        if state.load(Ordering::Acquire) == DETACH {
            break;
        }
    }
    Err(io::Error::other(format!(
        "Cannot connect to office-pty protocol {}. See {}",
        config.version,
        path.display()
    )))
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::{
        fs::{PermissionsExt, symlink},
        net::UnixListener,
    };
    #[test]
    fn refuses_links_and_readable_tokens() {
        let dir = tempfile::tempdir().unwrap();
        let socket = dir.path().join("pty.sock");
        let _listener = UnixListener::bind(&socket).unwrap();
        let file = dir.path().join("token");
        fs::write(&file, br#"{"token":"secret"}"#).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(token(&socket, &file).is_err());
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        let link = dir.path().join("alias");
        symlink(&file, &link).unwrap();
        assert!(token(&socket, &link).is_err());
        assert_eq!(token(&socket, &file).unwrap(), "secret");
    }
    #[test]
    fn socket_length_uses_bytes() {
        let tmp = Path::new("/tmp");
        assert_eq!(socket_path(Path::new("/d"), tmp), Path::new("/d/pty.sock"));
        let data = PathBuf::from("é".repeat(50));
        let path = socket_path(&data, tmp);
        assert!(path.starts_with(tmp));
        assert!(path.as_os_str().len() < 100);
    }
}
