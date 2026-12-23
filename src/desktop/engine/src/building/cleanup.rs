//! The removal ledger survives process crashes. A record authorizes deletion
//! only for the exact office, directory, hook version and original PTY socket.
use super::*;
use sha2::{Digest, Sha256};
use std::io::{self, ErrorKind};
use std::time::SystemTime;

const CHANGED: &str = "The floor folder has changed. Restart the office first.";
const FOREIGN: &str = "That folder holds another office";

#[derive(Serialize, Deserialize, Clone)]
struct Removal {
    id: String,
    socket: PathBuf,
}
#[derive(Default, Serialize, Deserialize)]
struct Ledger {
    #[serde(rename = "localRecorded", skip_serializing_if = "Option::is_none")]
    local_recorded: Option<bool>,
    pending: Vec<(PathBuf, Removal)>,
}

fn directory(p: &Path) -> bool {
    p.symlink_metadata().is_ok_and(|m| m.is_dir())
}
fn office_root(data: &Path) -> bool {
    ["floors.json", "config.json"]
        .iter()
        .any(|name| data.join(name).try_exists().unwrap_or(true))
}
fn nanos(t: SystemTime) -> i128 {
    t.duration_since(SystemTime::UNIX_EPOCH)
        .map(|t| t.as_nanos() as i128)
        .unwrap_or_else(|e| -(e.duration().as_nanos() as i128))
}

pub(super) fn identity(dir: &Path) -> io::Result<String> {
    let data = dir.join(".droid-office");
    let stat = data.symlink_metadata()?;
    #[cfg(unix)]
    let (dev, ino, birth) = {
        use std::os::unix::fs::MetadataExt;
        let birth = stat
            .created()
            .map(nanos)
            .unwrap_or_else(|_| stat.ctime() as i128 * 1_000_000_000 + stat.ctime_nsec() as i128);
        (stat.dev(), stat.ino(), birth)
    };
    #[cfg(not(unix))]
    let (dev, ino, birth) = (0, 0, nanos(stat.created()?));
    let hook = match data.join("hook.cjs").symlink_metadata() {
        Ok(h) => nanos(h.modified()?).to_string(),
        Err(e) if e.kind() == ErrorKind::NotFound => "undefined".into(),
        Err(e) => return Err(e),
    };
    Ok(format!(
        "{}\0{dev}:{ino}:{birth}:{hook}",
        data.canonicalize()?.display()
    ))
}

fn remove(path: &Path, recursive: bool) -> io::Result<()> {
    let result = if recursive && directory(path) {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    match result {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

fn purge(data: &Path, keep: &HashSet<PathBuf>) -> io::Result<()> {
    for file in ["workers.json", "cloud-workers.json", "team.json"] {
        remove(&data.join(file), false)?;
    }
    for file in fs::read_dir(data)? {
        let file = file?;
        if pattern!(r"^(?:system-[a-f0-9]{12}\.md|droid-[a-f0-9]{12}\.json)$")
            .is_match(&file.file_name().to_string_lossy())
        {
            remove(&file.path(), false)?;
        }
    }
    for name in [
        "whiteboard",
        "cards",
        "scrollback",
        "drops",
        "hook-spool",
        "setup",
    ] {
        remove(&data.join(name), true)?;
    }
    let trees = data.join("worktrees");
    if !directory(&trees) {
        return Ok(());
    }
    for tree in fs::read_dir(trees)? {
        let tree = tree?;
        if !tree.file_type()?.is_dir() {
            continue;
        }
        let nested = tree.path().join(".droid-office");
        if directory(&nested)
            && !keep.contains(&nested)
            && !office_root(&nested)
            && !nested.join("hook.cjs").try_exists()?
        {
            remove(&nested.join("cards"), true)?;
        }
    }
    Ok(())
}

impl Building {
    fn ledger(&self) -> io::Result<Ledger> {
        match fs::read(self.office.join("removed-floors.json")) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Ledger::default()),
            Err(e) => Err(e),
        }
    }

    fn removal_id(&self, dir: &Path, socket: &Path) -> io::Result<String> {
        let input = format!(
            "{}\0{}\0{}",
            self.office.canonicalize()?.display(),
            identity(dir)?,
            socket.display()
        );
        Ok(format!("{:x}", Sha256::digest(input)))
    }

    pub(super) fn record(&self, dir: &Path, local: bool, opened: Option<&str>) -> io::Result<()> {
        let data = dir.join(".droid-office");
        if let Some(token) = opened.filter(|s| !s.is_empty())
            && (!directory(&data) || identity(dir)? != token)
        {
            return Err(io::Error::other(CHANGED));
        }
        if !data.try_exists()? {
            return Ok(());
        }
        if !directory(&data) {
            return Err(io::Error::other(
                "Refusing to follow a linked .droid-office folder",
            ));
        }
        if office_root(&data) && !(local && data.canonicalize()? == self.office.canonicalize()?) {
            return Err(io::Error::other(FOREIGN));
        }
        let mut ledger = self.ledger()?;
        // Match ptySocketPath on the original alias, before canonicalizing.
        let socket = data.join("pty.sock");
        let socket = if socket.to_string_lossy().len() < 100 {
            socket
        } else {
            let hash = format!("{:x}", Sha256::digest(data.to_string_lossy().as_bytes()));
            self.tmp.join(format!("droid-office-{}.sock", &hash[..16]))
        };
        let key = dir.canonicalize()?;
        let removal = Removal {
            id: self.removal_id(dir, &socket)?,
            socket,
        };
        if let Some((_, slot)) = ledger.pending.iter_mut().find(|(p, _)| p == &key) {
            *slot = removal;
        } else {
            ledger.pending.push((key, removal));
        }
        if local {
            ledger.local_recorded = Some(true);
        }
        write_registry(&self.office.join("removed-floors.json"), &ledger)
    }

    pub(super) fn probe(&self, dir: &Path) -> io::Result<Value> {
        if !dir.is_absolute() || !dir.try_exists()? {
            return Ok(Value::Null);
        }
        let key = dir.canonicalize()?;
        if let Some((_, entry)) = self.ledger()?.pending.into_iter().find(|(p, _)| p == &key)
            && directory(&dir.join(".droid-office"))
            && entry.id == self.removal_id(dir, &entry.socket)?
        {
            return Ok(json!(entry));
        }
        Ok(Value::Null)
    }

    pub(super) fn finish(
        &self,
        dir: &Path,
        active: &[Floor],
        home: &Path,
        stopped: &Value,
    ) -> io::Result<()> {
        let mut ledger = self.ledger()?;
        if ledger.pending.is_empty() || !dir.try_exists()? {
            return Ok(());
        }
        let key = dir.canonicalize()?;
        let Some((_, entry)) = ledger.pending.iter().find(|(p, _)| p == &key) else {
            return Ok(());
        };
        let data = key.join(".droid-office");
        let mut keep = HashSet::new();
        for dir in std::iter::once(home).chain(active.iter().map(|f| f.dir.as_path())) {
            let path = dir.join(".droid-office");
            if path.try_exists()? {
                keep.insert(path.canonicalize()?);
            }
        }
        if !keep.contains(&data)
            && directory(&data)
            && entry.id == self.removal_id(&key, &entry.socket)?
        {
            if office_root(&data) && data != self.office.canonicalize()? {
                return Err(io::Error::other(FOREIGN));
            }
            if stopped != true
                && stopped.as_str() != Some(&entry.id)
                && entry.socket.try_exists()?
            {
                return Err(io::Error::other("The terminal host is still running"));
            }
            purge(&data, &keep)?;
        }
        ledger.pending.retain(|(p, _)| p != &key);
        write_registry(&self.office.join("removed-floors.json"), &ledger)
    }

    pub(super) fn pending(&self, local_off: Option<&Path>) -> io::Result<Value> {
        if let Some(dir) = local_off
            && !self.ledger()?.local_recorded.unwrap_or(false)
        {
            let data = dir.join(".droid-office");
            if directory(&data) && data.canonicalize()? == self.office.canonicalize()? {
                self.record(dir, true, None)?;
            }
        }
        Ok(json!(
            self.ledger()?
                .pending
                .into_iter()
                .map(|(path, _)| path)
                .collect::<Vec<_>>()
        ))
    }
}

// Only these two failures prove no terminal is listening. A timeout, full
// backlog or permission failure must leave the record and its data intact.
pub(super) fn inactive(path: &Path) -> Result<Value, String> {
    use socket2::{Domain, SockAddr, Socket, Type};
    let active = "The terminal host is still running";
    let addr = SockAddr::unix(path).map_err(|_| active)?;
    let socket = Socket::new(Domain::UNIX, Type::STREAM, None).map_err(|_| active)?;
    match socket.connect_timeout(&addr, std::time::Duration::from_secs(1)) {
        Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::ConnectionRefused) => {
            Ok(Value::Null)
        }
        _ => Err(active.to_string()),
    }
}
