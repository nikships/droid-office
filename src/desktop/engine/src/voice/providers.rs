//! Voice provider discovery, private installation and output validation.
//! Only regular, bounded files can supply settings, sidecars or audio.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::io::{self, Read};

fn directory(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.is_dir())
}
pub(super) fn read(path: &Path, max: u64) -> io::Result<Vec<u8>> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidData, "Invalid provider file.");
    let info = path.symlink_metadata()?;
    if !info.is_file() || info.len() > max {
        return Err(invalid());
    }
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = opts.open(path)?;
    if !file.metadata()?.is_file() {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    file.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(invalid());
    }
    Ok(bytes)
}
fn readable(file: &Path, execute: bool) -> bool {
    if !file.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return false;
    }
    #[cfg(unix)]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let Ok(path) = CString::new(file.as_os_str().as_bytes()) else {
            return false;
        };
        let mode = if execute {
            libc::R_OK | libc::X_OK
        } else {
            libc::R_OK
        };
        // SAFETY: path is a live, NUL-terminated string.
        unsafe { libc::access(path.as_ptr(), mode) == 0 }
    }
    #[cfg(not(unix))]
    {
        let _ = execute;
        fs::File::open(file).is_ok()
    }
}
fn install(root: &Path, assets: &Path) -> io::Result<()> {
    let dest = root.join("fish");
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(root)?;
    if !directory(root) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    builder.create(&dest)?;
    if !directory(&dest) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    for name in ["provider.json", "synth", "notes.md"] {
        let file = dest.join(name);
        if file.symlink_metadata().is_ok() {
            continue;
        }
        let mut tmp = tempfile::NamedTempFile::new_in(&dest)?;
        tmp.write_all(&read(&assets.join(name), 1024 * 1024)?)?;
        #[cfg(unix)]
        if name == "synth" {
            use std::os::unix::fs::PermissionsExt;
            tmp.as_file()
                .set_permissions(fs::Permissions::from_mode(0o700))?;
        }
        if let Err(err) = tmp.persist_noclobber(file)
            && err.error.kind() != io::ErrorKind::AlreadyExists
        {
            return Err(err.error);
        }
    }
    Ok(())
}
fn provider(root: &Path, name: &str, public: bool) -> Option<Value> {
    if !id(name) || !directory(root) {
        return None;
    }
    let dir = root.join(name);
    if !directory(&dir) {
        return None;
    }
    let m: Value = serde_json::from_slice(&read(&dir.join("provider.json"), 16000).ok()?).ok()?;
    let notes = String::from_utf8(read(&dir.join("notes.md"), 12000).ok()?).ok()?;
    let hz = m["sampleRate"].as_f64()?;
    if m["id"] != name
        || short(&m["name"], 100)?.is_empty()
        || !matches!(text(&m, "format"), "mp3" | "wav")
        || hz.fract() != 0.
        || !(8000.0..=192000.0).contains(&hz)
        || !m["wordTimestamps"].is_boolean()
        || (m.get("runtime").is_some() && m["runtime"] != "node")
    {
        return None;
    }
    let node = m["runtime"] == "node";
    let ready = (name != "fish" || readable(&dir.join("api.key"), false))
        && readable(&dir.join("synth"), !node);
    let mut result = json!({"id":name,"name":m["name"],"format":m["format"],"sampleRate":hz as u32,"wordTimestamps":m["wordTimestamps"],"ready":ready});
    if !public {
        result["dir"] = json!(dir.to_str()?);
        result["notes"] = json!(notes.trim());
        if node {
            result["runtime"] = json!("node");
        }
    }
    Some(result)
}
pub(super) fn bundled(p: &Value, assets: &Path) -> bool {
    let item = &p["provider"];
    if item["id"] != "fish" || item["runtime"] != "node" {
        return false;
    }
    let dir = Path::new(text(item, "dir"));
    directory(dir)
        && ["provider.json", "synth"].iter().all(|name| {
            read(&assets.join(name), 1024 * 1024).is_ok_and(|expected| {
                read(&dir.join(name), expected.len() as u64).is_ok_and(|found| found == expected)
            })
        })
}
fn words(file: &str) -> Option<Value> {
    let data = read(Path::new(&format!("{file}.words.json")), 128 * 1024).ok()?;
    let timings: Value = serde_json::from_slice(&data).ok()?;
    let entries = timings
        .as_array()
        .filter(|a| (1..=4000).contains(&a.len()))?;
    let mut last = 0.;
    let mut result = Vec::new();
    for entry in entries {
        let text = short(&entry["text"], 160)?;
        let start = entry["startMs"].as_f64()?;
        let end = entry["endMs"].as_f64()?;
        if text.is_empty() || start < last || end < start {
            return None;
        }
        last = end;
        result.push(json!({"text":text,"startMs":entry["startMs"],"endMs":entry["endMs"]}));
    }
    Some(Value::Array(result))
}
pub(super) fn audio(p: &Value) -> Reply {
    let file = text(p, "file");
    let data = read(Path::new(file), 16 * 1024 * 1024).map_err(|_| "Invalid provider file.")?;
    if data.is_empty() {
        return Err("The provider returned no audio.".into());
    }
    let valid = match text(p, "format") {
        "mp3" => {
            data.starts_with(b"ID3") || data.len() >= 2 && data[0] == 0xff && data[1] & 0xe0 == 0xe0
        }
        "wav" => data.len() >= 44 && data.starts_with(b"RIFF") && &data[8..12] == b"WAVE",
        _ => false,
    };
    if !valid {
        return Err("The provider returned an unexpected audio format.".into());
    }
    let mut out = json!({"data":STANDARD.encode(data)});
    if p["wordTimestamps"] == true
        && let Some(items) = words(file)
    {
        out["words"] = items;
    }
    Ok(out)
}

pub(super) fn call(action: &str, p: &Value) -> Reply {
    let root = Path::new(text(p, "root"));
    let assets = Path::new(text(p, "assets"));
    Ok(match action {
        "install" => json!(install(root, assets).is_ok()),
        "provider" => json!(provider(root, text(p, "id"), false)),
        "providers" => Value::Array(
            fs::read_dir(root)
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(|e| provider(root, e.file_name().to_str()?, true))
                .collect(),
        ),
        "bundled" => json!(bundled(p, assets)),
        "audio" => return audio(p),
        _ => return Err("unknown voice action".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn timings_are_bounded_and_monotonic() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("out.mp3");
        fs::write(&file, b"ID3").unwrap();
        let request = json!({"file":file,"format":"mp3","wordTimestamps":true});
        let sidecar = dir.path().join("out.mp3.words.json");
        fs::write(&sidecar, br#"[{"text":" hello ","startMs":0,"endMs":8}]"#).unwrap();
        assert_eq!(audio(&request).unwrap()["words"][0]["text"], "hello");
        fs::write(
            &sidecar,
            br#"[{"text":"one","startMs":0,"endMs":8},{"text":"two","startMs":7,"endMs":12}]"#,
        )
        .unwrap();
        assert!(audio(&request).unwrap().get("words").is_none());
        fs::write(&file, b"wrong").unwrap();
        assert!(audio(&request).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_assets_do_not_count_as_valid_output() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("out.mp3");
        let target = dir.path().join("target");
        fs::write(&target, b"ID3").unwrap();
        std::os::unix::fs::symlink(&target, &file).unwrap();
        assert!(audio(&json!({"file":file,"format":"mp3"})).is_err());
    }
}
