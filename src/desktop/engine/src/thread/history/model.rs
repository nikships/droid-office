//! Read only the public model choice. A hook may name the transcript, but it
//! cannot redirect settings lookup outside the configured sessions folder.
use super::{directory, open, same};
use crate::catalog::{effort, model_id};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    fs::{self, Metadata},
    io::{BufReader, Read},
    path::{Path, PathBuf},
};
const MAX: u64 = 1024 * 1024;
fn read(file: &Path, meta: &Metadata) -> Option<Value> {
    if !meta.is_file() || meta.len() > MAX {
        return None;
    }
    let raw: Value =
        serde_json::from_reader(BufReader::new(open(file, meta)?.take(meta.len()))).ok()?;
    project(&raw)
}
pub(crate) fn project(raw: &Value) -> Option<Value> {
    let mut model = json!({"model":model_id(&raw["model"])?});
    if effort(&raw["reasoningEffort"]) {
        model["effort"] = raw["reasoningEffort"].clone();
    }
    Some(model)
}
pub(super) fn choice(path: &Path) -> Option<Value> {
    read(path, &path.symlink_metadata().ok()?)
}
struct Hit {
    path: PathBuf,
    stat: Metadata,
    model: Value,
}
#[derive(Default)]
pub(super) struct Models(VecDeque<Hit>);
impl Models {
    pub(super) fn lookup(&mut self, root: &Path, p: &Value) -> Option<Value> {
        let id = p["sessionId"].as_str()?;
        if id.is_empty()
            || id.len() > 160
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || !directory(root)
        {
            return None;
        }
        let root = root.canonicalize().ok()?;
        let name = format!("{id}.settings.json");
        let beside = p["transcript"].as_str().and_then(|file| {
            let path = Path::new(file);
            if path.file_name()?.to_str()? != format!("{id}.jsonl") {
                return None;
            }
            let folder = path.parent()?.canonicalize().ok()?;
            folder.starts_with(&root).then(|| folder.join(&name))
        });
        let valid = |path: &PathBuf| {
            path.symlink_metadata().is_ok_and(|m| m.is_file())
                && path
                    .canonicalize()
                    .is_ok_and(|real| real == *path && real.starts_with(&root))
        };
        let file = beside
            .filter(&valid)
            .or_else(|| {
                self.0
                    .iter()
                    .rev()
                    .find(|hit| {
                        hit.path.file_name().and_then(|f| f.to_str()) == Some(&name)
                            && hit.path.starts_with(&root)
                            && valid(&hit.path)
                    })
                    .map(|hit| hit.path.clone())
            })
            .or_else(|| {
                let folder = p["cwd"]
                    .as_str()?
                    .encode_utf16()
                    .map(|unit| {
                        u8::try_from(unit)
                            .ok()
                            .filter(|c| c.is_ascii_alphanumeric() || *c == b'-')
                            .map(char::from)
                            .unwrap_or('-')
                    })
                    .collect::<String>();
                Some(root.join(folder).join(&name)).filter(&valid)
            })
            .or_else(|| {
                fs::read_dir(&root)
                    .ok()?
                    .flatten()
                    .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                    .map(|e| e.path().join(&name))
                    .find(&valid)
            })?;
        let stat = file.symlink_metadata().ok()?;
        if let Some(i) = self.0.iter().position(|h| h.path == file)
            && let Some(hit) = self.0.remove(i)
            && same(&hit.stat, &stat)
        {
            let result = hit.model.clone();
            self.0.push_back(hit);
            return Some(result);
        }
        let model = read(&file, &stat)?;
        if self.0.len() >= 256 {
            self.0.pop_front();
        }
        self.0.push_back(Hit {
            path: file,
            stat,
            model: model.clone(),
        });
        Some(model)
    }
}
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn cached_hook_path_cannot_follow_a_replaced_folder() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path().join("sessions");
        let folder = root.join("here");
        fs::create_dir_all(&folder).unwrap();
        fs::write(
            folder.join("a.settings.json"),
            r#"{"model":"ok","token":"never"}"#,
        )
        .unwrap();
        let query = json!({"sessionId":"a","transcript":folder.join("a.jsonl"),"cwd":"/project"});
        let mut cache = Models::default();
        assert_eq!(cache.lookup(&root, &query), Some(json!({"model":"ok"})));
        let moved = home.path().join("outside");
        fs::rename(&folder, &moved).unwrap();
        std::os::unix::fs::symlink(moved, folder).unwrap();
        assert!(cache.lookup(&root, &query).is_none());
    }
}
