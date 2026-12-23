//! Files referenced in conversation threads and terminal output. Check both
//! the requested name and canonical target before any read, including anchors.
use super::*;
use std::{
    collections::{BTreeSet, VecDeque},
    io::Read,
};

const PREVIEW: usize = 512 * 1024;
const MAX_TEXT: usize = 2 * 1024 * 1024;
const MAX_IMAGE: usize = 25 * 1024 * 1024;
const MAX_FILES: usize = 5000;
const MISSING: &str = "File not found in workspace.";
const DENIED: &str = "Path is outside the worker workspace.";
const SECRET: &str = "Environment secret files cannot be previewed.";
const ROOT: &str = "Workspace folder is unavailable.";

fn fail(status: u16, message: &str) -> Value {
    json!({"status":status,"error":message})
}
fn secret(path: &str) -> bool {
    path.trim()
        .split(['/', '\\'])
        .any(|p| match p.to_ascii_lowercase().as_str() {
            ".env.example" | ".env.sample" | ".env.template" => false,
            ".env" | ".envrc" => true,
            name => name.starts_with(".env."),
        })
}
fn card(parts: &[&str]) -> bool {
    parts.len() >= 4
        && parts[0] == ".droid-office"
        && parts[1] == "cards"
        && !parts[2].is_empty()
        && !parts[2].starts_with('.')
        && !parts[2..].contains(&"..")
}
fn private(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let parts = lower.split(['/', '\\']).collect::<Vec<_>>();
    if secret(path)
        || parts.iter().any(|p| {
            matches!(
                *p,
                ".git" | ".ssh" | ".aws" | ".gnupg" | ".kube" | ".docker" | "keychains"
            )
        })
        || matches!(
            parts.last(),
            Some(&(".netrc" | ".npmrc" | ".pypirc" | ".bash_history" | ".zsh_history"))
        )
    {
        return true;
    }
    let Some(at) = parts.iter().position(|p| *p == ".droid-office") else {
        return false;
    };
    let mut tail = &parts[at..];
    loop {
        let next = tail[1..]
            .iter()
            .position(|p| *p == ".droid-office")
            .map(|n| n + 1);
        match (tail.get(1), next) {
            (Some(&"worktrees"), None) if tail.get(2).is_some_and(|p| !p.is_empty()) => {
                return false;
            }
            (Some(&"worktrees"), Some(3)) if !tail[2].is_empty() => tail = &tail[3..],
            (Some(&"orchestrator"), Some(2)) => tail = &tail[2..],
            (_, None) => return !card(tail),
            _ => return true,
        }
    }
}
fn hidden(path: &str, allow_cards: bool) -> bool {
    let parts = path
        .split('/')
        .filter(|s| !s.is_empty() && *s != ".")
        .collect::<Vec<_>>();
    parts.iter().any(|s| s.eq_ignore_ascii_case(".git"))
        || (parts
            .iter()
            .any(|s| s.eq_ignore_ascii_case(".droid-office"))
            && !(allow_cards && card(&parts)))
}
fn invalid(rel: &str) -> bool {
    rel.starts_with('/')
        || rel.contains('\0')
        || pattern!(r"^[a-zA-Z]:").is_match(rel)
        || rel.split('/').any(|p| p == "..")
}
fn public(rel: &str) -> bool {
    !rel.is_empty()
        && !rel.ends_with('/')
        && !rel.split('/').any(|p| p == ".")
        && !rel
            .rsplit('/')
            .next()
            .unwrap_or("")
            .eq_ignore_ascii_case(".ds_store")
        && !invalid(rel)
        && !hidden(rel, false)
        && !secret(rel)
}
fn slash(path: &Path) -> String {
    path.to_string_lossy()
        .replace(std::path::MAIN_SEPARATOR, "/")
}
fn relative(cwd: &Path, path: &Path) -> Option<String> {
    let path = resolve(path);
    for base in [cwd.to_owned(), key(cwd)] {
        if let Ok(rel) = path.strip_prefix(base)
            && !rel.as_os_str().is_empty()
        {
            return Some(slash(rel));
        }
    }
    None
}
fn local(cwd: &Path, path: &str) -> Result<(PathBuf, String), Value> {
    let clean = path.trim().replace('\\', "/");
    let rel = clean.strip_prefix("./").unwrap_or(&clean);
    if rel.is_empty() {
        return Err(fail(400, "Missing file path."));
    }
    if invalid(rel) || hidden(rel, true) {
        return Err(fail(403, DENIED));
    }
    if secret(rel) {
        return Err(fail(403, SECRET));
    }
    let root = cwd.canonicalize().map_err(|_| fail(404, ROOT))?;
    let file = root.join(rel);
    let link = file.symlink_metadata().map_err(|_| fail(404, MISSING))?;
    let outside = || fail(403, "Symlink points outside the worker workspace.");
    let real = file.canonicalize().map_err(|_| {
        if link.is_symlink() {
            outside()
        } else {
            fail(404, MISSING)
        }
    })?;
    let target = real.strip_prefix(&root).map_err(|_| outside())?;
    if target.as_os_str().is_empty() {
        return Err(outside());
    }
    let normalized = slash(target);
    if secret(&normalized) || hidden(&normalized, true) {
        return Err(fail(403, SECRET));
    }
    Ok((real, rel.into()))
}

pub(super) fn read_bounded(path: &Path, max: usize, too_big: &str) -> Result<Vec<u8>, Value> {
    let mut options = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let err = |e: io::Error| {
        if e.kind() == io::ErrorKind::NotFound {
            fail(404, MISSING)
        } else {
            fail(500, &e.to_string())
        }
    };
    let file = options.read(true).open(path).map_err(err)?;
    let stat = file.metadata().map_err(err)?;
    if !stat.is_file() {
        return Err(fail(404, "That path is not a regular file."));
    }
    if stat.len() > max as u64 {
        return Err(fail(413, too_big));
    }
    let mut buf = Vec::new();
    file.take(max as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(err)?;
    if buf.len() > max {
        return Err(fail(413, too_big));
    }
    Ok(buf)
}

pub(super) fn line_count(raw: &[u8]) -> usize {
    raw.iter().filter(|&&b| b == b'\n').count()
        + usize::from(!raw.is_empty() && !raw.ends_with(b"\n"))
}
pub(super) fn image_type(path: &str) -> Option<&'static str> {
    Some(
        match path.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "svg" => "image/svg+xml",
            _ => return None,
        },
    )
}
fn literal_image(buf: &[u8]) -> Option<&'static str> {
    if buf.len() > 8 && buf.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if buf.len() > 3 && buf.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if buf.len() > 6 && (buf.starts_with(b"GIF87a") || buf.starts_with(b"GIF89a")) {
        Some("image/gif")
    } else if buf.len() > 12 && buf.starts_with(b"RIFF") && &buf[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}
fn preview(
    cwd: &Path,
    path: &str,
    home: &Path,
    outside: bool,
    image: bool,
) -> Result<(Value, Vec<u8>), Value> {
    let path = path.trim();
    let kind = image_type(path);
    if image && kind.is_none() {
        return Err(fail(
            415,
            "Only PNG, JPEG, GIF, WebP and SVG pictures can be shown.",
        ));
    }
    let expanded = path.strip_prefix("~/").map_or_else(
        || PathBuf::from(path),
        |rest| home.join(rest.trim_start_matches('/')),
    );
    let (real, display, external) = if outside && expanded.is_absolute() && !path.contains('\0') {
        if let Some(rel) = relative(cwd, &expanded) {
            let (file, name) = local(cwd, &rel)?;
            (file, name, false)
        } else {
            let real = expanded
                .canonicalize()
                .map_err(|_| fail(404, "File not found."))?;
            if private(&real.to_string_lossy()) {
                return Err(fail(
                    403,
                    if image {
                        "Pictures in private folders cannot be shown."
                    } else {
                        "Private files cannot be previewed."
                    },
                ));
            }
            (real, path.into(), true)
        }
    } else {
        let (file, name) = local(cwd, path)?;
        (file, name, false)
    };
    if image {
        let buf = read_bounded(&real, MAX_IMAGE, "Pictures over 25 MB can't be shown.")?;
        let kind = if external { literal_image(&buf) } else { kind }.ok_or_else(|| {
            fail(
                415,
                "Only PNG, JPEG, GIF and WebP pictures outside the workspace can be shown.",
            )
        })?;
        return Ok((json!({"type":kind}), buf));
    }
    let buf = read_bounded(&real, MAX_TEXT, "File exceeds the 2 MB preview limit.")?;
    if buf[..buf.len().min(8192)].contains(&0) {
        return Err(
            json!({"status":415,"error":"Binary files cannot be previewed as text.","binary":true}),
        );
    }
    let text = String::from_utf8_lossy(&buf);
    Ok((
        json!({"text":&text[..text.floor_char_boundary(PREVIEW)],"path":display,"totalLines":line_count(&buf),"truncated":buf.len()>PREVIEW}),
        Vec::new(),
    ))
}

pub(crate) fn image(p: &Value) -> Result<(Value, Vec<u8>), String> {
    Ok(preview(
        Path::new(text(p, "cwd")?),
        text(p, "path")?,
        Path::new(text(p, "home")?),
        p["allowOutside"] == true,
        true,
    )
    .unwrap_or_else(|error| (error, vec![])))
}

fn anchors(cwd: &Path, p: &Value) -> Value {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for name in p["paths"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && seen.insert(*s))
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .take(64)
    {
        let rel = if Path::new(name).is_absolute() {
            let Some(path) = relative(cwd, Path::new(name)) else {
                continue;
            };
            path
        } else {
            name.into()
        };
        let Ok((real, _)) = local(cwd, &rel) else {
            continue;
        };
        let Ok(meta) = real.metadata() else { continue };
        if !meta.is_file() || meta.len() > MAX_TEXT as u64 {
            continue;
        }
        #[cfg(unix)]
        let ino = {
            use std::os::unix::fs::MetadataExt;
            meta.ino()
        };
        #[cfg(not(unix))]
        let ino = 0;
        let time = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .unwrap_or_default()
            .as_nanos();
        out.push(json!({"path":name,"real":real,"stamp":format!("{}:{}:{time}",ino,meta.len())}));
    }
    Value::Array(out)
}
fn anchor(cwd: &Path, name: &str) -> Option<String> {
    let rel = if Path::new(name).is_absolute() {
        relative(cwd, Path::new(name))?
    } else {
        name.into()
    };
    let (real, _) = local(cwd, &rel).ok()?;
    let buf = read_bounded(&real, MAX_TEXT, "").ok()?;
    if buf[..buf.len().min(8192)].contains(&0) {
        return None;
    }
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn scan(root: &Path, files: Option<Vec<String>>) -> Value {
    let mut dirs = BTreeSet::new();
    let mut truncated = false;
    let mut output = Vec::new();
    if let Some(files) = files {
        output = files
            .into_iter()
            .map(|s| slash(Path::new(&s)))
            .filter(|s| public(s))
            .collect();
        output.sort();
        output.dedup();
        truncated = output.len() > MAX_FILES;
        output.truncate(MAX_FILES);
    } else {
        let mut queue = VecDeque::from([(root.to_owned(), 0)]);
        'walk: while let Some((dir, depth)) = queue.pop_front() {
            let Ok(entries) = fs::read_dir(dir) else {
                continue;
            };
            let mut entries: Vec<_> = entries.flatten().collect();
            entries.sort_by_key(|e| e.file_name());
            for entry in entries {
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                let Ok(name) = entry.file_name().into_string() else {
                    continue;
                };
                let path = entry.path();
                let Ok(relative) = path.strip_prefix(root) else {
                    continue;
                };
                let rel = slash(relative);
                if kind.is_dir()
                    && !name.starts_with('.')
                    && !matches!(
                        name.as_str(),
                        "node_modules"
                            | "dist"
                            | "build"
                            | "out"
                            | "target"
                            | "vendor"
                            | "coverage"
                            | "__pycache__"
                            | "venv"
                    )
                {
                    dirs.insert(format!("{rel}/"));
                    if depth < 10 {
                        queue.push_back((path, depth + 1));
                    }
                } else if kind.is_file() && public(&rel) {
                    output.push(rel);
                    if output.len() == MAX_FILES {
                        truncated = true;
                        break 'walk;
                    }
                }
            }
        }
    }
    for path in &output {
        for (i, _) in path.match_indices('/') {
            dirs.insert(path[..=i].to_owned());
        }
    }
    json!({"files":output,"dirs":dirs,"truncated":truncated})
}

fn score(item: &str, q: &str) -> Option<usize> {
    let clean = item.trim_end_matches('/').to_lowercase();
    let base = clean.rsplit('/').next()?;
    let len = |s: &str| s.encode_utf16().count();
    if clean == q {
        return Some(0);
    }
    if base == q {
        return Some(10);
    }
    if base.starts_with(q) {
        return Some(20 + len(base) - len(q));
    }
    if clean.starts_with(q) {
        return Some(40 + len(&clean) - len(q));
    }
    if let Some(i) = base.find(q) {
        return Some(80 + len(&base[..i]));
    }
    if let Some(i) = clean.find(q) {
        return Some(120 + len(&clean[..i]));
    }
    let mut needle = q.encode_utf16().peekable();
    let mut consecutive = false;
    let mut boundary = true;
    let mut penalty = 200;
    for ch in clean.encode_utf16() {
        let matched = needle.peek() == Some(&ch);
        if matched {
            penalty += if consecutive {
                1
            } else if boundary {
                3
            } else {
                8
            };
            needle.next();
            if needle.peek().is_none() {
                return Some(penalty);
            }
        }
        consecutive = matched;
        boundary = ch < 128 && b"/-_ .".contains(&(ch as u8));
    }
    None
}
fn rank(p: &Value) -> Value {
    let q = p["query"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .trim_start_matches('@')
        .replace('\\', "/");
    let q = q
        .strip_prefix("./")
        .unwrap_or(&q)
        .trim_end_matches('/')
        .to_lowercase();
    let mut truncated = q.is_empty() && p["entry"]["truncated"] == true;
    let mut result = json!({});
    for field in ["files", "dirs"] {
        let mut items: Vec<_> = p["entry"][field]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let limit = if q.is_empty() {
            MAX_FILES
        } else {
            let mut scored: Vec<_> = items
                .into_iter()
                .filter_map(|s| score(s, &q).map(|v| (v, s.encode_utf16().count(), s)))
                .collect();
            scored.sort_unstable();
            items = scored.into_iter().map(|(_, _, s)| s).collect();
            200
        };
        truncated |= items.len() > limit;
        items.truncate(limit);
        result[field] = json!(items);
    }
    result["truncated"] = json!(truncated);
    result
}

pub(crate) fn call(action: &str, p: &Value) -> Result<Value, String> {
    let cwd = || text(p, "cwd").map(Path::new);
    let path = || text(p, "path");
    Ok(match action {
        "ws.secret" => json!(secret(path()?)),
        "ws.private" => json!(private(path()?)),
        "ws.root" => json!(cwd()?.canonicalize().ok().filter(|s| s.is_dir())),
        "ws.scan" => {
            let root = cwd()?;
            let files = if p["override"] == true {
                serde_json::from_value(p["files"].clone()).map_err(|e| e.to_string())?
            } else {
                process::files(root, false)
            };
            scan(root, files)
        }
        "ws.rank" => rank(p),
        "ws.anchors" => anchors(cwd()?, p),
        "ws.anchor" => json!(anchor(cwd()?, path()?)),
        "ws.read" => preview(
            cwd()?,
            path()?,
            Path::new(text(p, "home")?),
            p["allowOutside"] == true,
            false,
        )
        .map(|(meta, _)| meta)
        .unwrap_or_else(|e| e),
        _ => return Err("Unknown workspace action".into()),
    })
}
