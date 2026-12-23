//! Local subscription accounting. Polling, usage attribution and credentials
//! are per office. Only the public projections are broadcast to clients.
mod bench;
mod control;
mod install;
mod pace;
mod poll;
mod providers;
use serde_json::{Map, Value, json};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn safe(k: &str) -> bool {
    !matches!(k, "__proto__" | "constructor" | "prototype")
}
fn read(path: &Path) -> Value {
    fs::read(path)
        .ok()
        .and_then(|s| serde_json::from_slice(&s).ok())
        .unwrap_or_default()
}
fn save(path: &Path, v: &Value) -> io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::other("missing directory"))?;
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut tmp, v)?;
    tmp.flush()?;
    tmp.persist(path)?;
    Ok(())
}
pub struct Usage {
    pace: pace::Tracker,
    bench: bench::Bench,
    poll: poll::Poll,
}
impl Usage {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            poll: poll::Poll::default(),
            bench: bench::Bench::new(init["bench"].as_str()),
            pace: pace::Tracker::new(init["pace"].as_str().map(PathBuf::from)),
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let at = p["at"].as_i64().unwrap_or_default();
        Ok(match action {
            s if s.starts_with("bench.") => return self.bench.call(action, &p, at),
            s if s.starts_with("install.") => return install::call(action, &p),
            s if s.starts_with("poll.") => return self.poll.call(action, &p, at),
            "control" => control::run(&p),
            "control.file" => control::file(text(&p, "home")),
            "observe" => {
                self.pace.observe(&p["busy"], at);
                Value::Null
            }
            "sample" => json!(self.pace.sample(&p["providers"], at)),
            "estimate" => self.pace.estimate(&p["provider"], text(&p, "model"), at),
            "usage" => providers::usage(&p["provider"], text(&p, "model"), at),
            "windows" => providers::windows(&p),
            "providers" => providers::providers(&p["status"], &p["usage"], at),
            "legacy" => providers::legacy(&p),
            "models" => providers::models(&p),
            _ => return Err("Unknown usage action".into()),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn usage_is_scoped_to_provider_and_selected_account() {
        let p = json!({"enabled":true,"key":"claude","accounts":[
       {"id":"a","windows":[{"name":"Weekly (Opus)","usedPercent":12},{"name":"5-hour","usedPercent":90}]},
       {"id":"b","windows":[{"name":"Weekly","usedPercent":55}]},
       {"id":"c","expired":true,"windows":[{"name":"Weekly","usedPercent":0}]}]});
        let u = providers::usage(&p, "custom:droidproxy:sonnet", 100);
        assert_eq!(u["accounts"], 2);
        assert_eq!(u["windows"][0]["leftPercent"], 45);
        assert!(providers::usage(&p, "custom:mine", 100).is_null());
    }
    #[test]
    fn empty_and_malicious_counters_do_not_contribute() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("pace.json");
        save(&path,&json!({"intervals":[{"provider":"codex","from":0,"to":1,"busy":{"constructor":3600000},"used":{"Weekly":100}}]})).unwrap();
        let mut u = Usage::new(json!({"pace":path})).unwrap();
        let p = json!({"provider":{"key":"codex","accounts":[{"id":"a","windows":[{"name":"Weekly","usedPercent":10}]}]},"at":1});
        let pace = u.call("estimate", p).unwrap();
        assert_eq!(pace["state"], "learning");
        assert_eq!(pace["workerHours"].as_f64().unwrap().to_bits(), 0);
    }
}
