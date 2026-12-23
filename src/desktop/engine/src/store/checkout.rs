//! Export to a private sibling, validate it with the normal package loader,
//! then publish. Never remove a published folder after an uncertain commit.
use super::{Db, folder, io_err, list, read, text};
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
};

pub(super) struct Checkout {
    stage: tempfile::TempDir,
    dest: PathBuf,
}
fn target(stage: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty()
        || rel.contains(['\\', '\0'])
        || rel.split('/').any(|s| matches!(s, "" | "." | ".."))
        || !Path::new(rel)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
    {
        return Err("Invalid card export path".into());
    }
    Ok(stage.join(rel))
}
impl Db {
    pub(super) fn checkout(&mut self, p: &Value) -> Result<Value, String> {
        self.checkout = None;
        let parent = Path::new(text(&p["folder"]));
        folder(parent).map_err(io_err)?;
        let name = text(&p["name"]);
        if name.contains('/') || name.starts_with('.') {
            return Err("Invalid card export folder".into());
        }
        let dest = target(parent, name)?;
        let stage = tempfile::Builder::new()
            .prefix(".checkout-")
            .suffix(".tmp")
            .tempdir_in(parent)
            .map_err(io_err)?;
        for file in list(&p["files"]) {
            let rel = text(&file["rel"]);
            let hash = text(&file["hash"]);
            let path = target(stage.path(), rel)?;
            let body = read(&self.blobs, hash, None)
                .ok_or_else(|| format!("the stored file {rel} is missing"))?;
            folder(path.parent().ok_or("Invalid export folder")?).map_err(io_err)?;
            let mut out = fs::File::create_new(&path).map_err(io_err)?;
            out.write_all(&body).map_err(io_err)?;
        }
        let path = stage
            .path()
            .to_str()
            .ok_or("Invalid export folder")?
            .to_owned();
        self.checkout = Some(Checkout { stage, dest });
        Ok(Value::String(path))
    }
    pub(super) fn publish(&mut self) -> Result<(), String> {
        let Checkout { stage, dest } = self.checkout.take().ok_or("Missing export draft")?;
        if fs::symlink_metadata(&dest).is_ok() {
            return Err("The export folder already exists.".into());
        }
        fs::rename(stage.path(), dest).map_err(io_err)?;
        let _ = stage.keep();
        Ok(())
    }
}
