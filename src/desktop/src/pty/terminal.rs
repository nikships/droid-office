//! The only owner of a worker's controlling terminal. All master I/O is
//! nonblocking and happens on the host's poll loop, in protocol order.
use serde::Deserialize;
use std::{
    collections::{HashMap, VecDeque},
    fs::File,
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::process::CommandExt,
    },
    path::PathBuf,
    process::{Child, Command, ExitStatus},
    time::{Duration, Instant},
};

#[derive(Deserialize)]
pub struct Spawn {
    file: String,
    args: Vec<String>,
    cwd: PathBuf,
    env: HashMap<String, String>,
    pub cols: u16,
    pub rows: u16,
    pub prelude: Option<String>,
}

fn size(cols: u16, rows: u16) -> io::Result<libc::winsize> {
    if cols == 0 || rows == 0 || usize::from(cols) * usize::from(rows) > 1_000_000 {
        return Err(io::Error::other("invalid terminal size"));
    }
    Ok(libc::winsize {
        ws_row: rows,
        ws_col: cols,
        ws_xpixel: 0,
        ws_ypixel: 0,
    })
}

fn pair(cols: u16, rows: u16) -> io::Result<(File, File)> {
    let mut master = -1;
    let mut slave = -1;
    let mut dimensions = size(cols, rows)?;
    // SAFETY: openpty initializes both output fds on success. Each is owned
    // exactly once by File. No other thread can fork between openpty and fcntl.
    unsafe {
        if libc::openpty(
            &mut master,
            &mut slave,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &raw mut dimensions,
        ) < 0
        {
            return Err(io::Error::last_os_error());
        }
        let files = (File::from_raw_fd(master), File::from_raw_fd(slave));
        for fd in [master, slave] {
            if libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) < 0 {
                return Err(io::Error::last_os_error());
            }
        }
        if libc::fcntl(master, libc::F_SETFL, libc::O_NONBLOCK) < 0 {
            return Err(io::Error::last_os_error());
        }
        let mut attrs = std::mem::zeroed();
        if libc::tcgetattr(slave, &mut attrs) < 0 {
            return Err(io::Error::last_os_error());
        }
        attrs.c_iflag |= libc::IUTF8;
        if libc::tcsetattr(slave, libc::TCSANOW, &attrs) < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(files)
    }
}

pub struct Terminal {
    // One-shot terminals are mirrored by their live caller and cannot be adopted.
    pub screen: Option<crate::checkpoint::Screen>,
    master: File,
    child: Child,
    pub attached: bool,
    pub cols: u16,
    pub rows: u16,
    pending: VecDeque<u8>,
    utf8: Vec<u8>,
    stopping: Option<Instant>,
}

impl Terminal {
    pub fn spawn(opts: &Spawn, detachable: bool) -> io::Result<Self> {
        let (master, slave) = pair(opts.cols, opts.rows)?;
        let screen = if detachable {
            Some(crate::checkpoint::Screen::new(
                opts.cols,
                opts.rows,
                opts.prelude.as_deref(),
            )?)
        } else {
            None
        };
        let mut cmd = Command::new(&opts.file);
        cmd.args(&opts.args)
            .current_dir(&opts.cwd)
            .env_clear()
            .envs(&opts.env)
            .env("TERM", "xterm-256color")
            .stdin(slave.try_clone()?)
            .stdout(slave.try_clone()?)
            .stderr(slave);
        // SAFETY: only async-signal-safe operations in the forked process.
        // std has installed the slave on descriptor 0 before this hook.
        unsafe {
            cmd.pre_exec(|| {
                if libc::setsid() < 0 || libc::ioctl(0, libc::TIOCSCTTY as _, 0) < 0 {
                    return Err(io::Error::last_os_error());
                }
                for sig in [libc::SIGINT, libc::SIGTERM, libc::SIGHUP] {
                    libc::signal(sig, libc::SIG_DFL);
                }
                Ok(())
            });
        }
        Ok(Self {
            screen,
            master,
            child: cmd.spawn()?,
            attached: true,
            cols: opts.cols,
            rows: opts.rows,
            pending: VecDeque::new(),
            utf8: Vec::new(),
            stopping: None,
        })
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn poll(&self) -> libc::pollfd {
        libc::pollfd {
            fd: self.master.as_raw_fd(),
            events: libc::POLLIN
                | if self.pending.is_empty() {
                    0
                } else {
                    libc::POLLOUT
                },
            revents: 0,
        }
    }

    pub fn write(&mut self, data: &str) -> io::Result<()> {
        if self.pending.len() + data.len() > 32 * 1024 * 1024 {
            return Err(io::Error::other("PTY input queue full"));
        }
        self.pending.extend(data.as_bytes());
        self.flush()
    }

    pub fn flush(&mut self) -> io::Result<()> {
        while !self.pending.is_empty() {
            match self.master.write(self.pending.as_slices().0) {
                Ok(0) => break,
                Ok(n) => {
                    self.pending.drain(..n);
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }

    pub fn read(&mut self) -> io::Result<Option<String>> {
        let mut buf = [0; 16384];
        match self.master.read(&mut buf) {
            Ok(0) => Ok(None),
            Ok(n) => Ok(Some(decode(&mut self.utf8, &buf[..n]))),
            Err(e) if e.raw_os_error() == Some(libc::EIO) => Ok(None), // Linux slave closed
            Err(e) => Err(e),
        }
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> io::Result<()> {
        let win = size(cols, rows)?;
        // SAFETY: TIOCSWINSZ reads exactly one winsize from this live pointer.
        if unsafe { libc::ioctl(self.master.as_raw_fd(), libc::TIOCSWINSZ as _, &win) } < 0 {
            return Err(io::Error::last_os_error());
        }
        self.cols = cols;
        self.rows = rows;
        Ok(())
    }

    fn signal_group(&self, sig: i32) {
        // SAFETY: setsid created a private session and group for this child.
        // The PID remains reserved until the host reaps it.
        let pid = self.pid() as i32;
        if pid > 1 {
            unsafe {
                libc::kill(-pid, sig);
            }
        }
    }

    pub fn terminate(&mut self) {
        if self.stopping.is_none() {
            self.signal_group(libc::SIGTERM);
            self.stopping = Some(Instant::now() + Duration::from_secs(2));
        }
    }
    pub fn hangup(&mut self) {
        if self.stopping.is_none() {
            self.signal_group(libc::SIGHUP);
            self.stopping = Some(Instant::now() + Duration::from_secs(3));
        }
    }

    pub fn exited(&mut self) -> io::Result<Option<ExitStatus>> {
        if self.stopping.is_some_and(|when| when <= Instant::now()) {
            self.signal_group(libc::SIGKILL);
        }
        self.child.try_wait()
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            self.signal_group(libc::SIGKILL);
            let _ = self.child.wait();
        }
    }
}

// A read may end between any two bytes of a codepoint. Replace malformed
// sequences as Node's UTF-8 decoder does but keep an incomplete suffix.
fn decode(pending: &mut Vec<u8>, bytes: &[u8]) -> String {
    pending.extend_from_slice(bytes);
    let mut data = &pending[..];
    let mut result = String::new();
    loop {
        match str::from_utf8(data) {
            Ok(text) => {
                result.push_str(text);
                pending.clear();
                break;
            }
            Err(error) => {
                let valid = error.valid_up_to();
                result.push_str(str::from_utf8(&data[..valid]).unwrap());
                data = &data[valid..];
                let Some(invalid) = error.error_len() else {
                    pending.drain(..pending.len() - data.len());
                    break;
                };
                result.push(char::REPLACEMENT_CHARACTER);
                data = &data[invalid..];
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn incremental_decoder() {
        let mut pending = Vec::new();
        assert_eq!(decode(&mut pending, b"\xffx\xf0\x9f"), "�x");
        assert_eq!(decode(&mut pending, b"\x98\x80!"), "😀!");
        assert!(pending.is_empty());
    }
}
