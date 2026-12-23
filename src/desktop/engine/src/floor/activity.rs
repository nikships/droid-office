use super::text;
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Entry {
    #[serde(skip_serializing_if = "Option::is_none")]
    last_visited_at: Option<serde_json::Number>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_worker_at: Option<serde_json::Number>,
    hires: u64,
    workers: Vec<String>,
}

pub(super) struct Activity {
    file: PathBuf,
    entries: BTreeMap<String, Entry>,
}

fn workers(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str().map(str::to_owned))
        .collect()
}

impl Activity {
    pub(super) fn load(data_dir: &str) -> Self {
        let file = Path::new(data_dir).join("floor-activity.json");
        let raw = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
        let time = |v: &Value| {
            v.as_number()
                .filter(|n| n.as_f64().is_some_and(|x| x > 0.))
                .cloned()
        };
        let mut entries = BTreeMap::new();
        if let Some(map) = raw.as_ref().and_then(Value::as_object) {
            for (id, v) in map {
                if !v.is_object() {
                    continue;
                }
                entries.insert(
                    id.clone(),
                    Entry {
                        hires: v["hires"].as_f64().unwrap_or_default() as u64,
                        last_visited_at: time(&v["lastVisitedAt"]),
                        last_worker_at: time(&v["lastWorkerAt"]),
                        workers: workers(&v["workers"]),
                    },
                );
            }
        }
        Self { file, entries }
    }
    fn save(&self) -> std::io::Result<()> {
        let mut temp =
            tempfile::NamedTempFile::new_in(self.file.parent().unwrap_or(Path::new(".")))?;
        serde_json::to_writer_pretty(&mut temp, &self.entries)?;
        temp.persist(&self.file)?;
        Ok(())
    }
    pub(super) fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let floor = text(&p["floor"]);
        match action {
            "info" => {
                let Some(e) = self.entries.get(floor) else {
                    return Ok(json!({"hires":0}));
                };
                let mut info = json!({"hires":e.hires});
                for (key, time) in [
                    ("lastVisitedAt", &e.last_visited_at),
                    ("lastWorkerAt", &e.last_worker_at),
                ] {
                    if let Some(at) = time
                        && at.as_f64() != Some(0.)
                    {
                        info[key] = json!(at)
                    }
                }
                Ok(info)
            }
            "observe" => {
                let first = !self.entries.contains_key(floor);
                let entry = self.entries.entry(floor.to_owned()).or_default();
                let next = workers(&p["workerIds"]);
                let known: HashSet<_> = entry.workers.iter().collect();
                let added = next.iter().filter(|id| !known.contains(id)).count();
                if !first && added == 0 && next.len() == entry.workers.len() {
                    return Ok(json!(false));
                }
                entry.hires = entry.hires.saturating_add(added as u64);
                if !next.is_empty() || !entry.workers.is_empty() {
                    entry.last_worker_at = p["now"].as_number().cloned()
                }
                entry.workers = next;
                Ok(json!(true))
            }
            "visited" => {
                self.entries
                    .entry(floor.to_owned())
                    .or_default()
                    .last_visited_at = p["now"].as_number().cloned();
                Ok(Value::Null)
            }
            "forget" => Ok(json!(self.entries.remove(floor).is_some())),
            "save" => self.save().map(|_| Value::Null).map_err(|e| e.to_string()),
            _ => Err(format!("Unknown floor activity action {action}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn worker_reordering_never_bumps_hire_count_or_timestamp() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_str().unwrap();
        let mut activity = Activity::load(path);
        activity
            .call(
                "observe",
                json!({"floor":"f","now":4,"workerIds":["w1","w2"]}),
            )
            .unwrap();
        assert_eq!(
            activity
                .call(
                    "observe",
                    json!({"floor":"f","now":6,"workerIds":["w2","w1"]})
                )
                .unwrap(),
            false
        );
        activity.save().unwrap();
        let mut loaded = Activity::load(path);
        assert_eq!(
            loaded.call("info", json!({"floor":"f"})).unwrap(),
            json!({"hires":2,"lastWorkerAt":4})
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                loaded.file.metadata().unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }
}
