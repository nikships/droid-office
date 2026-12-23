//! Claim a complete spool before dispatching hooks. An active helper owns the
//! same lock while appending or rotating. Skip this tick if it is still busy.
use super::{Reply, Value, json, rows, text};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{self, Read},
    path::Path,
};
use subtle::ConstantTimeEq;

const MAX: u64 = 512 * 1024;
fn open_dir(dir: &Path) -> io::Result<Option<File>> {
    if !fs::symlink_metadata(dir)?.is_dir() {
        return Err(io::Error::other("Invalid spool directory"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY)
            .open(dir)?;
        file.try_lock().map_err(io::Error::from)?;
        Ok(Some(file))
    }
    #[cfg(not(unix))]
    Ok(None)
}

fn matching(actual: &Value, expected: &Value) -> bool {
    let Some(key) = expected.as_str().filter(|v| !v.is_empty()) else {
        return false;
    };
    bool::from(key.as_bytes().ct_eq(text(actual).as_bytes()))
}

fn replay(dir: &Path, p: &Value) -> io::Result<Vec<Value>> {
    let id = text(&p["id"]);
    if id.is_empty()
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        return Ok(Vec::new());
    }
    let source = dir.join(format!("{id}.jsonl"));
    if !fs::symlink_metadata(&source)?.is_file() {
        return Ok(Vec::new());
    }
    let path = dir.join(format!("{id}.jsonl.replay"));
    fs::rename(source, &path)?;
    let claim = || -> io::Result<Vec<u8>> {
        let mut opts = OpenOptions::new();
        opts.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        let file = opts.open(&path)?;
        if !file.metadata()?.is_file() {
            return Ok(Vec::new());
        }
        let mut data = Vec::new();
        file.take(MAX + 1).read_to_end(&mut data)?;
        if data.len() as u64 > MAX {
            data.clear();
        }
        Ok(data)
    };
    let data = claim();
    let _ = fs::remove_file(path);
    let since = p["since"].as_f64().unwrap_or_default();
    Ok(data?
        .split(|byte| *byte == b'\n')
        .filter_map(|line| {
            let mut row: Value = serde_json::from_slice(line).ok()?;
            if !row["event"].is_string()
                || row["at"].as_f64()? < since
                || !matching(&row["token"], &p["token"])
            {
                return None;
            }
            let mut out = json!({"event":row["event"],"at":row["at"]});
            if let Some(payload) = row.get_mut("payload") {
                out["payload"] = payload.take();
            }
            Some(out)
        })
        .collect())
}

pub(super) fn call(action: &str, p: &Value) -> Reply {
    if action == "equal" {
        return Ok(matching(&p["a"], &p["b"]).into());
    }
    let dir = Path::new(text(&p["dir"]));
    let Ok(_lock) = open_dir(dir) else {
        return Ok(json!([]));
    };
    match action {
        "read" => Ok(Value::Array(replay(dir, p).unwrap_or_default())),
        "prune" => {
            let active: HashSet<_> = rows(&p["ids"]).iter().filter_map(Value::as_str).collect();
            if let Ok(entries) = fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let name = entry.file_name();
                    if !name
                        .to_str()
                        .and_then(|s| s.strip_suffix(".jsonl"))
                        .is_some_and(|id| active.contains(id))
                    {
                        let _ = fs::remove_file(entry.path());
                    }
                }
            }
            Ok(Value::Null)
        }
        _ => Err("Unknown worker spool operation".into()),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn replay_skips_a_busy_writer_and_never_follows_a_link() {
        let dir = tempfile::tempdir().unwrap();
        let candidate = dir.path().join("worker.jsonl");
        let other = dir.path().join("other");
        let line = br#"{"event":"Stop","token":"test","at":1,"payload":{}}"#;
        let p = json!({"id":"worker","dir":dir.path(),"token":"test","since":1});
        fs::write(&other, line).unwrap();
        std::os::unix::fs::symlink(&other, &candidate).unwrap();
        assert_eq!(call("read", &p).unwrap(), json!([]));
        assert_eq!(fs::read(&other).unwrap(), line);
        fs::remove_file(&candidate).unwrap();
        fs::write(&candidate, line).unwrap();
        let lock = open_dir(dir.path()).unwrap();
        assert_eq!(call("read", &p).unwrap(), json!([]));
        drop(lock);
        assert_eq!(
            call("read", &p).unwrap(),
            json!([{"event":"Stop","at":1,"payload":{}}])
        );
        assert!(!candidate.exists());
    }
}
