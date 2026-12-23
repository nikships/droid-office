//! A single ordered stream to the shared Ghostty/Kitty checkpoint codec.
//! Only dimensions and terminal bytes cross it, never worker launch options.
use serde_json::Value;
use std::{
    ffi::OsString,
    io::{self, BufRead, BufReader, Read, Write},
    os::{fd::OwnedFd, unix::net::UnixStream},
    process::{Child, Command},
    time::Duration,
};

pub struct Engine {
    argv: Vec<OsString>,
    running: Option<(Child, BufReader<UnixStream>)>,
}

impl Engine {
    pub fn new(argv: Vec<OsString>) -> Self {
        Self {
            argv,
            running: None,
        }
    }
    fn launch(command: &mut Command) -> io::Result<(Child, BufReader<UnixStream>)> {
        let (host, codec) = UnixStream::pair()?;
        host.set_read_timeout(Some(Duration::from_secs(15)))?;
        host.set_write_timeout(Some(Duration::from_secs(15)))?;
        let child = command
            .env_clear()
            .stdin(OwnedFd::from(codec.try_clone()?))
            .stdout(OwnedFd::from(codec))
            .spawn()?;
        Ok((child, BufReader::new(host)))
    }
    fn start(&self) -> io::Result<(Child, BufReader<UnixStream>)> {
        #[cfg(target_os = "macos")]
        {
            let script = std::path::Path::new(self.argv.last().unwrap());
            let bundle = if script.extension().is_some_and(|ext| ext == "ts") {
                script.with_file_name("../../dist/server/server/pty-checkpoint.bundle.js")
            } else {
                script.with_file_name("pty-checkpoint.bundle.js")
            };
            let (mut child, mut channel) = Self::launch(
                Command::new(std::env::current_exe()?)
                    .arg("--checkpoint")
                    .arg(bundle),
            )?;
            let mut line = String::new();
            let read = channel.read_line(&mut line);
            if read.is_ok() && line == "ready\n" {
                eprintln!("office-pty: JavaScriptCore checkpoint engine ready");
                return Ok((child, channel));
            }
            let _ = child.kill();
            let _ = child.wait();
            read?;
            if line != "no-wasm\n" {
                return Err(io::Error::other("JavaScriptCore checkpoint startup failed"));
            }
            eprintln!(
                "office-pty: JavaScriptCore WebAssembly unavailable, using Node checkpoint engine"
            );
        }
        Self::launch(Command::new(&self.argv[0]).args(&self.argv[1..]))
    }
    pub fn apply(&mut self, op: Value) -> io::Result<Value> {
        // One-shot terminals are mirrored by their live caller and cannot be adopted.
        if self.argv.is_empty() {
            return Ok(Value::Null);
        }
        if self.running.is_none() {
            self.running = Some(self.start()?);
        }
        let (_, socket) = self.running.as_mut().unwrap();
        let mut bytes = serde_json::to_vec(&op)?;
        bytes.push(b'\n');
        socket.get_mut().write_all(&bytes)?;
        bytes.clear();
        socket
            .by_ref()
            .take(128 * 1024 * 1024)
            .read_until(b'\n', &mut bytes)?;
        if bytes.last() != Some(&b'\n') {
            return Err(io::Error::other(
                "checkpoint engine disconnected or oversized response",
            ));
        }
        Ok(serde_json::from_slice(&bytes)?)
    }
    pub fn idle(&mut self) {
        if let Some((mut child, _)) = self.running.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
impl Drop for Engine {
    fn drop(&mut self) {
        self.idle();
    }
}
