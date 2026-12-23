use super::*;

const MARKER: &str = ".office-installed";
const OUTPUT: &str = ".office-build";
const LOCK: &str = "package-lock.json";
const TEMPLATE_LOCK: &str = "template-lock.json";

fn digest(file: &Path) -> Option<String> {
    if !file.is_file() {
        return None;
    }
    let mut body = fs::File::open(file).ok()?;
    let mut digest = Sha256::new();
    io::copy(&mut body, &mut digest).ok()?;
    Some(format!("{:x}", digest.finalize()))
}

#[cfg(unix)]
fn stamp(meta: &fs::Metadata) -> String {
    use std::os::unix::fs::MetadataExt;
    let nanos = |s: i64, ns: i64| s as i128 * 1_000_000_000 + ns as i128;
    format!(
        "{}:{}:{}:{}:{}",
        meta.len(),
        nanos(meta.mtime(), meta.mtime_nsec()),
        nanos(meta.ctime(), meta.ctime_nsec()),
        meta.ino(),
        if meta.is_dir() { "d" } else { "f" }
    )
}
#[cfg(not(unix))]
fn stamp(meta: &fs::Metadata) -> String {
    format!(
        "{}:{:?}:{:?}:{}",
        meta.len(),
        meta.modified(),
        meta.created(),
        meta.is_dir()
    )
}

fn signature(dir: &Path, build: bool) -> String {
    let mut digest = Sha256::new();
    let mut seen = HashSet::new();
    let mut stack = vec![(dir.to_owned(), true, true)];
    while let Some((current, top, walk)) = stack.pop() {
        if walk {
            let Ok(entries) = names(&current) else {
                digest.update(format!("{}:-|", current.display()));
                continue;
            };
            for name in entries.into_iter().rev() {
                let env = top && (name == ".env" || name.starts_with(".env."));
                if (name.starts_with('.') && !env)
                    || name == "node_modules"
                    || top && name == "dist"
                {
                    continue;
                }
                stack.push((current.join(name), false, false));
            }
            if top && let Ok(real) = current.canonicalize() {
                seen.insert(real);
            }
            continue;
        }
        let Ok(meta) = current.metadata() else {
            digest.update(format!("{}:-|", current.display()));
            continue;
        };
        digest.update(format!("{}:{}", current.display(), stamp(&meta)));
        if build
            && meta.is_file()
            && meta.len() <= 1024 * 1024
            && let Some(hash) = self::digest(&current)
        {
            digest.update(hash);
        }
        digest.update(b"|");
        if meta.is_dir()
            && let Ok(real) = current.canonicalize()
            && seen.insert(real)
        {
            stack.push((current, false, true));
        }
    }
    format!("{:x}", digest.finalize())
}

fn allows(list: &Value, value: &str) -> bool {
    let Some(list) = list.as_array() else {
        return true;
    };
    let mut include = false;
    let mut matched = false;
    for item in list.iter().filter_map(Value::as_str) {
        if let Some(excluded) = item.strip_prefix('!') {
            if excluded == value {
                return false;
            }
        } else {
            include = true;
            matched |= item == value;
        }
    }
    !include || matched
}

fn packages(path: &Path) -> Option<serde_json::Map<String, Value>> {
    let mut v: Value =
        serde_json::from_reader(io::BufReader::new(fs::File::open(path).ok()?)).ok()?;
    match v.get_mut("packages")?.take() {
        Value::Object(m) => Some(m),
        _ => None,
    }
}
fn matches_tree(dir: &Path, p: &Value) -> bool {
    let (Some(wanted), Some(mut installed)) = (
        packages(&dir.join(LOCK)),
        packages(&dir.join("node_modules/.package-lock.json")),
    ) else {
        return false;
    };
    let platform = p["platform"].as_str().unwrap_or_default();
    let cpu = p["arch"].as_str().unwrap_or_default();
    let libc = if cfg!(target_env = "musl") {
        "musl"
    } else {
        "glibc"
    };
    for (key, dep) in wanted {
        if key.is_empty() {
            continue;
        }
        if (dep["optional"] == true || dep["devOptional"] == true)
            && (!allows(&dep["os"], platform)
                || !allows(&dep["cpu"], cpu)
                || (!dep["libc"].is_null() && (platform != "linux" || !allows(&dep["libc"], libc))))
        {
            continue;
        }
        let Some(have) = installed.remove(&key) else {
            return false;
        };
        if dep["version"] != have["version"]
            || (!dep["integrity"].is_null()
                && !have["integrity"].is_null()
                && dep["integrity"] != have["integrity"])
        {
            return false;
        }
        if dep["link"] != true && key.contains("node_modules/") {
            if Path::new(&key)
                .components()
                .any(|c| !matches!(c, std::path::Component::Normal(_)))
            {
                return false;
            }
            let Some(version) = fs::read(dir.join(&key).join("package.json"))
                .ok()
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            else {
                return false;
            };
            if version["version"] != dep["version"] {
                return false;
            }
        }
    }
    installed.is_empty()
}
fn mark(dir: &Path, lock: &str) -> io::Result<()> {
    // Rename a new file over the marker. A project must not redirect a
    // marker update through a symlink to unrelated user data.
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(lock.as_bytes())?;
    temp.persist(dir.join(MARKER))?;
    Ok(())
}
fn needs_install(dir: &Path, p: &Value) -> io::Result<bool> {
    if !dir.join("node_modules").exists() {
        return Ok(true);
    }
    let marker = dir.join(MARKER);
    if !marker.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Ok(true);
    }
    let Ok(last) = fs::read_to_string(marker) else {
        return Ok(true);
    };
    let Some(hash) = digest(&dir.join(LOCK)) else {
        return Ok(true);
    };
    if last.trim() == hash {
        return Ok(false);
    }
    if !matches_tree(dir, p) {
        return Ok(true);
    }
    mark(dir, &hash)?;
    Ok(false)
}
fn remove_tree(path: &Path) -> io::Result<()> {
    match path.symlink_metadata() {
        Ok(m) if m.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

// Copy shipped sources only. Never traverse a symlink into a user's tree.
fn copy_template(from: &Path, to: &Path) -> io::Result<()> {
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        if matches!(
            name.to_str(),
            Some("node_modules" | "dist" | OUTPUT | MARKER)
        ) {
            continue;
        }
        let target = to.join(&name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            fs::create_dir(&target)?;
            copy_template(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), target)?;
        } else {
            return Err(io::Error::other(
                "The app template contains a link or special file",
            ));
        }
    }
    Ok(())
}
fn init(template: &Path, dir: &Path, title: &str) -> io::Result<()> {
    let parent = dir
        .parent()
        .ok_or_else(|| io::Error::other("No card folder"))?;
    fs::create_dir_all(parent)?;
    let staging = tempfile::Builder::new()
        .prefix(".init-")
        .tempdir_in(parent)?;
    let root = staging.path();
    copy_template(template, root)?;
    fs::rename(root.join(TEMPLATE_LOCK), root.join(LOCK))?;
    let index = root.join("index.html");
    let html = fs::read_to_string(&index)?;
    if let Some(start) = html.find("<title>")
        && let Some(end) = html[start + 7..].find("</title>")
    {
        fs::write(
            index,
            format!(
                "{}{}{}",
                &html[..start + 7],
                title,
                &html[start + 7 + end..]
            ),
        )?;
    }
    if dir.symlink_metadata().is_ok() {
        return Err(io::Error::from(io::ErrorKind::AlreadyExists));
    }
    fs::rename(root, dir)?;
    let _ = staging.keep();
    Ok(())
}

pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    let dir = || path(p, "dir");
    Ok(match action {
        "signature" => json!(signature(dir()?, p["mode"] != "poll")),
        "digest" => json!(digest(path(p, "file")?)),
        "matches" => json!(matches_tree(dir()?, p)),
        "needsInstall" => json!(needs_install(dir()?, p).map_err(err)?),
        "mark" => {
            mark(dir()?, text(p, "lock")?).map_err(err)?;
            Value::Null
        }
        "init" => {
            init(path(p, "template")?, dir()?, text(p, "title")?).map_err(err)?;
            Value::Null
        }
        "prepare" => {
            let base = dir()?.join(OUTPUT);
            remove_tree(&base).map_err(err)?;
            let generation = p["gen"].as_u64().ok_or("Missing build generation")?;
            json!(Path::new(OUTPUT).join(format!("{generation}-{}", unique()?)))
        }
        "ready" | "cleanup" => {
            let base = dir()?.join(OUTPUT);
            let rel = path(p, "rel")?;
            if rel.parent() != Some(Path::new(OUTPUT)) || rel.file_name().is_none() {
                return Err("Invalid build output".into());
            }
            if !regular(&base) {
                return Ok(Value::Bool(false));
            }
            let out = dir()?.join(rel);
            if action == "ready" {
                json!(
                    regular(&out)
                        && fs::read_dir(out).is_ok_and(|mut entries| entries.next().is_some())
                )
            } else {
                remove_tree(&out).map_err(err)?;
                Value::Null
            }
        }
        _ => return Err(format!("Unknown Whiteboard service action {action}")),
    })
}
