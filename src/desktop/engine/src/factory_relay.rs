//! One sidecar per active Factory computer. Session loads, live notifications,
//! pin refreshes and answers share its private pipes. No request data goes
//! into argv, child diagnostics, or the inherited environment.
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        mpsc::{self, SyncSender},
    },
    thread,
    time::{Duration, Instant},
};
use url::Url;

const REQUEST: usize = 4 * 1024 * 1024;
const FRAME: usize = 8 * 1024 * 1024;
const LIMIT: usize = 32;
const INVALID: &str = "Invalid Factory relay command";
const CLOSED: &str = "Factory relay unavailable";
type Result<T> = std::result::Result<T, &'static str>;
fn nonempty(v: &Value) -> bool {
    v.as_str()
        .is_some_and(|s| !s.is_empty() && !s.contains('\0'))
}
fn pin(v: &Value) -> bool {
    nonempty(&v["keyId"]) && nonempty(&v["publicKey"])
}
fn trusted(c: &Value) -> bool {
    nonempty(&c["id"])
        && nonempty(&c["providerType"])
        && c["relayClientUrl"]
            .as_str()
            .and_then(|s| Url::parse(s).ok())
            .is_some_and(|url| {
                url.scheme() == "wss"
                    && url.username().is_empty()
                    && url.password().is_none()
                    && matches!(
                        url.host_str(),
                        Some("relay.factory.ai" | "relay.eu.factory.ai")
                    )
            })
        && c.get("computerIdentity").is_none_or(pin)
}
#[derive(Default)]
enum Phase {
    #[default]
    New,
    Connecting,
    Connected,
    Authenticating,
    Ready,
}
#[derive(Default)]
struct State {
    phase: Phase,
    pinned: bool,
    pending: HashMap<u32, String>,
}
impl State {
    fn submit(&mut self, id: u32, method: &str, p: Value) -> Result<Vec<u8>> {
        if self.pending.len() >= LIMIT || self.pending.contains_key(&id) || id == 0 {
            return Err(INVALID);
        }
        let args = match method {
            "connect"
                if matches!(self.phase, Phase::New)
                    && trusted(&p["computer"])
                    && nonempty(&p["key"]) =>
            {
                self.pinned = p["computer"].get("computerIdentity").is_some();
                self.phase = Phase::Connecting;
                json!({"computer":p["computer"],"key":p["key"]})
            }
            "pin"
                if self.pinned
                    && p["refresh"].is_u64()
                    && (p["error"] == true || p["identity"].is_null() || pin(&p["identity"])) =>
            {
                json!({"refresh":p["refresh"],"identity":p["identity"],"error":p["error"]==true})
            }
            "authenticate" if matches!(self.phase, Phase::Connected) => {
                self.phase = Phase::Authenticating;
                Value::Null
            }
            _ if !matches!(self.phase, Phase::Ready) => return Err(INVALID),
            "load" | "context" if nonempty(&p["sessionId"]) => json!({"sessionId":p["sessionId"]}),
            "opened" => Value::Null,
            "answer"
                if nonempty(&p["sessionId"])
                    && nonempty(&p["requestId"])
                    && p["answers"].as_array().is_some_and(|items| {
                        !items.is_empty()
                            && items.len() <= 20
                            && items.iter().all(|v| {
                                v["index"].is_i64()
                                    && v["question"].is_string()
                                    && v["answer"].is_string()
                            })
                    }) =>
            {
                json!({"sessionId":p["sessionId"],"requestId":p["requestId"],"answers":p["answers"]})
            }
            _ => return Err(INVALID),
        };
        let mut bytes = serde_json::to_vec(&json!({"id":id,"method":method,"params":args}))
            .map_err(|_| INVALID)?;
        if bytes.len() >= REQUEST {
            return Err(INVALID);
        }
        bytes.push(b'\n');
        self.pending.insert(id, method.into());
        Ok(bytes)
    }
    fn accept(&mut self, p: &Value) -> bool {
        match p["event"].as_str() {
            Some("message") => return p["data"].is_object(),
            Some("refresh") => return self.pinned && p["refresh"].is_u64(),
            Some(_) => return false,
            None => {}
        }
        let Some(id) = p["id"].as_u64().and_then(|n| u32::try_from(n).ok()) else {
            return false;
        };
        let Some(method) = self.pending.remove(&id) else {
            return false;
        };
        if p["error"] == true {
            return true;
        }
        if p.get("result").is_none() {
            return false;
        }
        match method.as_str() {
            "connect" => self.phase = Phase::Connected,
            "authenticate" => self.phase = Phase::Ready,
            _ => {}
        }
        true
    }
}

struct Process(Mutex<Option<Child>>);
impl Process {
    fn stop(&self) {
        let Some(mut child) = self.0.lock().unwrap().take() else {
            return;
        };
        // stdin EOF lets the SDK disconnect. Never wait on the JS event loop,
        // even if the SDK or a writer is stuck in a request.
        thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_millis(500);
            while Instant::now() < deadline {
                if let Ok(Some(_)) = child.try_wait() {
                    return;
                }
                thread::sleep(Duration::from_millis(10));
            }
            let _ = child.kill();
            let _ = child.wait();
        });
    }
}
impl Drop for Process {
    fn drop(&mut self) {
        self.stop();
    }
}

pub struct Relay {
    process: Arc<Process>,
    state: Arc<Mutex<State>>,
    writes: Option<SyncSender<Vec<u8>>>,
}
impl Relay {
    pub fn start(
        node: &Path,
        entry: &Path,
        deliver: impl Fn(String) -> bool + Send + 'static,
    ) -> Result<Self> {
        if !node.is_absolute() || !entry.is_absolute() {
            return Err(INVALID);
        }
        let mut cmd = Command::new(node);
        cmd.arg("--").arg(entry).env_clear();
        for name in [
            "HOME",
            "USERPROFILE",
            "PATH",
            "SystemRoot",
            "TMPDIR",
            "TEMP",
            "TMP",
            "LANG",
            "NODE_EXTRA_CA_CERTS",
            "SSL_CERT_FILE",
            "SSL_CERT_DIR",
            "HTTPS_PROXY",
            "NO_PROXY",
        ] {
            if let Some(value) = std::env::var_os(name) {
                cmd.env(name, value);
            }
        }
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| CLOSED)?;
        let mut output = child.stdin.take().unwrap();
        let mut input = BufReader::new(child.stdout.take().unwrap());
        let process = Arc::new(Process(Mutex::new(Some(child))));
        let state = Arc::new(Mutex::new(State::default()));
        let (sender, writes) = mpsc::sync_channel::<Vec<u8>>(LIMIT);
        let relay = Self {
            process: process.clone(),
            state: state.clone(),
            writes: Some(sender),
        };
        let owner = process.clone();
        thread::Builder::new()
            .name("relay-write".into())
            .spawn(move || {
                while let Ok(bytes) = writes.recv() {
                    if owner.0.lock().unwrap().is_none() || output.write_all(&bytes).is_err() {
                        break;
                    }
                }
                drop(output);
                owner.stop();
            })
            .map_err(|_| CLOSED)?;
        thread::Builder::new()
            .name("relay-read".into())
            .spawn(move || {
                loop {
                    let mut line = String::new();
                    if (&mut input)
                        .take(FRAME as u64)
                        .read_line(&mut line)
                        .is_err()
                        || !line.ends_with('\n')
                    {
                        break;
                    }
                    let Ok(frame) = serde_json::from_str::<Value>(&line) else {
                        break;
                    };
                    // Release the state lock before delivering. The host may synchronously
                    // send the next request while this thread waits for queue space.
                    let accepted = state.lock().unwrap().accept(&frame);
                    if !accepted || !deliver(line) {
                        break;
                    }
                }
                process.stop();
                // Empty input is an out-of-band terminal event, never a JSON frame.
                deliver(String::new());
            })
            .map_err(|_| CLOSED)?;
        Ok(relay)
    }
    pub fn send(&self, id: u32, method: &str, params: &str) -> Result<()> {
        if params.len() >= REQUEST {
            return Err(INVALID);
        }
        let p = serde_json::from_str(params).map_err(|_| INVALID)?;
        let frame = self.state.lock().unwrap().submit(id, method, p)?;
        self.writes
            .as_ref()
            .ok_or(CLOSED)?
            .try_send(frame)
            .map_err(|_| CLOSED)
    }
    pub fn close(&mut self) {
        self.process.stop();
        self.writes.take();
    }
}
impl Drop for Relay {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_factory_wss_and_complete_pins_reach_the_sdk() {
        let mut c = json!({"id":"computer","providerType":"byom"});
        for url in [
            "wss://relay.factory.ai.evil.invalid",
            "ws://relay.factory.ai",
            "wss://user@relay.factory.ai",
        ] {
            c["relayClientUrl"] = json!(url);
            assert!(!trusted(&c));
        }
        c["relayClientUrl"] = json!("wss://relay.eu.factory.ai/v0/client");
        assert!(trusted(&c));
        c["computerIdentity"] = json!({"keyId":"k"});
        assert!(!trusted(&c));
        c["computerIdentity"]["publicKey"] = json!("pin");
        assert!(trusted(&c));
    }
    #[test]
    fn refresh_can_interleave_connect_but_sessions_must_wait_for_auth() {
        let mut s = State::default();
        let cmd = json!({"computer":{"id":"computer","providerType":"byom","relayClientUrl":"wss://relay.factory.ai/v0/client","computerIdentity":{"keyId":"k","publicKey":"pin"}},"key":"test"});
        s.submit(1, "connect", cmd).unwrap();
        assert!(s.submit(2, "load", json!({"sessionId":"s"})).is_err());
        assert!(s.accept(&json!({"event":"refresh","refresh":1})));
        s.submit(
            2,
            "pin",
            json!({"refresh":1,"identity":{"keyId":"new","publicKey":"pin"}}),
        )
        .unwrap();
        assert!(s.accept(&json!({"id":2,"result":null})));
        assert!(s.accept(&json!({"id":1,"result":null})));
        s.submit(3, "authenticate", Value::Null).unwrap();
        assert!(s.submit(4, "opened", Value::Null).is_err());
        assert!(s.accept(&json!({"id":3,"result":null})));
        assert!(!s.accept(&json!({"id":3,"result":null})));
        assert!(s.submit(4, "permission", json!({"allow":true})).is_err());
        for i in 0..LIMIT {
            s.submit(4 + i as u32, "opened", Value::Null).unwrap();
        }
        assert!(s.submit(100, "opened", Value::Null).is_err());
    }
}
