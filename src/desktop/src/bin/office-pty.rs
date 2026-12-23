//! Detached, single-owner PTY supervisor. The office may go away and return
//! while the children, their terminals and exact screen checkpoints stay live.
#[path = "../pty/checkpoint.rs"]
mod checkpoint;
#[path = "../pty/connection.rs"]
mod connection;
#[path = "../pty/ghostty.rs"]
mod ghostty;
#[path = "../pty/kitty.rs"]
mod kitty;
#[path = "../pty/scanner.rs"]
mod scanner;
#[path = "../pty/terminal.rs"]
mod terminal;

use connection::Connection;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{
            fs::{FileTypeExt, MetadataExt, OpenOptionsExt},
            net::{UnixListener, UnixStream},
        },
    },
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use terminal::{Spawn, Terminal};
const VERSION: u8 = 9;
const UNCLAIMED: Duration = Duration::from_secs(30);
const ORPHAN: Duration = Duration::from_secs(30 * 60);
static STOP: AtomicBool = AtomicBool::new(false);
extern "C" fn stop(_: libc::c_int) {
    STOP.store(true, Ordering::Relaxed);
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum Request {
    Hello { token: String },
    Spawn { id: String, opts: Spawn },
    Attach { id: String },
    Write { id: String, data: String },
    Resize { id: String, cols: u16, rows: u16 },
    Kill { id: String },
    Stop,
}

fn matches_token(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |result, (x, y)| result | (x ^ y))
            == 0
}

struct Host {
    token: Option<String>,
    peers: BTreeMap<i32, Connection>,
    owner: Option<i32>,
    sessions: BTreeMap<String, Terminal>,
    idle: Option<Instant>,
    claimed: bool,
    stopping: bool,
}

impl Host {
    fn disconnect(&mut self, fd: i32) {
        self.peers.remove(&fd);
        if self.owner == Some(fd) {
            self.owner = None;
            if self.token.is_none() {
                self.shutdown();
            }
            self.idle = Some(Instant::now() + ORPHAN);
            for session in self.sessions.values_mut() {
                session.attached = false;
            }
        }
    }
    fn send(&mut self, message: Value) {
        if let Some(fd) = self.owner
            && self.peers.get_mut(&fd).unwrap().send(message).is_err()
        {
            self.disconnect(fd);
        }
    }
    fn command(&mut self, fd: i32, request: Request) -> io::Result<()> {
        if self.owner != Some(fd) {
            let authorized = match (&self.token, request) {
                (Some(expected), Request::Hello { token }) => matches_token(&token, expected),
                _ => false,
            };
            if !authorized {
                self.disconnect(fd);
                return Ok(());
            }
            if let Some(old) = self.owner {
                self.disconnect(old);
            }
            self.owner = Some(fd);
            self.claimed = true;
            self.idle = None;
            self.send(json!({"t":"ready","version":VERSION,"sessions":self.sessions.keys().collect::<Vec<_>>()}));
            return Ok(());
        }
        match request {
            Request::Hello { .. } => (),
            Request::Spawn { id, opts } => {
                if self.sessions.contains_key(&id) {
                    return Ok(());
                }
                match Terminal::spawn(&opts, self.token.is_some()) {
                    Ok(session) => {
                        let pid = session.pid();
                        let message = json!({"t":"spawned","id":id,"pid":pid});
                        self.sessions.insert(id, session);
                        self.send(message);
                    }
                    Err(e) => {
                        self.send(json!({"t":"exit","id":id,"exitCode":-1,"error":e.to_string()}))
                    }
                }
            }
            Request::Attach { id } => {
                if let Some(session) = self.sessions.get_mut(&id)
                    && let Some(screen) = &mut session.screen
                {
                    match screen.checkpoint() {
                        Ok(mut frame) => {
                            session.attached = true;
                            frame["t"] = "attached".into();
                            frame["id"] = id.into();
                            frame["pid"] = session.pid().into();
                            frame["cols"] = session.cols.into();
                            frame["rows"] = session.rows.into();
                            self.send(frame);
                        }
                        Err(error) => {
                            eprintln!("Terminal checkpoint failed: {error}");
                            session.hangup();
                            self.send(json!({"t":"gone","id":id}));
                        }
                    }
                } else {
                    self.send(json!({"t":"gone","id":id}));
                }
            }
            Request::Write { id, data } => {
                if let Some(session) = self.sessions.get_mut(&id)
                    && session.write(&data).is_err()
                {
                    session.hangup();
                }
            }
            Request::Resize { id, cols, rows } => {
                if let Some(session) = self.sessions.get_mut(&id)
                    && session.resize(cols, rows).is_ok()
                {
                    if let Some(screen) = &mut session.screen {
                        let reply = screen.resize(cols, rows);
                        respond(session, reply);
                    }
                    if session.attached {
                        self.send(json!({"t":"resized","id":id,"cols":cols,"rows":rows}));
                    }
                }
            }
            Request::Kill { id } => {
                if let Some(session) = self.sessions.get_mut(&id) {
                    if self.token.is_none() {
                        session.terminate();
                    } else {
                        session.hangup();
                    }
                }
            }
            Request::Stop => self.shutdown(),
        }
        Ok(())
    }

    fn receive(&mut self, fd: i32) -> io::Result<()> {
        let Some(peer) = self.peers.get_mut(&fd) else {
            return Ok(());
        };
        let Ok(lines) = peer
            .flush()
            .and_then(|()| peer.read(self.owner == Some(fd)))
        else {
            self.disconnect(fd);
            return Ok(());
        };
        for line in lines {
            if self.stopping || !self.peers.contains_key(&fd) {
                break;
            }
            match serde_json::from_slice(&line) {
                Ok(command) => self.command(fd, command)?,
                Err(_) if self.owner != Some(fd) => self.disconnect(fd),
                Err(_) => (),
            }
        }
        Ok(())
    }

    fn terminal(&mut self, id: &str, fd: libc::pollfd) -> io::Result<()> {
        let session = self.sessions.get_mut(id).unwrap();
        if fd.revents & libc::POLLOUT != 0 && session.flush().is_err() {
            session.hangup();
        }
        let exit = session.exited()?;
        // Read the last bytes before publishing exit, including short-lived
        // commands that wrote their whole output before the first poll.
        if fd.revents != 0 || exit.is_some() {
            loop {
                let session = self.sessions.get_mut(id).unwrap();
                match session.read() {
                    Ok(Some(data)) if !data.is_empty() => {
                        if exit.is_none()
                            && let Some(screen) = &mut session.screen
                        {
                            let reply = screen.write(&data);
                            respond(session, reply);
                        }
                        if session.attached {
                            self.send(json!({"t":"data","id":id,"data":data}));
                        }
                    }
                    Ok(Some(_)) => (),
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
                    _ => {
                        if exit.is_none() {
                            session.hangup();
                        }
                        break;
                    }
                }
                if exit.is_none() {
                    break;
                }
            }
        }
        if let Some(exit) = exit {
            let session = self.sessions.remove(id).unwrap();
            if session.attached {
                self.send(json!({"t":"exit","id":id,"exitCode":exit.code().unwrap_or(0)}));
            }
        }
        Ok(())
    }

    fn shutdown(&mut self) {
        self.stopping = true;
        for session in self.sessions.values_mut() {
            session.hangup();
        }
    }

    fn run(&mut self, listener: Option<UnixListener>) -> io::Result<()> {
        loop {
            if STOP.load(Ordering::Relaxed) || self.idle.is_some_and(|when| when <= Instant::now())
            {
                self.shutdown();
            }
            if self.sessions.is_empty() && (self.stopping || (self.owner.is_none() && self.claimed))
            {
                return Ok(());
            }
            self.peers
                .retain(|&fd, p| Some(fd) == self.owner || !p.expired());
            let mut polls = vec![libc::pollfd {
                fd: if self.stopping {
                    -1
                } else {
                    listener.as_ref().map_or(-1, AsRawFd::as_raw_fd)
                },
                events: libc::POLLIN,
                revents: 0,
            }];
            polls.extend(self.peers.values().map(Connection::poll));
            let start = polls.len();
            let ids: Vec<_> = self.sessions.keys().cloned().collect();
            polls.extend(self.sessions.values().map(Terminal::poll));
            // SAFETY: polls is contiguous and not mutated until poll returns.
            let timeout = if self.sessions.is_empty() { 1000 } else { 200 };
            if unsafe { libc::poll(polls.as_mut_ptr(), polls.len() as _, timeout) } < 0 {
                let e = io::Error::last_os_error();
                if e.kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                return Err(e);
            }
            if polls[0].revents != 0
                && let Some(ref server) = listener
                && let Ok((socket, _)) = server.accept()
                && self.peers.len() < 32
            {
                self.peers
                    .insert(socket.as_raw_fd(), Connection::new(socket)?);
            }
            // Process output already waiting at the old size before resize.
            for (key, fd) in ids.iter().zip(&polls[start..]) {
                self.terminal(key, *fd)?;
            }
            for fd in &polls[1..start] {
                if fd.revents != 0 && !self.stopping {
                    self.receive(fd.fd)?;
                }
            }
        }
    }
}
// A failed terminal must not terminate other workers on the floor.
fn respond(session: &mut Terminal, reply: io::Result<String>) {
    match reply {
        Ok(response) if response.is_empty() => (),
        Ok(response) => {
            if session.write(&response).is_err() {
                session.hangup();
            }
        }
        Err(error) => {
            eprintln!("Terminal state update failed: {error}");
            session.screen = None;
            session.hangup();
        }
    }
}

struct SocketPath(PathBuf);
impl Drop for SocketPath {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn publish_token(path: &Path) -> io::Result<String> {
    let mut bytes = [0u8; 24];
    File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    use std::fmt::Write as _;
    let mut token = String::with_capacity(48);
    for byte in bytes {
        write!(token, "{byte:02x}").unwrap();
    }
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    write!(tmp, "{}", json!({"token":token}))?;
    tmp.persist(path)?;
    Ok(token)
}

fn main() -> io::Result<()> {
    let mut argv = env::args_os().skip(1);
    let socket = PathBuf::from(
        argv.next()
            .ok_or_else(|| io::Error::other("missing socket"))?,
    );
    if socket == Path::new("--checkpoint") {
        return checkpoint::verify();
    }
    // SAFETY: installed before serving. The handler only sets an atomic flag.
    unsafe {
        libc::umask(0o077);
        for sig in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
            libc::signal(sig, stop as *const () as libc::sighandler_t);
        }
    }
    if socket == Path::new("--local") {
        return local();
    }
    let info = PathBuf::from(
        argv.next()
            .ok_or_else(|| io::Error::other("missing token path"))?,
    );
    // Serialize concurrent launch attempts. A loser must never unlink the live
    // socket or replace its token, including at the abbreviated /tmp path.
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(info.with_extension("lock"))?;
    match lock.try_lock() {
        Ok(()) => (),
        Err(std::fs::TryLockError::WouldBlock) => return Ok(()),
        Err(std::fs::TryLockError::Error(e)) => return Err(e),
    }
    if let Ok(meta) = fs::symlink_metadata(&socket) {
        if !meta.file_type().is_socket() || meta.uid() != lock.metadata()?.uid() {
            return Err(io::Error::other(
                "refusing to replace unrelated socket path",
            ));
        }
        if UnixStream::connect(&socket).is_ok() {
            return Ok(());
        }
        fs::remove_file(&socket)?;
    }
    let listener = UnixListener::bind(&socket)?;
    let _cleanup = SocketPath(socket);
    listener.set_nonblocking(true)?;
    let token = publish_token(&info)?;
    Host {
        token: Some(token),
        peers: BTreeMap::new(),
        owner: None,
        sessions: BTreeMap::new(),
        idle: Some(Instant::now() + UNCLAIMED),
        claimed: false,
        stopping: false,
    }
    .run(Some(listener))
}

// An inherited Node JSON IPC channel is already private to the spawning
// process. No listener, token file, checkpoint renderer or orphan grace period.
fn local() -> io::Result<()> {
    if env::var("NODE_CHANNEL_FD").as_deref() != Ok("3") {
        return Err(io::Error::other("missing local PTY channel"));
    }
    // SAFETY: Node created a duplex Unix socket on descriptor 3 via stdio
    // 'ipc'. Verify that it is a socket and prevent worker inheritance.
    let socket = unsafe {
        let mut stat = std::mem::zeroed();
        if libc::fstat(3, &mut stat) < 0
            || stat.st_mode & libc::S_IFMT != libc::S_IFSOCK
            || libc::fcntl(3, libc::F_SETFD, libc::FD_CLOEXEC) < 0
        {
            return Err(io::Error::other("invalid local PTY socket"));
        }
        UnixStream::from_raw_fd(3)
    };
    Host {
        token: None,
        peers: BTreeMap::from([(3, Connection::new(socket)?)]),
        owner: Some(3),
        sessions: BTreeMap::new(),
        idle: None,
        claimed: true,
        stopping: false,
    }
    .run(None)
}
