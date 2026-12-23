//! Capture scheduling, bounds, and persisted images. Slots use a fresh token
//! per card lifetime, so deleting then re-creating a card cannot reuse work.
use serde_json::{Value, json};
use std::collections::{HashSet, VecDeque};
mod browser;
mod cache;

pub struct Renderer {
    max_queue: usize,
    concurrency: usize,
    waiting: VecDeque<u64>,
    running: HashSet<u64>,
    dirty: HashSet<u64>,
    reads: usize,
    closed: bool,
    browser: browser::Browser,
    cache: cache::Cache,
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

impl Renderer {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            max_queue: init["maxQueue"].as_u64().unwrap_or(512) as usize,
            concurrency: init["concurrency"].as_u64().unwrap_or(2) as usize,
            waiting: VecDeque::new(),
            running: HashSet::new(),
            dirty: HashSet::new(),
            reads: 0,
            closed: false,
            browser: browser::Browser::new(&init),
            cache: cache::Cache::new(&init),
        })
    }
    fn enqueue(&mut self, id: u64) -> Value {
        if self.closed {
            return Value::Null;
        }
        if self.running.contains(&id) {
            self.dirty.insert(id);
            return Value::Null;
        }
        if self.waiting.contains(&id) {
            return Value::Null;
        }
        self.waiting.push_back(id);
        if self.waiting.len() > self.max_queue
            && let Some(skipped) = self.waiting.pop_front()
        {
            return json!({"skipped":skipped,"message":format!("The renderer had more than {} cards waiting, so this one was skipped; it renders again on its next change.",self.max_queue)});
        }
        Value::Null
    }
    fn next(&mut self) -> Value {
        if !self.closed
            && self.reads + self.running.len() < self.concurrency
            && let Some(id) = self.waiting.pop_front()
        {
            self.running.insert(id);
            return json!(id);
        }
        Value::Null
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if let Some(op) = action.strip_prefix("cache.") {
            return self.cache.call(op, p);
        }
        if let Some(op) = action.strip_prefix("browser.") {
            return self.browser.call(op, p);
        }
        let id = p.as_u64().unwrap_or_default();
        Ok(match action {
            "enqueue" => self.enqueue(id),
            "dequeue" => {
                self.waiting.retain(|i| *i != id);
                self.dirty.remove(&id);
                Value::Null
            }
            "next" => self.next(),
            "finish" => {
                self.running.remove(&id);
                json!(self.dirty.remove(&id))
            }
            "beginRead" => {
                self.reads += 1;
                Value::Null
            }
            "endRead" => {
                self.reads = self.reads.saturating_sub(1);
                Value::Null
            }
            "idle" => json!(self.running.is_empty() && self.reads == 0 && self.waiting.is_empty()),
            "close" => {
                self.closed = true;
                self.waiting.clear();
                self.dirty.clear();
                Value::Null
            }
            "settle" => {
                let rev = p["rev"].as_i64().ok_or("Invalid capture revision")?;
                let newer_error = p["error"].as_i64().is_some_and(|r| r > rev);
                let stale = p["image"].as_i64().is_some_and(|r| r >= rev);
                json!({"accept":!self.closed&&!stale&&(p["success"]==true||!newer_error),"clearError":!newer_error})
            }
            "tiles" => tiles(&p)?,
            _ => return Err(format!("Unknown renderer action {action}")),
        })
    }
    pub fn call_bytes(
        &mut self,
        action: &str,
        p: Value,
        data: &[u8],
    ) -> Result<(Value, Vec<u8>), String> {
        self.cache.bytes(action, p, data)
    }
}

fn tiles(p: &Value) -> Result<Value, String> {
    let tile = p["tileHeight"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or("Invalid tile height")?;
    let max = p["maxTiles"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or("Invalid tile count")?;
    let cap = tile.checked_mul(max).ok_or("Invalid tile limit")?;
    let scale = p["scale"]
        .as_f64()
        .filter(|n| *n > 0.)
        .ok_or("Invalid capture scale")?;
    let mut bottom = p["height"].as_f64().ok_or("Invalid capture height")?;
    for m in p["marks"].as_array().into_iter().flatten() {
        bottom =
            bottom.max(m["y"].as_f64().unwrap_or_default() + m["h"].as_f64().unwrap_or_default())
    }
    let total = (bottom * scale).ceil() as u64;
    let covered = total.min(cap);
    let count = covered.div_ceil(tile).max(1);
    let mut result =
        json!({"height":bottom.ceil() as u64,"count":count,"covered":covered,"pad":count*tile});
    if total > cap {
        result["capped"] = json!({"capPx":(cap as f64/scale).floor() as u64})
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn busy_slots_coalesce_and_dequeued_work_never_restarts() {
        let mut r = Renderer::new(json!({"concurrency":1,"maxQueue":1})).unwrap();
        r.call("enqueue", json!(1)).unwrap();
        assert_eq!(r.call("next", Value::Null).unwrap(), 1);
        for id in [1, 1, 2, 2] {
            assert!(r.call("enqueue", json!(id)).unwrap().is_null())
        }
        assert_eq!(r.call("enqueue", json!(3)).unwrap()["skipped"], 2);
        assert!(r.call("next", Value::Null).unwrap().is_null());
        r.call("dequeue", json!(1)).unwrap();
        assert_eq!(r.call("finish", json!(1)).unwrap(), false);
        assert_eq!(r.call("next", Value::Null).unwrap(), 3);
        r.call("enqueue", json!(3)).unwrap();
        assert_eq!(r.call("finish", json!(3)).unwrap(), true);
        assert_eq!(
            r.call("settle", json!({"success":true,"rev":4,"image":5}))
                .unwrap()["accept"],
            false
        );
    }
    #[test]
    fn capture_cap_accounts_for_canvas_scale_and_overhanging_marks() {
        let plan=tiles(&json!({"height":100,"marks":[{"y":8000,"h":200}],"tileHeight":1000,"maxTiles":4,"scale":0.5})).unwrap();
        assert_eq!(
            plan,
            json!({"height":8200,"count":4,"pad":4000,"covered":4000,"capped":{"capPx":8000}})
        );
    }
    #[test]
    fn browser_download_failure_waits_before_retrying() {
        let mut r = Renderer::new(json!({})).unwrap();
        r.call("browser.failed",json!({"failure":{"kind":"download-failed","summary":"Offline"},"download":true,"now":5})).unwrap();
        assert_eq!(
            r.call("browser.prepare", json!({"now":600004})).unwrap()["error"],
            "Offline"
        );
        assert_eq!(
            r.call("browser.status", json!({"now":600005})).unwrap()["probe"],
            true
        );
        assert_eq!(
            r.call("browser.status", json!({"now":700005})).unwrap()["probe"],
            false
        );
        assert_eq!(r.call("browser.ready", Value::Null).unwrap(), true);
    }
    #[test]
    fn incomplete_tiles_never_replace_the_last_commit() {
        let mut r = Renderer::new(json!({})).unwrap();
        let root = tempfile::tempdir().unwrap();
        let p = json!({"cacheDir":root.path(),"card":"a","image":{"rev":2,"at":0,"key":{"card":"a","content":1,"state":1,"marks":1,"width":100},"width":100,"height":200,"tileHeight":100}});
        r.call("cache.begin", p.clone()).unwrap();
        r.call_bytes("cache.tile", Value::Null, b"one").unwrap();
        r.call_bytes("cache.tile", Value::Null, b"two").unwrap();
        r.call("cache.commit", Value::Null).unwrap();
        r.call("cache.begin", p.clone()).unwrap();
        r.call_bytes("cache.tile", Value::Null, b"partial").unwrap();
        let (info, data) = r.call_bytes("cache.read", p.clone(), &[]).unwrap();
        assert_eq!(data, b"onetwo");
        assert_eq!(info["sizes"], json!([3, 3]));
        #[cfg(unix)]
        {
            use std::{fs, os::unix::fs::symlink};
            let key = r.call("cache.key", json!("a")).unwrap();
            let dir = root.path().join(text(&key));
            let meta: Value =
                serde_json::from_slice(&fs::read(dir.join("meta.json")).unwrap()).unwrap();
            let first = dir.join(text(&meta["tileFiles"][0]));
            fs::remove_file(&first).unwrap();
            symlink(dir.join("meta.json"), first).unwrap();
            assert!(r.call_bytes("cache.read", p, &[]).unwrap().0.is_null());
        }
    }
}
