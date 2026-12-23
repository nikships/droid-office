//! The same staged installer accepts an injected byte stream in tests or a
//! native HTTPS response. Only publish after checksum and signature verification.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::{
    io::Read,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use ureq::{
    Agent,
    tls::{RootCerts, TlsConfig, TlsProvider},
};
use url::Url;
const DOWNLOADS: &str = "https://downloads.factory.ai/factory-cli";
const TEAM: &str = "SW6TL4V6Q5";
const STOP: &str = "The Droid install was stopped.";
fn release(p: &Value) -> Result<String, String> {
    let version = text(&p["version"]);
    let os = text(&p["target"]["os"]);
    let arch = text(&p["target"]["arch"]);
    if cli::version(version) != Some(version)
        || !matches!(os, "darwin" | "linux")
        || !matches!(arch, "x64" | "arm64" | "x64-baseline")
    {
        return Err("Invalid Droid release".into());
    }
    Ok(format!("{DOWNLOADS}/releases/{version}/{os}/{arch}/droid"))
}
fn https(at: &str, location: Option<&str>, hop: u64) -> Result<String, String> {
    let mut url = Url::parse(at).map_err(|_| "Invalid download URL")?;
    if let Some(next) = location {
        if hop >= 5 {
            return Err("too many redirects".into());
        }
        url = url.join(next).map_err(|_| "Invalid download redirect")?;
    }
    if url.scheme() != "https" {
        return Err(format!("refused a download over {} ({url})", url.scheme()));
    }
    Ok(url.into())
}
#[derive(PartialEq)]
enum Phase {
    Checksum,
    Download,
    Receiving,
    Verify,
    Identify,
    Ready,
}
pub(super) struct Install {
    tmp: tempfile::NamedTempFile,
    dest: PathBuf,
    version: String,
    mac: bool,
    expected: String,
    hash: Sha256,
    got: u64,
    total: u64,
    phase: Phase,
}
fn err(e: impl std::fmt::Display) -> String {
    format!("Couldn't install Droid: {e}")
}
impl Install {
    fn new(p: &Value) -> Result<Self, String> {
        release(p)?;
        let dir = Path::new(p["home"].as_str().ok_or("Missing install home")?).join(".local/bin");
        fs::create_dir_all(&dir).map_err(err)?;
        let mut random = [0u8; 12];
        getrandom::fill(&mut random).map_err(err)?;
        let tmp = tempfile::Builder::new()
            .prefix(&format!(
                ".droid-{:024x}",
                u128::from_be_bytes({
                    let mut bytes = [0; 16];
                    bytes[4..].copy_from_slice(&random);
                    bytes
                })
            ))
            .suffix(".download")
            .rand_bytes(0)
            .tempfile_in(&dir)
            .map_err(err)?;
        Ok(Self {
            tmp,
            dest: dir.join("droid"),
            version: text(&p["version"]).into(),
            mac: p["target"]["os"] == "darwin",
            hash: Sha256::new(),
            got: 0,
            total: 0,
            expected: String::new(),
            phase: Phase::Checksum,
        })
    }
    fn checksum(&mut self, status: u16, body: &str) -> Result<(), String> {
        if self.phase != Phase::Checksum {
            return Err("Unexpected checksum".into());
        }
        if !(200..300).contains(&status) {
            return Err(format!(
                "Couldn't get Droid {}'s checksum (HTTP {status}).",
                self.version
            ));
        }
        static SHA: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"(?-u)\b[0-9a-fA-F]{64}\b").unwrap());
        self.expected = SHA
            .find(body)
            .ok_or_else(|| {
                format!(
                    "Droid {}'s checksum file has no SHA-256 in it.",
                    self.version
                )
            })?
            .as_str()
            .to_ascii_lowercase();
        self.phase = Phase::Download;
        Ok(())
    }
    fn begin(&mut self, status: u16, total: u64) -> Result<(), String> {
        if self.phase != Phase::Download || !(200..300).contains(&status) {
            return Err(format!(
                "Couldn't download Droid {} (HTTP {status}).",
                self.version
            ));
        }
        self.phase = Phase::Receiving;
        self.total = total;
        Ok(())
    }
    fn write(&mut self, chunk: &[u8]) -> Result<Option<f64>, String> {
        if self.phase != Phase::Receiving {
            return Err("Unexpected download data".into());
        }
        self.got += chunk.len() as u64;
        if self.got > 2 * 1024 * 1024 * 1024 {
            return Err("Droid download exceeds 2 GiB.".into());
        }
        self.tmp.write_all(chunk).map_err(err)?;
        self.hash.update(chunk);
        Ok((self.total > 0).then(|| (self.got as f64 / self.total as f64).min(1.)))
    }
    fn finish(&mut self) -> Result<Value, String> {
        if self.phase != Phase::Receiving {
            return Err("Missing download data".into());
        }
        if self.total != 0 && self.total != self.got {
            return Err(format!(
                "Droid's download stopped short ({} of {} bytes).",
                self.got, self.total
            ));
        }
        if self.got == 0 || format!("{:x}", self.hash.clone().finalize()) != self.expected {
            return Err(
                "Droid failed its SHA-256 check: the download is not the file Factory published."
                    .into(),
            );
        }
        self.phase = if self.mac {
            Phase::Verify
        } else {
            Phase::Ready
        };
        Ok(self.command())
    }
    fn command(&self) -> Value {
        match self.phase {
            Phase::Verify => json!(["--verify", "--strict", self.tmp.path()]),
            Phase::Identify => json!(["-dv", self.tmp.path()]),
            _ => Value::Null,
        }
    }
    fn signature(&mut self, r: &Value) -> Result<Value, String> {
        match self.phase {
            Phase::Verify => {
                if r["code"] != 0 {
                    let line = text(&r["stderr"])
                        .trim()
                        .lines()
                        .next_back()
                        .unwrap_or("not signed")
                        .trim();
                    return Err(format!(
                        "Droid failed its code signature check (codesign --verify): {line}."
                    ));
                }
                self.phase = Phase::Identify;
            }
            Phase::Identify => {
                let team = text(&r["stdout"])
                    .lines()
                    .chain(text(&r["stderr"]).lines())
                    .find_map(|line| line.strip_prefix("TeamIdentifier="))
                    .unwrap_or("none");
                if r["code"] != 0 || team != TEAM {
                    return Err(format!(
                        "Droid failed its signature check: it's signed by team {team}, not Factory ({TEAM})."
                    ));
                }
                self.phase = Phase::Ready;
            }
            _ => return Err("Unexpected signature result".into()),
        }
        Ok(self.command())
    }
    fn commit(self) -> Result<Value, String> {
        if self.phase != Phase::Ready {
            return Err("Droid verification incomplete.".into());
        }
        #[cfg(unix)]
        self.tmp
            .as_file()
            .set_permissions(fs::Permissions::from_mode(0o755))
            .map_err(err)?;
        self.tmp.persist(&self.dest).map_err(err)?;
        Ok(json!(self.dest))
    }
}
impl Setup {
    pub(super) fn install(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match action {
            "install.team" => return Ok(json!(TEAM)),
            "install.latest" => return Ok(json!(format!("{DOWNLOADS}/LATEST"))),
            "install.url" => return release(&p).map(Value::String),
            "install.https" => {
                return https(
                    text(&p["at"]),
                    p["location"].as_str(),
                    p["hop"].as_u64().unwrap_or_default(),
                )
                .map(Value::String);
            }
            "install.start" => {
                self.download = Some(Install::new(&p)?);
                return Ok(json!(release(&p)?));
            }
            "install.cancel" => {
                self.download.take();
                return Ok(Value::Null);
            }
            "install.commit" => return self.download.take().ok_or("Missing download")?.commit(),
            _ => {}
        }
        let tx = self.download.as_mut().ok_or("Missing download")?;
        let status = p["status"].as_u64().unwrap_or_default() as u16;
        match action {
            "install.checksum" => tx.checksum(status, text(&p["body"]))?,
            "install.begin" => tx.begin(status, p["total"].as_u64().unwrap_or_default())?,
            "install.write" => {
                return Ok(json!(tx.write(&STANDARD.decode(text(&p)).map_err(err)?)?));
            }
            "install.finish" => return tx.finish(),
            "install.signature" => return tx.signature(&p),
            _ => return Err("Unknown installer action".into()),
        }
        Ok(Value::Null)
    }
}
#[derive(Default)]
pub struct Download {
    cancelled: AtomicBool,
    agent: Mutex<Option<Agent>>,
}
impl Download {
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(agent) = self.agent.lock().unwrap().take() {
            agent.shutdown();
        }
    }
    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(STOP.into())
        } else {
            Ok(())
        }
    }
    fn get(&self, agent: &Agent, url: &str) -> Result<ureq::http::Response<ureq::Body>, String> {
        let mut at = https(url, None, 0)?;
        for hop in 0..=5 {
            self.check()?;
            let response = agent.get(&at).call().map_err(
                |_| "Couldn't download from Factory. Check the connection and try again.",
            )?;
            if !response.status().is_redirection() {
                return Ok(response);
            }
            let Some(location) = response
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
            else {
                return Ok(response);
            };
            at = https(&at, Some(location), hop)?;
        }
        Err("too many redirects".into())
    }
    pub fn run(&self, p: &Value, mut progress: impl FnMut(f64)) -> Result<Value, String> {
        let latest = p["latest"] == true;
        let agent = Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .timeout_global(Some(Duration::from_secs(if latest { 15 } else { 900 })))
            .tls_config(
                TlsConfig::builder()
                    .provider(TlsProvider::NativeTls)
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .build()
            .new_agent();
        *self.agent.lock().unwrap() = Some(agent.clone());
        self.check()?;
        if latest {
            let mut response = self.get(&agent, &format!("{DOWNLOADS}/LATEST"))?;
            if !response.status().is_success() {
                return Ok(Value::Null);
            }
            let body = response
                .body_mut()
                .with_config()
                .limit(65536)
                .read_to_string()
                .map_err(err)?;
            return Ok(json!(cli::version(&body)));
        }
        let url = release(p)?;
        let mut tx = Install::new(p)?;
        let mut sha = self.get(&agent, &format!("{url}.sha256"))?;
        let status = sha.status().as_u16();
        tx.checksum(
            status,
            &sha.body_mut()
                .with_config()
                .limit(65536)
                .read_to_string()
                .map_err(err)?,
        )?;
        let mut response = self.get(&agent, &url)?;
        let total = response
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok()?.parse().ok())
            .unwrap_or_default();
        tx.begin(response.status().as_u16(), total)?;
        let mut reader = response.body_mut().as_reader();
        let mut buf = [0; 65536];
        let mut shown = 0.;
        loop {
            self.check()?;
            let n = reader.read(&mut buf).map_err(err)?;
            if n == 0 {
                break;
            }
            if let Some(f) = tx.write(&buf[..n])?
                && f - shown >= 0.02
            {
                shown = f;
                progress(f)
            }
        }
        let mut args = tx.finish()?;
        progress(1.);
        while !args.is_null() {
            self.check()?;
            args = tx.signature(&cli::run(
                &json!({"cmd":"/usr/bin/codesign","args":args,"timeout":60000}),
            ))?;
        }
        self.check()?;
        tx.commit()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pre_cancel_cannot_start_download() {
        let job = Download::default();
        job.cancel();
        assert_eq!(job.run(&json!({}), |_| panic!()).unwrap_err(), STOP);
    }
    #[test]
    fn never_publish_unverified_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let p =
            json!({"version":"1.2.3","home":dir.path(),"target":{"os":"darwin","arch":"arm64"}});
        let mut tx = Install::new(&p).unwrap();
        tx.checksum(200, &format!("{:x}", Sha256::digest(b"test")))
            .unwrap();
        tx.begin(200, 4).unwrap();
        tx.write(b"test").unwrap();
        tx.finish().unwrap();
        assert!(tx.commit().is_err());
        assert_eq!(
            fs::read_dir(dir.path().join(".local/bin")).unwrap().count(),
            0
        );
    }
}
