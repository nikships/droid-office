use serde_json::Value;
use std::{
    collections::VecDeque,
    io::{self, Read, Write},
    os::{fd::AsRawFd, unix::net::UnixStream},
    time::{Duration, Instant},
};

// An incomplete handshake cannot hold the host or its active peer hostage.
pub struct Connection {
    socket: UnixStream,
    input: Vec<u8>,
    output: VecDeque<u8>,
    deadline: Instant,
}

impl Connection {
    pub fn new(socket: UnixStream) -> io::Result<Self> {
        socket.set_nonblocking(true)?;
        Ok(Self {
            socket,
            input: Vec::new(),
            output: VecDeque::new(),
            deadline: Instant::now() + Duration::from_secs(3),
        })
    }
    pub fn expired(&self) -> bool {
        Instant::now() > self.deadline
    }
    pub fn poll(&self) -> libc::pollfd {
        libc::pollfd {
            fd: self.socket.as_raw_fd(),
            events: libc::POLLIN
                | if self.output.is_empty() {
                    0
                } else {
                    libc::POLLOUT
                },
            revents: 0,
        }
    }
    pub fn send(&mut self, msg: Value) -> io::Result<()> {
        serde_json::to_writer(&mut self.output, &msg)?;
        self.output.push_back(b'\n');
        if self.output.len() > 128 * 1024 * 1024 {
            return Err(io::Error::other("slow office connection"));
        }
        self.flush()
    }
    pub fn flush(&mut self) -> io::Result<()> {
        while !self.output.is_empty() {
            match self.socket.write(self.output.as_slices().0) {
                Ok(0) => return Err(io::Error::other("closed office connection")),
                Ok(n) => {
                    self.output.drain(..n);
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }
    pub fn read(&mut self, authed: bool) -> io::Result<Vec<Vec<u8>>> {
        let mut buf = [0; 65536];
        let n = match self.socket.read(&mut buf) {
            Ok(0) => return Err(io::Error::other("disconnected")),
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let start = self.input.len();
        self.input.extend_from_slice(&buf[..n]);
        if self.input.len() > if authed { 32 * 1024 * 1024 } else { 65536 } {
            return Err(io::Error::other("oversized frame"));
        }
        let mut frames = Vec::new();
        let mut head = 0;
        for i in start..self.input.len() {
            if self.input[i] == b'\n' {
                frames.push(self.input[head..i].to_vec());
                head = i + 1;
            }
        }
        self.input.drain(..head);
        Ok(frames)
    }
}
