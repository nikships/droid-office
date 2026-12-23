use super::{resolve, text};
use serde_json::{Value, json};
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

pub(super) fn suggest(home: &str, fallback: &str) -> PathBuf {
    let names: Vec<_> = fs::read_dir(home)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name())
        .collect();
    for name in [
        "Workspace",
        "workspace",
        "Developer",
        "code",
        "Code",
        "projects",
        "Projects",
        "repos",
        "src",
        "dev",
        "git",
        "GitHub",
        "github",
    ] {
        let dir = Path::new(home).join(name);
        if names.iter().any(|n| n == name) && dir.is_dir() {
            return dir;
        }
    }
    fallback.into()
}

fn common(dir: &Path) -> Option<PathBuf> {
    let mut git = dir.join(".git");
    if git.is_file() {
        let pointer = fs::read_to_string(&git).ok()?;
        let target = pointer.trim().strip_prefix("gitdir:")?.trim_start();
        if target.is_empty() {
            return None;
        }
        git = dir.join(target);
    }
    if !git.is_dir() {
        return None;
    }
    let file = git.join("commondir");
    if file.exists() {
        let common = fs::read_to_string(file).ok()?;
        if !common.trim().is_empty() {
            return Some(git.join(common.trim()));
        }
    }
    Some(git)
}

pub(super) fn exclude(dir: &Path) -> io::Result<()> {
    let git = if let Some(git) = common(dir) {
        git
    } else {
        let out = crate::command::capture(
            Command::new("git")
                .current_dir(dir)
                .args(["rev-parse", "--git-common-dir"]),
            Duration::from_secs(3),
            65536,
        )?;
        let path = String::from_utf8_lossy(&out.stdout);
        if !out.status.success() || path.trim().is_empty() {
            return Ok(());
        }
        dir.join(path.trim())
    };
    let info = git.join("info");
    let file = info.join("exclude");
    fs::create_dir_all(info)?;
    let mut opts = OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut out = opts.create(true).append(true).read(true).open(&file)?;
    if !out.metadata()?.is_file() {
        return Ok(());
    }
    out.lock()?;
    use io::Read;
    let mut bytes = Vec::new();
    out.read_to_end(&mut bytes)?;
    if bytes
        .split(|&c| c == b'\n')
        .any(|s| matches!(s.trim_ascii(), b".droid-office/" | b".droid-office"))
    {
        return Ok(());
    }
    if !bytes.is_empty() && !bytes.ends_with(b"\n") {
        out.write_all(b"\n")?;
    }
    out.write_all(b".droid-office/\n")
}

fn private_file(dir: &Path, name: &str, contents: &str) -> io::Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(contents.as_bytes())?;
    temp.persist(dir.join(name))?;
    Ok(())
}

pub(super) fn prepare(dir: &Path, project: bool) -> io::Result<PathBuf> {
    let data = dir.join(".droid-office");
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(&data)?;
    if project {
        let _ = exclude(dir);
    }
    private_file(&data, "config.json", "{}\n")?;
    Ok(data)
}

// Coordinate concurrent launches without replacing a previously paired identity.
pub(super) fn certificate(p: &Value) -> io::Result<Value> {
    let dir = Path::new(text(p));
    let mut opts = OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let lock = opts
        .create(true)
        .write(true)
        .truncate(false)
        .open(dir.join(".tls.lock"))?;
    lock.lock()?;
    let cert = dir.join("tls-cert.pem");
    let key = dir.join("tls-key.pem");
    if cert.try_exists()? && key.try_exists()? {
        return Ok(json!({"cert":fs::read_to_string(cert)?,"key":fs::read_to_string(key)?}));
    }
    let mut params = rcgen::CertificateParams::new(vec!["localhost".into(), "127.0.0.1".into()])
        .map_err(io::Error::other)?;
    params.distinguished_name = rcgen::DistinguishedName::new();
    params
        .distinguished_name
        .push(rcgen::DnType::CommonName, "droid-office");
    params.not_before = time::OffsetDateTime::now_utc();
    params.not_after = params.not_before + time::Duration::days(825);
    let pair = rcgen::KeyPair::generate().map_err(io::Error::other)?;
    let pem = params.self_signed(&pair).map_err(io::Error::other)?.pem();
    let secret = pair.serialize_pem();
    // Replace a lone surviving file first. A failure then leaves an incomplete
    // pair that will be retried, never a mix of old and new credentials.
    if key.try_exists()? {
        private_file(dir, "tls-key.pem", &secret)?;
        private_file(dir, "tls-cert.pem", &pem)?;
    } else {
        private_file(dir, "tls-cert.pem", &pem)?;
        private_file(dir, "tls-key.pem", &secret)?;
    }
    Ok(json!({"cert":pem,"key":secret}))
}

pub(super) fn tls(cwd: &Path, cert: &str, key: &str) -> io::Result<Value> {
    Ok(
        json!({"cert":fs::read_to_string(resolve(cwd,cert))?,"key":fs::read_to_string(resolve(cwd,key))?}),
    )
}
