//! Filesystem operations for Whiteboard cards and app builds. Browser interaction
//! and event-loop cancellation handles live outside this engine.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

macro_rules! pattern {
    ($source:literal) => {{
        static RE: std::sync::LazyLock<regex::Regex> =
            std::sync::LazyLock::new(|| regex::Regex::new($source).unwrap());
        &*RE
    }};
}
mod apps;
mod assets;
mod http;
pub mod install;
mod markup;
mod media;
mod preview;
pub mod process;
mod render;
mod toolchain;

#[derive(Default)]
pub struct Whiteboard {
    job: apps::Job,
    previews: preview::Previews,
    http: http::Cards,
    blobs: std::collections::HashMap<String, Vec<u8>>,
}
fn text<'a>(p: &'a Value, key: &str) -> Result<&'a str, String> {
    p[key].as_str().ok_or_else(|| format!("Missing {key}"))
}
fn path<'a>(p: &'a Value, key: &str) -> Result<&'a Path, String> {
    text(p, key).map(Path::new)
}
fn err(e: io::Error) -> String {
    e.to_string()
}
fn regular(dir: &Path) -> bool {
    dir.symlink_metadata().is_ok_and(|s| s.is_dir())
}
fn names(dir: &Path) -> io::Result<Vec<String>> {
    let mut names = fs::read_dir(dir)?
        .map(|e| {
            e?.file_name()
                .into_string()
                .map_err(|_| io::Error::other("A file name is not valid UTF-8"))
        })
        .collect::<io::Result<Vec<_>>>()?;
    names.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    Ok(names)
}
fn unique() -> Result<String, String> {
    let mut bytes = [0u8; 6];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
impl Whiteboard {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            http: http::Cards::new(&init),
            ..Self::default()
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if let Some(name) = action.strip_prefix("install.") {
            return install::call(name, &p);
        }
        if let Some(name) = action.strip_prefix("render.") {
            return render::call(name, &p);
        }
        if let Some(name) = action.strip_prefix("http.") {
            return self.http.call(name, &p);
        }
        if let Some(name) = action.strip_prefix("preview.") {
            return self.previews.call(name, &p);
        }
        if let Some(name) = action.strip_prefix("job.") {
            return self.job.call(name, &p);
        }
        match action {
            "page" | "folder" | "markdown" => assets::load(action, &p, &mut self.blobs),
            "loadPicture" | "loadImage" | "loadVideo" => media::load(action, &p, &mut self.blobs),
            "html" | "css" => Ok(markup::refs(action, text(&p, "input")?)),
            "version" | "range" | "cleanLog" | "errorLine" | "vite" => toolchain::call(action, &p),
            _ => apps::call(action, &p),
        }
    }
}

impl Whiteboard {
    pub fn call_bytes(
        &mut self,
        action: &str,
        p: Value,
        data: &[u8],
    ) -> Result<(Value, Vec<u8>), String> {
        match action {
            "inject" => Ok((Value::Null, self.http.inject(data, &p))),
            "picture" | "image" | "video" | "dimensions" | "svgSize" => {
                Ok((media::inspect(action, &p, data), vec![]))
            }
            "blob" => Ok((
                Value::Null,
                self.blobs
                    .remove(text(&p, "hash")?)
                    .ok_or("Missing card file")?,
            )),
            "read" => Ok((Value::Null, assets::read(&p)?)),
            "fileRef" => Ok((
                json!({"size":data.len(),"mime":text(&p,"mime")?,"hash":format!("{:x}",Sha256::digest(data))}),
                vec![],
            )),
            _ => Err(format!("Unknown card binary action {action}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_is_isolated_per_generation() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let mut wb = Whiteboard::default();
        let first = wb.call("prepare", json!({"dir":dir,"gen":1})).unwrap();
        let old = dir.join(first.as_str().unwrap());
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("index.html"), "stale").unwrap();
        let second = wb.call("prepare", json!({"dir":dir,"gen":2})).unwrap();
        assert_ne!(first, second);
        assert!(!old.exists());
        assert_eq!(
            wb.call("ready", json!({"dir":dir,"rel":second})).unwrap(),
            false
        );
        assert!(
            wb.call("cleanup", json!({"dir":dir,"rel":"../outside"}))
                .is_err()
        );
    }
    #[cfg(unix)]
    #[test]
    fn links_cannot_redirect_asset_reads_marker_writes_or_output_removal() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("app");
        fs::create_dir(&dir).unwrap();
        let keep = temp.path().join("keep");
        fs::create_dir(&keep).unwrap();
        let source = keep.join("value");
        fs::write(&source, "unchanged").unwrap();
        let marker = dir.join(".office-installed");
        symlink(&source, &marker).unwrap();
        let mut wb = Whiteboard::default();
        let checked = assets::read(&json!({"root":dir,"file":marker,"limit":1024,"what":"file"}))
            .unwrap_err();
        assert_eq!(checked, "a link to a file outside the folder");
        wb.call("mark", json!({"dir":dir,"lock":"new"})).unwrap();
        assert_eq!(fs::read_to_string(marker).unwrap(), "new");
        symlink(temp.path(), dir.join(".office-build")).unwrap();
        for action in ["ready", "cleanup"] {
            assert_eq!(
                wb.call(action, json!({"dir":dir,"rel":".office-build/keep"}))
                    .unwrap(),
                false
            );
        }
        assert_eq!(fs::read_to_string(source).unwrap(), "unchanged");
    }
}
