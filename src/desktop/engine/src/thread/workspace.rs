//! Retain only already-vetted file projections. Repeat the workspace path
//! checks on every request before accepting a cached entry.
use super::*;
use crate::building::workspace;

#[derive(Default)]
pub(super) struct Cache {
    anchors: VecDeque<(String, String, Value)>,
    bytes: usize,
    listings: VecDeque<(String, i64, Value)>,
}
impl Cache {
    pub(super) fn call(&mut self, action: &str, p: Value) -> Reply {
        if action == "ws.texts" {
            let entries = workspace::call("ws.anchors", &p)?;
            let mut stamps = Vec::new();
            let mut texts = serde_json::Map::new();
            for entry in list(&entries) {
                let path = text(entry, "path");
                let real = text(entry, "real");
                let stamp = text(entry, "stamp");
                stamps.push(format!("{path}@{stamp}"));
                let value = if let Some((_, _, value)) = self
                    .anchors
                    .iter()
                    .find(|(file, s, _)| file == real && s == stamp)
                {
                    value.clone()
                } else {
                    let value = workspace::call("ws.anchor", &json!({"cwd":p["cwd"],"path":path}))?;
                    let bytes = |v: &Value| v.as_str().map_or(0, str::len);
                    if let Some(index) = self.anchors.iter().position(|(file, _, _)| file == real)
                        && let Some((_, _, old)) = self.anchors.remove(index)
                    {
                        self.bytes -= bytes(&old)
                    }
                    self.bytes += bytes(&value);
                    self.anchors
                        .push_back((real.into(), stamp.into(), value.clone()));
                    while self.bytes > 32 * 1024 * 1024 || self.anchors.len() > 256 {
                        if let Some((_, _, old)) = self.anchors.pop_front() {
                            self.bytes -= bytes(&old)
                        }
                    }
                    value
                };
                if value.is_string() {
                    texts.insert(path.into(), value);
                }
            }
            stamps.sort_unstable();
            return Ok(json!({"key":stamps.join("|"),"texts":texts}));
        }
        let cwd = text(&p, "cwd");
        let now = p["now"].as_i64().unwrap_or_default();
        let ttl = p["ttl"].as_i64().unwrap_or(5000);
        if let Some((_, _, entry)) = self
            .listings
            .iter()
            .find(|(dir, at, _)| cwd == dir && now.saturating_sub(*at) < ttl)
        {
            return workspace::call("ws.rank", &json!({"entry":entry,"query":p["query"]}));
        }
        if p["needOverride"] == true {
            return Ok(Value::Null);
        }
        let entry = workspace::call("ws.scan", &p)?;
        self.listings.retain(|(dir, _, _)| dir != cwd);
        if self.listings.len() >= 64 {
            self.listings.pop_front();
        }
        let result = workspace::call("ws.rank", &json!({"entry":entry,"query":p["query"]}))?;
        self.listings.push_back((cwd.into(), now, entry));
        Ok(result)
    }
}
