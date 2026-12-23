//! Private Factory SDK transport for a native host. The Node host calls the same
//! adapters in-process. A native host starts one sidecar per credential lifetime,
//! sends work with `request`, and polls `receive` for replies and cloud events.
//! Neither process arguments nor diagnostics contain request payloads.
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TrySendError},
    thread,
    time::{Duration, Instant},
};

pub mod local;

const MAX_FRAME: usize = 8 * 1024 * 1024;
const MAX_PENDING: usize = 32;

#[derive(Clone, Copy)]
pub enum Operation {
    Discover,
    LocalPrewarm,
    LocalStop,
    LocalTrust,
    LocalInitialize,
    LocalProvision,
    LocalClose,
    LocalDisconnect,
    CloudSync,
    CloudState,
    CloudLive,
    CloudAnswer,
    CloudDisconnect,
    Label,
}
impl Operation {
    fn method(self) -> &'static str {
        match self {
            Self::Discover => "discover",
            Self::LocalPrewarm => "local.prewarm",
            Self::LocalStop => "local.stop",
            Self::LocalTrust => "local.trust",
            Self::LocalInitialize => "local.initialize",
            Self::LocalProvision => "local.provision",
            Self::LocalClose => "local.close",
            Self::LocalDisconnect => "local.disconnect",
            Self::CloudSync => "cloud.sync",
            Self::CloudState => "cloud.state",
            Self::CloudLive => "cloud.live",
            Self::CloudAnswer => "cloud.answer",
            Self::CloudDisconnect => "cloud.disconnect",
            Self::Label => "label",
        }
    }
}

pub enum Frame {
    Reply {
        id: u64,
        result: Result<Value, &'static str>,
    },
    Event {
        event: String,
        data: Value,
    },
}

pub struct FactorySdk {
    child: Child,
    sender: Option<SyncSender<Vec<u8>>>,
    receiver: Option<Receiver<Vec<u8>>>,
    next_id: u64,
    pending: HashSet<u64>,
}

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "Invalid Factory SDK frame")
}
fn closed() -> io::Error {
    io::Error::new(io::ErrorKind::BrokenPipe, "Factory SDK disconnected")
}

impl FactorySdk {
    /// `entry` is the compiled server/factory/sdk/sidecar.js.
    pub fn start(
        node: &Path,
        entry: &Path,
        data_dir: &Path,
        droid: &Path,
        api_key: Option<&str>,
    ) -> io::Result<Self> {
        if ![node, entry, data_dir, droid]
            .iter()
            .all(|p| p.is_absolute() && p.to_str().is_some())
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Expected absolute Factory SDK paths",
            ));
        }
        let mut sdk = Self::spawn(node, entry, api_key, |_| {})?;
        let config = json!({"dataDir":data_dir,"droid":droid});
        let open = sdk.send("open", config)?;
        match sdk.receive(Duration::from_secs(20))? {
            Some(Frame::Reply { id, result: Ok(_) }) if id == open => Ok(sdk),
            None => Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "Factory SDK startup timed out",
            )),
            _ => Err(invalid()),
        }
    }

    fn spawn(
        node: &Path,
        entry: &Path,
        api_key: Option<&str>,
        configure: impl FnOnce(&mut Command),
    ) -> io::Result<Self> {
        let mut command = Command::new(node);
        configure(&mut command);
        command.env_remove("DROID_OFFICE_FACTORY_SDK_KEY");
        if let Some(key) = api_key {
            command.env("DROID_OFFICE_FACTORY_SDK_KEY", key);
        }
        let mut child = command
            .arg("--")
            .arg(entry)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_DEBUG")
            .env_remove("NODE_PATH")
            .env_remove("APPLE_ID")
            .env_remove("APPLE_APP_SPECIFIC_PASSWORD")
            .env_remove("APPLE_TEAM_ID")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let mut writer = child.stdin.take().expect("piped stdin");
        let reader = child.stdout.take().expect("piped stdout");
        let (sender, writes) = mpsc::sync_channel::<Vec<u8>>(4);
        let (reads, receiver) = mpsc::sync_channel(8);
        let sdk = Self {
            child,
            sender: Some(sender),
            receiver: Some(receiver),
            next_id: 0,
            pending: HashSet::new(),
        };
        thread::Builder::new()
            .name("factory-write".into())
            .spawn(move || {
                while let Ok(bytes) = writes.recv() {
                    if writer.write_all(&bytes).is_err() {
                        break;
                    }
                }
            })?;
        thread::Builder::new()
            .name("factory-read".into())
            .spawn(move || {
                let mut input = BufReader::new(reader);
                while let Ok(frame) = read_line(&mut input) {
                    if reads.send(frame).is_err() {
                        break;
                    }
                }
            })?;
        Ok(sdk)
    }
    /// Returns an ID immediately. A full queue reports WouldBlock so that a
    /// producer never deadlocks against a consumer waiting to drain live events.
    pub fn request(&mut self, op: Operation, params: Value) -> io::Result<u64> {
        self.send(op.method(), params)
    }
    fn send(&mut self, method: &str, params: Value) -> io::Result<u64> {
        if self.pending.len() >= MAX_PENDING {
            return Err(io::ErrorKind::WouldBlock.into());
        }
        let id = self.next_id + 1;
        let mut line = serde_json::to_vec(&json!({"id":id,"method":method,"params":params}))?;
        if line.len() >= MAX_FRAME {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        line.push(b'\n');
        self.sender
            .as_ref()
            .ok_or_else(closed)?
            .try_send(line)
            .map_err(|err| match err {
                TrySendError::Full(_) => io::Error::from(io::ErrorKind::WouldBlock),
                TrySendError::Disconnected(_) => closed(),
            })?;
        self.next_id = id;
        self.pending.insert(id);
        Ok(id)
    }

    pub fn receive(&mut self, timeout: Duration) -> io::Result<Option<Frame>> {
        let line = match self
            .receiver
            .as_ref()
            .ok_or_else(closed)?
            .recv_timeout(timeout)
        {
            Err(RecvTimeoutError::Timeout) => return Ok(None),
            Err(RecvTimeoutError::Disconnected) => return Err(closed()),
            Ok(bytes) => bytes,
        };
        let frame = decode(&line)?;
        if let Frame::Reply { id, .. } = &frame
            && !self.pending.remove(id)
        {
            return Err(invalid());
        }
        Ok(Some(frame))
    }
}

impl Drop for FactorySdk {
    fn drop(&mut self) {
        // Closing the input pipe cancels discovery and isolated label work, and
        // disconnects relay and daemon clients without killing a shared daemon.
        self.sender.take();
        self.receiver.take();
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(20)),
                Err(_) => break,
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn read_line(reader: &mut impl BufRead) -> io::Result<Vec<u8>> {
    let mut line = vec![];
    reader.take(MAX_FRAME as u64).read_until(b'\n', &mut line)?;
    if line.pop() != Some(b'\n') {
        return Err(invalid());
    }
    Ok(line)
}

fn decode(line: &[u8]) -> io::Result<Frame> {
    let mut v: Value = serde_json::from_slice(line).map_err(|_| invalid())?;
    if let Some(id) = v["id"].as_u64() {
        let result = if v["error"].is_string() {
            Err("Factory SDK request failed")
        } else if v.get("result").is_some() {
            Ok(v["result"].take())
        } else {
            return Err(invalid());
        };
        return Ok(Frame::Reply { id, result });
    }
    let event = v["event"].as_str().ok_or_else(invalid)?.to_owned();
    if v.get("data").is_none() {
        return Err(invalid());
    }
    Ok(Frame::Event {
        event,
        data: v["data"].take(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fragmented_and_interleaved_messages_and_private_errors() {
        let input=b"{\"event\":\"live\",\"data\":{}}\n{\"id\":2,\"result\":null}\n{\"id\":1,\"error\":\"secret\"}\n";
        let mut reader = BufReader::with_capacity(2, &input[..]);
        let mut next = || decode(&read_line(&mut reader).unwrap()).unwrap();
        assert!(matches!(next(),Frame::Event{event,..} if event=="live"));
        assert!(matches!(
            next(),
            Frame::Reply {
                id: 2,
                result: Ok(Value::Null)
            }
        ));
        assert!(matches!(
            next(),
            Frame::Reply {
                id: 1,
                result: Err("Factory SDK request failed")
            }
        ));
        assert!(read_line(&mut reader).is_err());
    }
    #[test]
    fn rejects_unterminated_and_oversize_messages() {
        assert!(read_line(&mut &b"{}"[..]).is_err());
        let mut bytes = vec![b' '; MAX_FRAME];
        bytes.push(b'\n');
        assert!(read_line(&mut bytes.as_slice()).is_err());
    }
}
