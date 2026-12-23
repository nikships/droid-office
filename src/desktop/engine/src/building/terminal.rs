//! Resolve terminal references using the shell's live directory and git index.
//! Only explicit absolute paths from the owner page may escape the two roots.
use super::*;

const REVEAL: &[&str] = &[
    ".command",
    ".tool",
    ".terminal",
    ".workflow",
    ".action",
    ".scpt",
    ".applescript",
    ".scptd",
    ".jar",
    ".pkg",
    ".mpkg",
    ".app",
    ".webloc",
    ".inetloc",
    ".fileloc",
];

fn reveal(file: &Path) -> bool {
    if let Some(ext) = file.extension().and_then(|s| s.to_str())
        && REVEAL.contains(&format!(".{}", ext.to_ascii_lowercase()).as_str())
    {
        return true;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        !file
            .metadata()
            .is_ok_and(|m| m.permissions().mode() & 0o111 == 0)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn live(pid: u64) -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    return fs::read_link(format!("/proc/{pid}/cwd")).ok();
    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("/usr/sbin/lsof");
        let result = process::run(
            cmd.args(["-a", "-p", &pid.to_string(), "-d", "cwd", "-Fn"]),
            std::time::Duration::from_millis(1500),
            8 * 1024 * 1024,
            false,
        )
        .ok()?;
        if !result.status.success() {
            return None;
        }
        String::from_utf8_lossy(&result.stdout)
            .lines()
            .find(|s| s.starts_with("n/"))
            .map(|s| PathBuf::from(&s[1..]))
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = pid;
        None
    }
}

fn hint(value: &str, host: &str) -> Option<PathBuf> {
    if value.encode_utf16().count() > 4096 || pattern!(r"(?i)%2f|%5c|[\\?#\s]").is_match(value) {
        return None;
    }
    let groups = pattern!(r"(?i)^file://([^/]*)(/.*)$").captures(value)?;
    if !groups[1].is_empty()
        && !groups[1].eq_ignore_ascii_case("localhost")
        && !groups[1].eq_ignore_ascii_case(host)
    {
        return None;
    }
    let mut bytes = Vec::new();
    let mut raw = groups[2].bytes();
    while let Some(b) = raw.next() {
        if b == b'%' {
            let a = (raw.next()? as char).to_digit(16)?;
            let b = (raw.next()? as char).to_digit(16)?;
            bytes.push((a * 16 + b) as u8);
        } else {
            bytes.push(b);
        }
    }
    let path = String::from_utf8(bytes).ok()?;
    if path.starts_with("//") || path.contains('\0') || path.split('/').any(|s| s == "..") {
        return None;
    }
    Path::new(&path).canonicalize().ok().filter(|p| p.is_dir())
}

fn paths(p: &Value) -> Result<Value, String> {
    let mut roots = vec![
        key(Path::new(text(p, "cwd")?)),
        key(Path::new(text(p, "root")?)),
    ];
    roots.dedup();
    if p["indices"].is_array() && p["roots"] != json!(roots) {
        return Ok(json!({"roots":roots}));
    }
    let hinted = p["cwdHint"]
        .as_str()
        .and_then(|h| hint(h, p["hostname"].as_str().unwrap_or_default()));
    let live = p["live"].as_str().map(|s| key(Path::new(s)));
    let allowed = |path: &Path| roots.iter().any(|root| path.starts_with(root));
    let bases: Vec<_> = [hinted, live]
        .iter()
        .flatten()
        .filter(|d| allowed(d))
        .cloned()
        .chain(roots.iter().cloned())
        .collect();
    let mut results = Vec::new();
    let mut needs_index = false;
    for reference in p["refs"].as_array().ok_or("Missing path references")? {
        let Some(file) = reference["path"].as_str() else {
            results.push(Value::Null);
            continue;
        };
        let explicit = file.starts_with("~/") || Path::new(file).is_absolute();
        let confirm = |path: &Path| -> Option<Value> {
            let abs = path.canonicalize().ok()?;
            if !(allowed(&abs) || explicit && p["allowOutside"] == true) || !abs.is_file() {
                return None;
            }
            let display = roots
                .iter()
                .find_map(|root| {
                    abs.strip_prefix(root)
                        .ok()
                        .filter(|p| !p.as_os_str().is_empty())
                })
                .map(|s| s.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/"))
                .unwrap_or_else(|| abs.display().to_string());
            let mut v = reference.clone();
            v["path"] = json!(abs);
            v["displayPath"] = json!(display);
            Some(v)
        };
        let from_bases = |file: &str| {
            bases
                .iter()
                .find_map(|base| confirm(&resolve(&base.join(file))))
        };
        let mut found = if let Some(rest) = file.strip_prefix("~/") {
            confirm(&Path::new(text(p, "home")?).join(rest.trim_start_matches('/')))
        } else if explicit {
            confirm(Path::new(file))
        } else {
            from_bases(file).or_else(|| {
                file.strip_prefix("a/")
                    .or_else(|| file.strip_prefix("b/"))
                    .and_then(from_bases)
            })
        };
        if found.is_none() && !explicit && !file.contains('/') {
            if let Some(indices) = p["indices"].as_array() {
                for (root, index) in roots.iter().zip(indices) {
                    if let Some(entry) = index.get(file) {
                        found = entry
                            .as_str()
                            .and_then(|path| confirm(&resolve(&root.join(path))));
                        break;
                    }
                }
            } else {
                needs_index = true;
            }
        }
        results.push(found.unwrap_or(Value::Null));
    }
    Ok(if needs_index {
        json!({"roots":roots})
    } else {
        Value::Array(results)
    })
}

pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    Ok(match action {
        "term.extensions" => json!(REVEAL),
        "term.live" => json!(
            p["pid"]
                .as_u64()
                .filter(|&pid| pid > 0 && pid <= 9_007_199_254_740_991)
                .and_then(live)
        ),
        "term.index" => {
            let files = if p["files"].is_array() {
                serde_json::from_value(p["files"].clone()).map_err(|e| e.to_string())?
            } else {
                process::files(Path::new(text(p, "cwd")?), true).unwrap_or_default()
            };
            let mut index = serde_json::Map::new();
            for file in files {
                let name = basename(Path::new(&file));
                if index.contains_key(&name) {
                    index.insert(name, Value::Null);
                } else {
                    index.insert(name, Value::String(file));
                }
            }
            Value::Object(index)
        }
        "term.resolve" => return paths(p),
        "term.reveal" => json!(reveal(Path::new(text(p, "file")?))),
        "term.open" => {
            if !cfg!(target_os = "macos") {
                return Err("Opening host files is supported only on macOS.".into());
            }
            let file = Path::new(text(p, "file")?);
            let revealed = reveal(file);
            let mut cmd = std::process::Command::new("/usr/bin/open");
            if revealed {
                cmd.arg("-R");
            }
            cmd.arg("--").arg(file);
            let status = process::run(
                &mut cmd,
                std::time::Duration::from_millis(1500),
                8 * 1024 * 1024,
                false,
            )
            .map_err(|e| e.to_string())?;
            if !status.status.success() {
                return Err("Could not open file".into());
            }
            json!({"revealed":revealed})
        }
        _ => return Err("Unknown terminal action".into()),
    })
}
