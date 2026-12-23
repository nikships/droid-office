use serde_json::{Value, json};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::Shutdown,
    os::{
        fd::AsRawFd,
        unix::{net::UnixStream, process::CommandExt},
    },
    process::{Child, Command},
};

// Node's JSON child_process IPC is a full duplex Unix socket with one JSON
// message per line. Give only this child the socket, never a webview or helper.
pub(super) struct Channel {
    socket: BufReader<UnixStream>,
    partial: Vec<u8>,
}

impl Channel {
    pub fn spawn(mut command: Command) -> io::Result<(Self, Child)> {
        let (host, node) = UnixStream::pair()?;
        host.set_nonblocking(true)?;
        let fd = node.as_raw_fd();
        command
            .env("NODE_CHANNEL_FD", fd.to_string())
            .env("NODE_CHANNEL_SERIALIZATION_MODE", "json");
        // SAFETY: node remains open through spawn. Only change the descriptor's
        // close-on-exec flag after fork using async-signal-safe fcntl.
        unsafe {
            command.pre_exec(move || {
                if libc::fcntl(fd, libc::F_SETFD, 0) == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = command.spawn()?;
        Ok((
            Self {
                socket: BufReader::new(host),
                partial: Vec::new(),
            },
            child,
        ))
    }

    pub fn send(&mut self, value: Value) {
        let mut bytes = value.to_string().into_bytes();
        bytes.push(b'\n');
        // A partial frame must never be followed by another JSON message.
        if self.socket.get_ref().write_all(&bytes).is_err() {
            let _ = self.socket.get_ref().shutdown(Shutdown::Both);
        }
    }

    pub fn pump(&mut self, mut run: impl FnMut(Value) -> Result<Value, String>) {
        // The daemon caps outstanding requests at 32. Bound work per tick too.
        for _ in 0..32 {
            let space = 64 * 1024 - self.partial.len();
            if space == 0 {
                let _ = self.socket.get_ref().shutdown(Shutdown::Both);
                return;
            }
            match self
                .socket
                .by_ref()
                .take(space as u64)
                .read_until(b'\n', &mut self.partial)
            {
                Ok(0) | Err(_) => return, // Includes WouldBlock, retain any partial line.
                Ok(_) if !self.partial.ends_with(b"\n") => continue,
                Ok(_) => (),
            }
            let message = serde_json::from_slice::<Value>(&self.partial);
            self.partial.clear();
            let Ok(message) = message else { continue };
            if let Some((id, command)) = request(&message) {
                let mut reply = json!({"t":"host.update.result","id":id});
                match run(command.clone()) {
                    Ok(state) => reply["state"] = state,
                    Err(error) => reply["error"] = error.into(),
                }
                self.send(reply);
            }
        }
    }
}

fn request(msg: &Value) -> Option<(&str, &Value)> {
    let valid = |s: &&str| !s.is_empty() && s.encode_utf16().count() <= 100;
    let id = msg["id"].as_str().filter(valid)?;
    if msg["t"] != "host.update" {
        return None;
    }
    let command = &msg["command"];
    match command["action"].as_str()? {
        "status" | "check" => Some((id, command)),
        "install" if command["version"].as_str().filter(valid).is_some() => Some((id, command)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fragmented_requests_and_bad_frames() {
        let (host, mut peer) = UnixStream::pair().unwrap();
        host.set_nonblocking(true).unwrap();
        let mut channel = Channel {
            socket: BufReader::new(host),
            partial: Vec::new(),
        };
        peer.write_all(b"bad\n{\"t\":\"host.").unwrap();
        channel.pump(|_| panic!());
        peer.write_all(
            b"update\",\"id\":\"b\",\"command\":{\"action\":\"install\",\"version\":\"1.0\"}}\n",
        )
        .unwrap();
        let mut called = false;
        channel.pump(|v| {
            assert_eq!(v["version"], "1.0");
            called = true;
            Err("busy".into())
        });
        assert!(called);
        let mut reply = String::new();
        BufReader::new(peer).read_line(&mut reply).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&reply).unwrap(),
            json!({"t":"host.update.result","id":"b","error":"busy"})
        );
        for command in [
            json!({"action":"install"}),
            json!({"action":"install","version":"a".repeat(101)}),
            json!({"action":"other"}),
        ] {
            assert!(request(&json!({"id":"x","t":"host.update","command":command})).is_none());
        }
    }
}
