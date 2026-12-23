//! One abort handle per sentence or rewrite. Close a blocked provider socket
//! without disturbing the next generation, or terminate the synth process group.
use super::*;
use std::{
    process::{Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use ureq::{
    Agent,
    tls::{RootCerts, TlsConfig, TlsProvider},
};
const CANCELLED: &str = "Voice operation cancelled.";
const FAILED: &str = "The provider could not synthesize this sentence.";
#[derive(Default)]
pub struct Job {
    cancelled: AtomicBool,
    connection: Mutex<Option<Agent>>,
}
impl Job {
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(agent) = self.connection.lock().unwrap().take() {
            agent.shutdown();
        }
    }
    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }
    pub fn run(&self, operation: &str, p: Value) -> Reply {
        self.check()?;
        let result = match operation {
            "synth" => self.synth(&p),
            "rewrite" => {
                let plan = rewrite::call("request", &p)?;
                if plan.is_null() {
                    return Ok(Value::Null);
                }
                let (status, raw) = self.post(&plan, 12_000, 1024 * 1024)?;
                if !(200..300).contains(&status) {
                    return Err("Rewrite provider refused the request.".into());
                }
                let reply: Value =
                    serde_json::from_str(&raw).map_err(|_| "Invalid rewrite response.")?;
                rewrite::call("sentences", &reply["choices"][0]["message"]["content"])
            }
            _ => return Err("Unknown voice operation.".into()),
        };
        self.check()?;
        result
    }
    pub(crate) fn post(
        &self,
        plan: &Value,
        timeout_ms: u64,
        limit: u64,
    ) -> Result<(u16, String), String> {
        let agent = Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .proxy(None)
            .timeout_global(Some(Duration::from_millis(timeout_ms.clamp(1, 120_000))))
            .tls_config(
                TlsConfig::builder()
                    .provider(TlsProvider::NativeTls)
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .build()
            .new_agent();
        *self.connection.lock().unwrap() = Some(agent.clone());
        self.check()?;
        let send = || -> Result<(u16, String), ureq::Error> {
            let mut req = ureq::http::Request::builder()
                .method("POST")
                .uri(text(plan, "url"));
            if let Some(headers) = plan["headers"].as_object() {
                for (k, v) in headers {
                    req = req.header(k, v.as_str().unwrap_or_default());
                }
            }
            let mut response = agent.run(req.body(text(plan, "body"))?)?;
            let status = response.status().as_u16();
            let data = response
                .body_mut()
                .with_config()
                .limit(limit)
                .read_to_vec()?;
            Ok((status, String::from_utf8_lossy(&data).into_owned()))
        };
        let result = send();
        self.connection.lock().unwrap().take();
        self.check()?;
        // HTTP diagnostics can contain bearer tokens and private URLs.
        result.map_err(|e| {
            match e {
                ureq::Error::Timeout(_) => "timeout",
                _ => "request failed",
            }
            .to_string()
        })
    }
    fn synth(&self, p: &Value) -> Reply {
        let provider = &p["provider"];
        if provider["ready"] != true {
            return Err("Set up this voice provider before using it.".into());
        }
        let format = text(provider, "format");
        if !matches!(format, "mp3" | "wav") {
            return Err(FAILED.into());
        }
        let root = Path::new(text(provider, "dir"));
        let script = root.join("synth");
        let dir = tempfile::Builder::new()
            .prefix("office-voice-")
            .tempdir()
            .map_err(|_| FAILED)?;
        let out = dir.path().join(format!("sentence.{format}"));
        let helper = p["helper"]
            .as_str()
            .filter(|_| providers::bundled(p, Path::new(text(p, "assets"))));
        let mut cmd = if let Some(exe) = helper {
            let mut cmd = Command::new(exe);
            cmd.arg("synth");
            cmd
        } else if provider["runtime"] == "node" {
            let mut cmd = Command::new(text(p, "node"));
            cmd.arg(script);
            cmd
        } else {
            Command::new(script)
        };
        cmd.current_dir(root)
            .env_clear()
            .arg(text(p, "voice"))
            .arg(&out)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        for name in ["PATH", "HOME", "TMPDIR"] {
            if let Some(value) = std::env::var_os(name) {
                cmd.env(name, value);
            }
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        self.check()?;
        let mut child = cmd.spawn().map_err(|_| FAILED)?;
        let mut pipe = child.stdin.take().unwrap();
        let input = text(p, "text").to_owned();
        let writer = thread::Builder::new()
            .name("synth-text".into())
            .spawn(move || {
                let _ = pipe.write_all(input.as_bytes());
            });
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            if writer.is_err()
                || self.cancelled.load(Ordering::Acquire)
                || Instant::now() >= deadline
            {
                #[cfg(unix)]
                // SAFETY: the unreaped child is leader of a private process group.
                unsafe {
                    libc::kill(-(child.id() as i32), libc::SIGKILL);
                }
                let _ = child.kill();
                let _ = child.wait();
                return Err(CANCELLED.into());
            }
            match child.try_wait() {
                Ok(None) => thread::sleep(Duration::from_millis(15)),
                Ok(Some(status)) if status.success() => break,
                Ok(Some(_)) => return Err(FAILED.into()),
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(FAILED.into());
                }
            }
        }
        self.check()?;
        providers::audio(
            &json!({"file":out,"format":format,"wordTimestamps":provider["wordTimestamps"]}),
        )
    }
}
