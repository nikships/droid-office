//! A single owner serializes use of the desktop's persisted local daemon.
//! Cancellation interrupts a blocked response, even if the request queue is
//! full. A launch is never retried after an ambiguous transport failure.
use super::*;
use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

const UNAVAILABLE: &str = "Local Factory SDK is unavailable";
const FAILED: &str = "Local Factory SDK request failed";
const CLOSED: &str = "Local Factory SDK was disconnected";
const BUSY: &str = "Local Factory SDK queue is full";
const REPLY_TIMEOUT: Duration = Duration::from_secs(180);
const START_TIMEOUT: Duration = Duration::from_secs(20);
const CLOSE_TIMEOUT: Duration = Duration::from_secs(4);
const STEP: Duration = Duration::from_millis(40);

pub type Reply = Result<Value, &'static str>;
pub type Callback = Box<dyn FnOnce(Reply) + Send + 'static>;

#[derive(PartialEq)]
struct Identity {
    droid: PathBuf,
    key: Option<String>,
    ambient: Option<std::ffi::OsString>,
    keyring: Option<std::ffi::OsString>,
}
impl Identity {
    fn new(droid: PathBuf, key: Option<String>) -> Self {
        Self {
            droid,
            key,
            ambient: std::env::var_os("FACTORY_API_KEY"),
            keyring: std::env::var_os("FACTORY_DISABLE_KEYRING"),
        }
    }
}
struct Request {
    identity: Identity,
    prewarm: bool,
    params: Value,
    callback: Callback,
}
struct End {
    stop: bool,
    callback: Callback,
}
#[derive(Default)]
struct Control {
    closing: AtomicBool,
    end: Mutex<Option<End>>,
}
struct Owner {
    node: PathBuf,
    entry: PathBuf,
    home: PathBuf,
    data_dir: PathBuf,
    control: Arc<Control>,
    sdk: Option<(Identity, FactorySdk)>,
}
pub struct LocalSessions {
    tx: Option<SyncSender<Request>>,
    control: Arc<Control>,
}

impl LocalSessions {
    pub fn new(
        node: PathBuf,
        entry: PathBuf,
        home: PathBuf,
        data_dir: PathBuf,
    ) -> Result<Self, &'static str> {
        if ![&node, &entry, &home, &data_dir]
            .iter()
            .all(|p| p.is_absolute() && p.to_str().is_some())
        {
            return Err(UNAVAILABLE);
        }
        let control = Arc::new(Control::default());
        let owner = Owner {
            node,
            entry,
            home,
            data_dir,
            control: control.clone(),
            sdk: None,
        };
        let (tx, rx) = mpsc::sync_channel(MAX_PENDING);
        thread::Builder::new()
            .name("factory-local".into())
            .spawn(move || owner.run(rx))
            .map_err(|_| UNAVAILABLE)?;
        Ok(Self {
            tx: Some(tx),
            control,
        })
    }
    pub fn submit(
        &self,
        droid: PathBuf,
        key: Option<String>,
        prewarm: bool,
        params: &str,
        callback: Callback,
    ) -> Result<(), &'static str> {
        if !droid.is_absolute()
            || params.len() > 512 * 1024
            || key.as_ref().is_some_and(|v| v.len() > 65536)
        {
            return Err(FAILED);
        }
        let params: Value = serde_json::from_str(params).map_err(|_| FAILED)?;
        if !params.is_object() {
            return Err(FAILED);
        }
        self.tx
            .as_ref()
            .ok_or(CLOSED)?
            .try_send(Request {
                identity: Identity::new(droid, key),
                prewarm,
                params,
                callback,
            })
            .map_err(|e| match e {
                TrySendError::Full(_) => BUSY,
                TrySendError::Disconnected(_) => CLOSED,
            })
    }
    pub fn close(&mut self, stop: bool, callback: Callback) {
        if self.tx.is_none() {
            callback(Ok(Value::Null));
            return;
        }
        *self.control.end.lock().unwrap_or_else(|e| e.into_inner()) = Some(End { stop, callback });
        self.control.closing.store(true, Ordering::Release);
        self.tx.take();
    }
}
impl Drop for LocalSessions {
    fn drop(&mut self) {
        self.control.closing.store(true, Ordering::Release);
    }
}

// Only decode allowlisted results. Diagnostics and raw SDK session metadata
// must never leak into an office error or a launch descriptor.
fn response(
    sdk: &mut FactorySdk,
    id: u64,
    deadline: Duration,
    cancel: Option<&Control>,
) -> Result<Reply, &'static str> {
    let start = Instant::now();
    while start.elapsed() < deadline {
        if cancel.is_some_and(|control| control.closing.load(Ordering::Acquire)) {
            return Err(CLOSED);
        }
        match sdk.receive(STEP).map_err(|_| UNAVAILABLE)? {
            Some(Frame::Reply { id: reply, result }) if reply == id => {
                return Ok(result.map_err(|_| FAILED));
            }
            Some(_) if cancel.is_some() => return Err(UNAVAILABLE),
            _ => {}
        }
    }
    Err("Local Factory SDK timed out")
}
impl Owner {
    fn open(&self, identity: &Identity, closing: bool) -> Result<FactorySdk, &'static str> {
        let mut sdk = FactorySdk::spawn(
            &self.node,
            &self.entry,
            identity.key.as_deref(),
            |command| {
                // The thread might have dequeued this request after a settings change.
                // Preserve its credential snapshot, even if the office environment changed.
                for (name, value) in [
                    ("FACTORY_API_KEY", &identity.ambient),
                    ("FACTORY_DISABLE_KEYRING", &identity.keyring),
                ] {
                    if let Some(value) = value {
                        command.env(name, value);
                    } else {
                        command.env_remove(name);
                    }
                }
            },
        )
        .map_err(|_| UNAVAILABLE)?;
        let config = json!({
            "managed":true,
            "dataDir":self.data_dir,
            "home":self.home,
            "droid":identity.droid,
        });
        let id = sdk.send("open", config).map_err(|_| UNAVAILABLE)?;
        response(
            &mut sdk,
            id,
            if closing {
                CLOSE_TIMEOUT
            } else {
                START_TIMEOUT
            },
            (!closing).then_some(self.control.as_ref()),
        )??;
        Ok(sdk)
    }
    fn execute(&mut self, identity: Identity, prewarm: bool, params: Value) -> Reply {
        if self.control.closing.load(Ordering::Acquire) {
            return Err(CLOSED);
        }
        if self.sdk.as_ref().is_none_or(|(old, _)| old != &identity) {
            self.sdk.take();
            if self.control.closing.load(Ordering::Acquire) {
                return Err(CLOSED);
            }
            let sdk = self.open(&identity, false)?;
            self.sdk = Some((identity, sdk));
        }
        let (active, sdk) = self.sdk.as_mut().ok_or(UNAVAILABLE)?;
        let op = if prewarm {
            Operation::LocalPrewarm
        } else {
            Operation::LocalProvision
        };
        let result = sdk
            .request(op, params)
            .map_err(|_| UNAVAILABLE)
            .and_then(|id| response(sdk, id, REPLY_TIMEOUT, Some(&self.control)));
        match result {
            Ok(Ok(_)) if prewarm => Ok(Value::Null),
            Ok(Ok(reply)) => {
                let id = reply["sessionId"]
                    .as_str()
                    .filter(|v| !v.is_empty() && v.len() <= 4096 && !v.contains('\0'))
                    .ok_or(FAILED)?;
                let fallback = reply["officeKey"].as_bool().ok_or(FAILED)?;
                if fallback && active.key.is_none() {
                    return Err(FAILED);
                }
                Ok(json!({"sessionId":id,"officeKey":fallback}))
            }
            Ok(Err(e)) => Err(e),
            Err(e) => {
                if e != CLOSED {
                    self.sdk.take();
                }
                Err(e)
            }
        }
    }
    fn stop(&mut self) -> Reply {
        // Stop also cleans a previous app's verified persisted daemon if the
        // current app has not yet prewarmed or its sidecar has crashed.
        if let Some((_, sdk)) = self.sdk.as_mut()
            && let Ok(id) = sdk.request(Operation::LocalStop, json!({}))
            && let Ok(reply) = response(sdk, id, CLOSE_TIMEOUT, None)
        {
            return reply;
        }
        self.sdk.take();
        if !self.data_dir.join("droid-daemon.json").exists() {
            return Ok(Value::Null);
        }
        let mut sdk = self.open(&Identity::new(self.node.clone(), None), true)?;
        let id = sdk
            .request(Operation::LocalStop, json!({}))
            .map_err(|_| UNAVAILABLE)?;
        response(&mut sdk, id, CLOSE_TIMEOUT, None)?
    }
    fn run(mut self, rx: Receiver<Request>) {
        for request in rx {
            (request.callback)(self.execute(request.identity, request.prewarm, request.params));
        }
        let end = self
            .control
            .end
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(End { stop, callback }) = end {
            let result = if stop { self.stop() } else { Ok(Value::Null) };
            self.sdk.take();
            callback(result);
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    fn callback() -> (Callback, Receiver<Reply>) {
        let (tx, rx) = mpsc::channel();
        (
            Box::new(move |reply| {
                let _ = tx.send(reply);
            }),
            rx,
        )
    }
    #[test]
    fn no_key_in_arguments_or_frames_and_no_raw_daemon_metadata() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("backend.sh");
        std::fs::write(
            &path,
            r#"
 set -eu
 test "$DROID_OFFICE_FACTORY_SDK_KEY" = fixture123
 case "$*" in *fixture123*) exit 2;; esac
 IFS= read -r open
 case "$open" in *fixture123*|*apiKey*) exit 3;; esac
 echo '{"id":1,"result":null}'
 IFS= read -r request
 case "$request" in *fixture123*) exit 4;; esac
 echo '{"id":2,"result":{"sessionId":"draft","officeKey":true,"session":{"private":"drop"}}}'
 IFS= read -r request
 echo '{"id":3,"error":"sensitive diagnostic"}'
 IFS= read -r request
 case "$request" in *local.stop*) echo '{"id":4,"result":null}';; *) exit 5;; esac
 "#,
        )
        .unwrap();
        let mut sessions = LocalSessions::new(
            "/bin/sh".into(),
            path,
            root.path().into(),
            root.path().into(),
        )
        .unwrap();
        let launch = || {
            let (done, rx) = callback();
            sessions
                .submit(
                    "/fixture".into(),
                    Some("fixture123".into()),
                    false,
                    "{}",
                    done,
                )
                .unwrap();
            rx.recv_timeout(Duration::from_secs(5)).unwrap()
        };
        assert_eq!(
            launch().unwrap(),
            json!({"sessionId":"draft","officeKey":true})
        );
        assert_eq!(launch(), Err(FAILED));
        let (done, rx) = callback();
        sessions.close(true, done);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            Ok(Value::Null)
        );
    }
    #[test]
    fn malformed_frames_fail_without_replaying_provision() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("backend.sh");
        std::fs::write(
            &path,
            r#"
 IFS= read -r open
 echo '{"id":1,"result":null}'
 IFS= read -r request
 echo '{"id":2,"result":{"sessionId":"missing handoff flag"}}'
 IFS= read -r next
 exit 8
 "#,
        )
        .unwrap();
        let mut sessions = LocalSessions::new(
            "/bin/sh".into(),
            path,
            root.path().into(),
            root.path().into(),
        )
        .unwrap();
        let (done, rx) = callback();
        sessions
            .submit("/fixture".into(), None, false, "{}", done)
            .unwrap();
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            Err(FAILED)
        );
        let (done, rx) = callback();
        sessions.close(false, done);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            Ok(Value::Null)
        );
    }
}
