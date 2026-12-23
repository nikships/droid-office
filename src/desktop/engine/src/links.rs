//! Whiteboard linked files and app build state. Each registration owns its
//! signatures. Dropping a registration invalidates pending work for that card.
use crate::{store::Store, whiteboard::Whiteboard};
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path};
mod build;

#[derive(Default)]
pub struct Links {
    watch: Watch,
    build: build::Build,
    queue: Queue,
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn files(name: &str, p: Value) -> Result<Value, String> {
    Store::new(Value::Null)?.call(&format!("files.{name}"), p)
}
fn unique(paths: impl Iterator<Item = Value>) -> Value {
    let mut seen = HashSet::new();
    Value::Array(paths.filter(|x| seen.insert(x.clone())).collect())
}
fn directory(link: &Value) -> bool {
    link["dir"] == true
}
fn app(link: &Value) -> bool {
    !link["app"].is_null()
}
fn watched(link: &Value, card: &Value) -> Value {
    let file = &link["path"];
    if directory(link) {
        return json!([file]);
    }
    let root = Path::new(s(file)).parent().unwrap_or(Path::new(""));
    let format = s(&card["format"]);
    let generated = !format.is_empty() && format != "html";
    let assets = list(&card["assets"])
        .iter()
        .map(s)
        .filter(|name| {
            !generated
                || (!matches!(*name, "index.html" | "document.md")
                    && !name.split_once('.').is_some_and(|(base, ext)| {
                        matches!(
                            base.to_ascii_lowercase().as_str(),
                            "image" | "poster" | "video"
                        ) && !ext.is_empty()
                            && ext.bytes().all(|b| b.is_ascii_alphanumeric())
                    }))
        })
        .map(|rel| json!(root.join(rel)));
    unique(
        std::iter::once(file.clone())
            .chain(assets)
            .chain(link["render"]["poster"].as_str().map(Value::from)),
    )
}
fn signature(link: &Value, paths: &Value) -> Result<Value, String> {
    if app(link) {
        return Whiteboard::default().call("signature", json!({"dir":link["path"],"mode":"poll"}));
    }
    files(
        "signature",
        json!({"path":link["path"],"dir":directory(link),"files":paths}),
    )
}
#[derive(Default)]
struct Watch {
    link: Value,
    paths: Value,
    sig: Value,
    force: bool,
    debounce: bool,
    plan: Value,
}
impl Watch {
    fn sync(&mut self, p: &Value) -> Result<Value, String> {
        let link = &p["link"];
        let first = self.link.is_null();
        if !first && (self.link["path"] != link["path"] || directory(&self.link) != directory(link))
        {
            return Ok(json!("replace"));
        }
        let status = self.link["status"] != link["status"] || app(&self.link) != app(link);
        self.link = link.clone();
        if p["check"] == true {
            self.force = true;
            return Ok(json!("check"));
        }
        let fresh = &p["fresh"];
        if first || !fresh.is_null() {
            self.paths = if fresh.is_null() {
                watched(link, p)
            } else {
                fresh["files"].clone()
            };
            self.sig = if fresh.is_null() {
                signature(link, &self.paths)?
            } else {
                fresh["sig"].clone()
            };
            return Ok(json!(if self.sig != signature(link, &self.paths)? {
                "schedule"
            } else {
                "watch"
            }));
        }
        Ok(json!(if status { "watch" } else { "idle" }))
    }
    fn check(&mut self, p: &Value) -> Result<Value, String> {
        self.debounce = false;
        let force = std::mem::take(&mut self.force);
        if list(&self.paths).is_empty() {
            self.paths = watched(&self.link, p);
        }
        let before = signature(&self.link, &self.paths)?;
        if app(&self.link) {
            self.paths = json!([self.link["path"]]);
            self.sig = before;
            // A verification fired by installing a watcher is not an explicit
            // retry. The job compares the last failed source signature itself.
            return Ok(json!({"kind":"app","force":force}));
        }
        if !force && !s(&self.sig).is_empty() && before == self.sig {
            return Ok(json!({"kind":"idle"}));
        }
        Ok(json!({"kind":"read","before":before}))
    }
    fn loaded(&mut self, p: &Value) -> Result<Value, String> {
        let link = &self.link;
        let id = &p["card"];
        let paths = if !p["files"].is_null() {
            p["files"].clone()
        } else {
            unique(
                std::iter::once(link["path"].clone())
                    .chain(list(&self.paths).iter().cloned())
                    .chain(link["render"]["poster"].as_str().map(Value::from)),
            )
        };
        let sig = files(
            "settled",
            json!({"dir":directory(link),"known":self.paths,"before":p["before"],"read":paths}),
        )?;
        let mut ops = vec![];
        if !p["content"].is_null() {
            if p["content"] != p["previous"] {
                ops.push(
                    json!({"op":"card.content","card":id,"content":p["content"],"viaLink":true}),
                );
            }
            if link["status"] != "ok" {
                let mut healthy = link.clone();
                healthy.as_object_mut().unwrap().remove("reason");
                healthy["status"] = json!("ok");
                ops.push(json!({"op":"card.link","card":id,"link":healthy}));
            }
        }
        Ok(json!({"ops":ops,"files":paths,"sig":sig}))
    }
    fn call(&mut self, action: &str, p: &Value) -> Result<Value, String> {
        let link = &self.link;
        Ok(match action {
            "sync" => return self.sync(p),
            "check" => return self.check(p),
            "loaded" => return self.loaded(p),
            "broken" => {
                let why = s(&p["why"]);
                if why.is_empty() || (link["status"] == "broken" && link["reason"] == why) {
                    return Ok(Value::Null);
                }
                let mut broken = link.clone();
                broken["status"] = json!("broken");
                let mut left = 500;
                broken["reason"] = json!(
                    why.chars()
                        .take_while(|c| {
                            left -= c.len_utf16() as i32;
                            left >= 0
                        })
                        .collect::<String>()
                );
                json!({"op":"card.link","card":p["card"],"link":broken})
            }
            "commit" => {
                self.paths = p["files"].clone();
                self.sig = p["sig"].clone();
                json!(s(&self.sig).is_empty() || signature(link, &self.paths)? != self.sig)
            }
            "verify" => json!(!self.debounce && signature(link, &self.paths)? != self.sig),
            "poll" => {
                let sig = signature(link, &self.paths)?;
                let changed = sig != self.sig;
                if app(link) {
                    self.sig = sig;
                }
                json!(changed)
            }
            "plan" => {
                self.plan = files(
                    "watches",
                    json!({"path":link["path"],"dir":directory(link),"app":app(link),"files":self.paths}),
                )?;
                // Keep event filters native. Inode changes on atomic replace
                // require opening a new watch even when the path is identical.
                let mut targets = serde_json::Map::new();
                for (target, spec) in self.plan["want"].as_object().ok_or("Invalid watch plan")? {
                    #[cfg(unix)]
                    let ino = {
                        use std::os::unix::fs::MetadataExt;
                        let Ok(meta) = std::fs::metadata(target) else {
                            continue;
                        };
                        Some(meta.ino().to_string())
                    };
                    // Windows' stable Rust MetadataExt lacks a file index.
                    #[cfg(not(unix))]
                    let ino: Option<String> = None;
                    targets.insert(
                        target.clone(),
                        json!({"recursive":spec["recursive"],"ino":ino}),
                    );
                }
                json!({"want":targets,"dir":if directory(link){link["path"].clone()}else{Value::Null}})
            }
            "coverage" => {
                let active = list(&p["active"]);
                let complete = list(&self.plan["required"])
                    .iter()
                    .all(|v| active.contains(v))
                    && (p["dirExists"] != true || active.contains(&link["path"]));
                json!(complete)
            }
            "event" => {
                let filter = &self.plan["want"][s(&p["target"])]["filter"];
                let name = s(&p["filename"]);
                json!(
                    name.is_empty()
                        || match s(&filter["kind"]) {
                            "names" => list(&filter["names"]).contains(&p["filename"]),
                            "dir" =>
                                files("ignored", json!({"name":name,"app":filter["app"]}))? != true,
                            _ => true,
                        }
                )
            }
            "schedule" => {
                if app(link) {
                    json!(if list(&p["active"]).contains(&link["path"]) {
                        "app"
                    } else {
                        "rewatch"
                    })
                } else {
                    self.force |= p["force"] == true;
                    self.debounce = true;
                    json!("debounce")
                }
            }
            _ => return Err(format!("Unknown file event {action}")),
        })
    }
}
/// FIFO shared by app slots. Duplicate releases cannot advance another job.
#[derive(Default)]
struct Queue {
    serial: u64,
    active: HashSet<u64>,
    waiting: std::collections::VecDeque<u64>,
}
impl Queue {
    fn acquire(&mut self, max: u64) -> Value {
        self.serial += 1;
        let id = self.serial;
        let ready = (self.active.len() as u64) < max;
        if ready {
            self.active.insert(id);
        } else {
            self.waiting.push_back(id);
        }
        json!({"id":id,"ready":ready})
    }
    fn release(&mut self, id: u64) -> Value {
        if !self.active.remove(&id) {
            return Value::Null;
        }
        let Some(next) = self.waiting.pop_front() else {
            return Value::Null;
        };
        self.active.insert(next);
        json!(next)
    }
}
impl Links {
    pub fn new(_: Value) -> Result<Self, String> {
        Ok(Self::default())
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if let Some(event) = action.strip_prefix("watch.") {
            return self.watch.call(event, &p);
        }
        match action {
            "acquire" => Ok(self.queue.acquire(p.as_u64().unwrap_or_default())),
            "release" => Ok(self.queue.release(p.as_u64().unwrap_or_default())),
            _ => self.build.call(action, &p),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn capacity_is_released_once_and_in_order() {
        let mut q = Queue::default();
        assert_eq!(q.acquire(1)["ready"], true);
        assert_eq!(q.acquire(1)["ready"], false);
        assert_eq!(q.acquire(1)["ready"], false);
        assert_eq!(q.release(1), 2);
        assert_eq!(q.release(1), Value::Null);
        assert_eq!(q.release(2), 3);
    }
    #[test]
    fn verification_does_not_force_retry_of_a_failed_build() {
        let dir = tempfile::tempdir().unwrap();
        let link = json!({"path":dir.path(),"dir":true,"app":{"build":{"state":"failed"}},"author":{"kind":"worker","id":"a"}});
        let mut w = Links::default();
        let mut job = Links::default();
        let sync = json!({"link":link,"check":true});
        assert_eq!(w.call("watch.sync", sync.clone()).unwrap(), "check");
        let check = w.call("watch.check", Value::Null).unwrap();
        assert_eq!(check["force"], true);
        job.call("init", sync).unwrap();
        job.call("changed", check).unwrap();
        assert_eq!(job.call("settle", Value::Null).unwrap(), true);
        let request = json!({"link":link,"enabled":true,"installMs":300,"buildMs":100});
        assert_eq!(job.call("start", request.clone()).unwrap()["kind"], "tools");
        let failure = job
            .call("advance", json!({"link":link,"reason":"no tools","at":2}))
            .unwrap();
        assert_eq!(failure["kind"], "failed");
        assert_eq!(failure["notify"], false);
        job.call("finish", Value::Null).unwrap();
        let later = w.call("watch.check", Value::Null).unwrap();
        assert_eq!(later["force"], false);
        job.call("changed", later).unwrap();
        assert_eq!(job.call("settle", Value::Null).unwrap(), false);
        fs::write(dir.path().join("index.html"), "fixed").unwrap();
        job.call("changed", Value::Null).unwrap();
        assert_eq!(job.call("settle", Value::Null).unwrap(), true);
        let mut next = request;
        next["link"]["author"]["id"] = json!("b");
        assert_eq!(job.call("live", next).unwrap(), false);
    }
    #[test]
    fn verify_respects_debounce_and_discovered_assets_require_second_read() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("note.md");
        fs::write(&file, "welcome").unwrap();
        let link = json!({"path":file,"status":"ok"});
        let mut w = Links::default();
        let sync = json!({"link":link,"format":"markdown","assets":["index.html","document.md","poster.png"]});
        assert_eq!(w.call("watch.sync", sync).unwrap(), "watch");
        fs::write(&file, "![a](other.png)").unwrap();
        assert_eq!(w.call("watch.verify", Value::Null).unwrap(), true);
        assert_eq!(w.call("watch.schedule", Value::Null).unwrap(), "debounce");
        assert_eq!(w.call("watch.verify", Value::Null).unwrap(), false);
        let read = w.call("watch.check", Value::Null).unwrap();
        assert_eq!(read["kind"], "read");
        let result = w
            .call(
                "watch.loaded",
                json!({"before":read["before"],"files":[file,dir.path().join("other.png")]}),
            )
            .unwrap();
        assert_eq!(result["sig"], "");
        assert_eq!(w.call("watch.commit", result).unwrap(), true);
    }
}
