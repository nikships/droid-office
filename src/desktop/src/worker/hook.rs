use serde_json::{Value, json};
use std::{
    env,
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use url::Url;

const SPOOL_LIMIT: usize = 512 * 1024;

struct Office {
    endpoint: Url,
    worker: String,
    token: String,
}

impl Office {
    fn from_env() -> Option<Self> {
        let base = env::var("DROID_OFFICE_HOOK_URL").ok()?;
        let worker = env::var("DROID_OFFICE_WORKER_ID").ok()?;
        let token = env::var("DROID_OFFICE_HOOK_TOKEN").ok()?;
        let endpoint = Url::parse(&base).ok()?.join("/hooks/droid").ok()?;
        if endpoint.scheme() != "http"
            || !matches!(
                endpoint.host_str(),
                Some("127.0.0.1" | "localhost" | "[::1]")
            )
            || token.is_empty()
            || worker.is_empty()
            || !worker
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
        {
            return None;
        }
        Some(Self {
            endpoint,
            worker,
            token,
        })
    }

    // None requests replay. After the office takes a hook, a delayed or lost
    // reply must not cause a second delivery. Explicit refusal is replayable.
    fn send(&self, event: &str, version: Option<&str>, body: &[u8]) -> Option<Vec<u8>> {
        let mut url = self.endpoint.clone();
        url.query_pairs_mut()
            .append_pair("worker", &self.worker)
            .append_pair("event", event);
        if let Some(v) = version {
            url.query_pairs_mut().append_pair("v", v);
        }
        let config = ureq::Agent::config_builder()
            .proxy(None)
            .max_redirects(0)
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_millis(500)))
            .timeout_global(Some(Duration::from_secs(if version.is_some() {
                2
            } else {
                3
            })))
            .build();
        let result = ureq::Agent::new_with_config(config)
            .post(url.as_str())
            .header("Authorization", format!("Bearer {}", self.token))
            .header("Content-Type", "application/json")
            .send(body);
        match result {
            Ok(mut response) if response.status() == 200 => Some(
                response
                    .body_mut()
                    .with_config()
                    .limit(4 * 1024 * 1024)
                    .read_to_vec()
                    .unwrap_or_default(),
            ),
            Ok(_)
            | Err(
                ureq::Error::Timeout(ureq::Timeout::Connect | ureq::Timeout::Resolve)
                | ureq::Error::HostNotFound
                | ureq::Error::ConnectionFailed,
            ) => None,
            Err(ureq::Error::Io(err))
                if matches!(
                    err.kind(),
                    io::ErrorKind::ConnectionRefused
                        | io::ErrorKind::NetworkUnreachable
                        | io::ErrorKind::HostUnreachable
                ) =>
            {
                None
            }
            Err(_) => Some(Vec::new()),
        }
    }

    fn spool(&self, dir: &Path, event: &str, body: &[u8]) -> io::Result<()> {
        if body.len() > SPOOL_LIMIT {
            return Ok(());
        }
        let payload: Value = serde_json::from_slice(body)?;
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let mut line = serde_json::to_vec(
            &json!({"event":event, "at":at, "token":self.token, "payload":payload}),
        )?;
        line.push(b'\n');
        if line.len() > SPOOL_LIMIT {
            return Ok(());
        }
        // Serialize simultaneous hook writers without adding a lock file that
        // the server's spool pruner would delete.
        let lock = File::open(dir)?;
        lock.lock()?;
        let path = dir.join(format!("{}.jsonl", self.worker));
        let mut file = OpenOptions::new()
            .read(true)
            .append(true)
            .create(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&path)?;
        let metadata = file.metadata()?;
        if !metadata.is_file() {
            return Ok(());
        }
        if metadata.len() + line.len() as u64 <= SPOOL_LIMIT as u64 {
            return file.write_all(&line);
        }
        let mut existing = Vec::new();
        if metadata.len() <= SPOOL_LIMIT as u64 {
            file.take(SPOOL_LIMIT as u64).read_to_end(&mut existing)?;
        }
        let mut start = existing.len();
        for row in existing.split_inclusive(|&byte| byte == b'\n').rev() {
            if existing.len() - start + row.len() + line.len() > SPOOL_LIMIT {
                break;
            }
            start -= row.len();
        }
        let mut temp = tempfile::NamedTempFile::new_in(dir)?;
        temp.write_all(&existing[start..])?;
        temp.write_all(&line)?;
        temp.persist(path)?;
        Ok(())
    }
}

pub fn deliver(dir: &Path, event: &str, version: &str) {
    let Some(office) = Office::from_env() else {
        return;
    };
    let mut body = Vec::new();
    if io::stdin().read_to_end(&mut body).is_err() {
        return;
    }
    if let Some(reply) = office.send(event, Some(version), &body) {
        let _ = io::stdout().write_all(&reply);
    } else {
        let _ = office.spool(dir, event, &body);
    }
}

pub fn report(mut body: Value) {
    if let Some(office) = Office::from_env() {
        body["hook_event_name"] = json!("WorktreeSetup");
        let _ = office.send("WorktreeSetup", None, body.to_string().as_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{PermissionsExt, symlink},
    };

    fn office() -> Office {
        Office {
            endpoint: Url::parse("http://127.0.0.1:1/hooks/droid").unwrap(),
            worker: "w1".into(),
            token: "token".into(),
        }
    }

    #[test]
    fn spool_keeps_only_complete_rows_in_order_and_protects_the_token() {
        let dir = tempfile::tempdir().unwrap();
        let outfile = dir.path().join("w1.jsonl");
        let office = office();
        for id in 0..4 {
            let body = json!({"id":id,"data":"x".repeat(200*1024)}).to_string();
            office.spool(dir.path(), "Stop", body.as_bytes()).unwrap();
        }
        let rows = fs::read_to_string(&outfile).unwrap();
        assert!(rows.len() <= SPOOL_LIMIT);
        assert_eq!(
            outfile.metadata().unwrap().permissions().mode() & 0o777,
            0o600
        );
        let ids: Vec<_> = rows
            .lines()
            .map(|s| {
                let row: Value = serde_json::from_str(s).unwrap();
                assert_eq!(row["token"], "token");
                assert_eq!(row["event"], "Stop");
                row["payload"]["id"].as_u64().unwrap()
            })
            .collect();
        assert_eq!(ids, [2, 3]);
    }

    #[test]
    fn spool_ignores_oversize_hooks_and_rejects_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("target");
        let spool = dir.path().join("w1.jsonl");
        office()
            .spool(dir.path(), "Stop", &vec![b'a'; SPOOL_LIMIT + 1])
            .unwrap();
        assert!(!spool.exists());
        fs::write(&target, "original").unwrap();
        symlink(&target, &spool).unwrap();
        assert!(office().spool(dir.path(), "Stop", b"{}").is_err());
        assert_eq!(fs::read_to_string(target).unwrap(), "original");
    }
}
