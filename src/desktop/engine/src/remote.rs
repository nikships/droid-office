//! Remote office coordination over the existing worker registry and mission
//! delivery queue. The adapter retains live floor, timer and transport handles.
mod inbox;
mod notify;
mod routing;
mod storage;

use crate::{mission::Mission, workers::Workers};
use serde_json::{Value as V, json};
use std::{collections::HashSet, path::Path};
type Res<T> = Result<T, String>;
fn text(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn field<'a>(v: &'a V, k: &str) -> &'a str {
    text(&v[k])
}
fn rows(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn strings(v: &V) -> impl Iterator<Item = &str> {
    rows(v).iter().filter_map(V::as_str)
}
fn select(v: &V, keys: &[&str]) -> V {
    let mut out = json!({});
    for k in keys {
        if let Some(value) = v.get(*k) {
            out[*k] = value.clone()
        }
    }
    out
}
fn id(prefix: &str) -> Res<String> {
    let n = getrandom::u64().map_err(|e| e.to_string())?;
    Ok(format!("{prefix}-{n:016x}"))
}
pub enum Remote {
    Registry(Box<Workers>),
    Office(Box<Mission>),
}
impl Remote {
    pub fn new(init: V) -> Res<Self> {
        if let Some(dir) = init["dataDir"].as_str() {
            let records = storage::load(Path::new(dir))?;
            return Ok(Self::Registry(Box::new(Workers::new(
                json!({"kind":"remote","dataDir":dir,"records":records}),
            )?)));
        }
        Ok(Self::Office(Box::new(Mission::new(
            json!({"kind":"remote"}),
        )?)))
    }
    pub fn call(&mut self, action: &str, p: V) -> Res<V> {
        match self {
            Self::Registry(workers) => storage::call(workers, action, p),
            Self::Office(queue) => match action {
                "floor" | "route" | "combine" | "list" => routing::call(action, &p),
                "inbox" | "scope" | "ackError" | "instructions" => inbox::call(queue, action, p),
                "batch" | "notify" | "item" | "test" | "message" | "receipt" => {
                    notify::call(queue, action, p)
                }
                _ => queue.call(action, p),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn malformed_sidecar_never_replaces_a_registry() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("remote-workers.json");
        std::fs::write(&main, "[]").unwrap();
        std::fs::write(
            dir.path().join("remote-grok-bots.json"),
            r#"{"id":{"webhookToken":false}}"#,
        )
        .unwrap();
        assert!(Remote::new(json!({"dataDir":dir.path()})).is_err());
        assert_eq!(std::fs::read_to_string(main).unwrap(), "[]");
    }
    #[test]
    fn foreign_delivery_cannot_read_or_acknowledge_other_teams() {
        let mut r = Remote::new(V::Null).unwrap();
        let id = r
            .call("batch", json!({"lead":"a","ids":["team:alpha:10"]}))
            .unwrap();
        let p = json!({"lead":"b","delivery":id,"ack":["team:alpha:10"],"floors":["alpha"]});
        assert!(r.call("ackError", p.clone()).unwrap().is_string());
        let scope = r.call("scope", p).unwrap();
        assert_eq!(scope["only"], json!([]));
        assert_eq!(scope["teams"]["alpha"]["heard"], json!([]));
        assert_eq!(scope["ignoredAck"], json!(["team:alpha:10"]));
    }
    #[test]
    fn cross_floor_watch_requires_unique_worker_and_excludes_the_caller() {
        let mut r = Remote::new(V::Null).unwrap();
        let result=r.call("route",json!({"lead":"a","args":{"action":"watch","workers":["a","Byte","beta1","beta1"]},
            "floors":[{"id":"alpha","workers":[{"id":"a","name":"Caller"},{"id":"alpha1","name":"Byte"}]},{"id":"beta","workers":[{"id":"beta1","name":"Byte 🐚"}]}]})).unwrap();
        let calls = rows(&result["calls"]);
        assert_eq!(calls.len(), 3);
        assert!(calls[0]["failed"]["error"].is_string());
        assert!(calls[1]["failed"]["error"].is_string());
        assert_eq!(calls[2]["floor"], "beta");
    }
}
