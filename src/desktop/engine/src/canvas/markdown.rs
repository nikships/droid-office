//! A staged edit owns the temporary file until the shared reducer and storage
//! have accepted the rendered card. Reject moved paths and concurrent edits.
use super::*;
use crate::store::Store;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;
pub(super) struct Edit {
    file: PathBuf,
    source: Value,
    hash: String,
    temp: NamedTempFile,
    staged: String,
}
fn error(status: u16, msg: &str) -> Value {
    json!({"status":status,"error":msg})
}
fn stale() -> Value {
    json!({"status":409,"error":"The file changed since you opened it.","stale":true})
}
fn io_error(e: impl std::fmt::Display) -> Value {
    error(400, &format!("The file couldn't be saved: {e}"))
}
fn resolve(source: &Value) -> Result<PathBuf, Value> {
    let root = Store::new(Value::Null)
        .map_err(io_error)?
        .call("files.root", source.clone())
        .map_err(io_error)?;
    root["real"].as_str().map(PathBuf::from).ok_or_else(|| {
        error(
            403,
            "This card follows a file outside a card folder; edit it in the worker's checkout.",
        )
    })
}
fn digest(path: &Path) -> io::Result<String> {
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut f = opts.open(path)?;
    if !f.metadata()?.is_file() {
        return Err(io::Error::other("Not a regular file"));
    }
    let mut hash = Sha256::new();
    io::copy(&mut f, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}
impl Edit {
    fn stage(p: &Value) -> Result<Self, Value> {
        let link = &p["link"];
        let req = &p["req"];
        if !link.is_object() {
            return Err(error(404, "That card no longer follows a file."));
        }
        if link["path"] != req["baseLink"]["path"] || link["author"] != req["baseLink"]["author"] {
            return Err(
                json!({"status":409,"error":"The card was linked to another file since you opened it.","stale":true}),
            );
        }
        if link["status"] != "ok" {
            return Err(error(
                409,
                &format!(
                    "The card's link is broken: {}.",
                    link["reason"].as_str().unwrap_or("its file is gone")
                ),
            ));
        }
        if link["dir"] == true || p["format"] != "markdown" {
            return Err(error(
                400,
                "Only a card that follows a Markdown file can be edited here.",
            ));
        }
        let source = json!({"file":p["file"],"bases":p["bases"]});
        let file = resolve(&source)?;
        let meta = fs::symlink_metadata(&file).map_err(|_| error(409, "The file is gone."))?;
        if !meta.is_file() {
            return Err(error(
                400,
                "The card follows something that is not a regular file.",
            ));
        }
        let text = s(&req["markdown"]);
        if text
            .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
            .is_empty()
        {
            return Err(error(400, "The Markdown is empty."));
        }
        let max = p["max"].as_u64().unwrap_or_default();
        if text.len() as u64 > max {
            return Err(error(
                413,
                &format!(
                    "The Markdown is over the {} MB a card takes.",
                    max / (1024 * 1024)
                ),
            ));
        }
        let hash = s(&req["baseHash"]).to_owned();
        if digest(&file).map_err(io_error)? != hash {
            return Err(stale());
        }
        let folder = file.parent().ok_or_else(|| error(400, "Invalid folder"))?;
        let mut temp = tempfile::Builder::new()
            .prefix(".office-edit-")
            .suffix(".tmp")
            .tempfile_in(folder)
            .map_err(io_error)?;
        temp.write_all(text.as_bytes()).map_err(io_error)?;
        let staged = format!("{:x}", Sha256::digest(text.as_bytes()));
        Ok(Self {
            file,
            source,
            hash,
            temp,
            staged,
        })
    }
    fn publish(self) -> Result<(), Value> {
        if resolve(&self.source)? != self.file
            || digest(&self.file).ok() != Some(self.hash)
            || digest(self.temp.path()).ok() != Some(self.staged)
        {
            return Err(stale());
        }
        self.temp.persist(self.file).map_err(io_error)?;
        Ok(())
    }
}
pub(super) fn call(edit: &mut Option<Edit>, action: &str, p: &Value) -> Result<Value, String> {
    Ok(match action {
        "stage" => {
            edit.take();
            match Edit::stage(p) {
                Ok(next) => {
                    let out = json!({"staged":next.temp.path()});
                    *edit = Some(next);
                    out
                }
                Err(result) => result,
            }
        }
        "discard" => {
            edit.take();
            Value::Null
        }
        "publish" => match edit.take().ok_or("No staged Markdown")?.publish() {
            Ok(()) => Value::Null,
            Err(result) => result,
        },
        "result" => {
            if let Some(msg) = p["error"].as_str() {
                json!({"status":500,"error":format!("The file was saved, but the board save isn't confirmed ({msg}); the card picks the file up by itself."),"saved":true})
            } else if p["kind"] == "ack" {
                json!({"status":200,"rev":p["rev"]})
            } else {
                json!({"status":500,"error":"The file was saved, but the board refused the change; the card picks the file up by itself.","saved":true})
            }
        }
        _ => return Err(format!("Unknown edit action {action}")),
    })
}
