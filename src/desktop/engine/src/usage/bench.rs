//! Artificial Analysis credentials, cache and model-family identity. A read
//! token prevents an obsolete HTTP response from undoing a disconnect. The
//! transport only receives the key on the private begin read path.
mod names;
use super::*;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
const SAVE_ERROR: &str = "Could not save the Artificial Analysis settings to disk.";
const CHANGED: &str = "The Artificial Analysis connection changed while the key was being checked; nothing was saved.";
const HOUR: i64 = 3_600_000;
fn valid_key(k: &str) -> bool {
    (8..=256).contains(&k.len()) && k.bytes().all(|c| c.is_ascii_graphic())
}
fn valid_model(m: &Value) -> bool {
    !text(m, "name").trim().is_empty()
        && !list(&m["variants"]).is_empty()
        && list(&m["variants"]).iter().all(|v| {
            v.get("effort")
                .is_none_or(|s| names::effort(s.as_str().unwrap_or_default()))
                && [
                    "intelligence",
                    "engineering",
                    "tokensPerSecond",
                    "costPerTask",
                ]
                .iter()
                .all(|k| v.get(k).is_some_and(|s| s.is_null() || s.is_number()))
        })
}
fn clean(raw: &Value) -> Value {
    let key = text(raw, "apiKey").trim();
    if !valid_key(key) {
        return json!({});
    }
    let mut disk = json!({"apiKey":key});
    for k in ["at", "fetchedAt"] {
        if raw[k].is_number() {
            disk[k] = raw[k].clone();
        }
    }
    if raw["by"].is_string() {
        disk["by"] = raw["by"].clone();
    }
    if !text(raw, "error").is_empty() {
        disk["error"] = json!(text(raw, "error").replace(key, "…"));
    }
    let mut models = vec![];
    for m in list(&raw["models"]).iter().filter(|m| valid_model(m)) {
        // Whitelist fields, including when loading an older local cache.
        let mut variants = vec![];
        for v in list(&m["variants"]) {
            let mut clean = json!({});
            for k in [
                "effort",
                "intelligence",
                "engineering",
                "tokensPerSecond",
                "costPerTask",
            ] {
                if let Some(x) = v.get(k) {
                    clean[k] = x.clone();
                }
            }
            variants.push(clean);
        }
        models.push(json!({"name":m["name"],"variants":variants}));
    }
    disk["models"] = Value::Array(models);
    if let Some(aliases) = raw["aliases"].as_object() {
        for (k, v) in aliases {
            if v["families"].is_string()
                && v.get("family")
                    .is_some_and(|s| s.is_null() || s.as_str().is_some_and(|s| !s.is_empty()))
            {
                disk["aliases"][k] = json!({"families":v["families"],"family":v["family"]});
            }
        }
    }
    disk
}
fn group(rows: &[Value], models: &mut Vec<Value>) {
    for row in rows {
        let (base, word) = names::split(text(row, "name"));
        if base.is_empty() {
            continue;
        }
        let evals = &row["evaluations"];
        let num = |v: &Value| {
            if v.is_number() {
                v.clone()
            } else {
                Value::Null
            }
        };
        let mut v = json!({
          "intelligence":num(&evals["artificial_analysis_intelligence_index"]),
          "engineering":num(&evals["artificial_analysis_engineering_index"]),
          "costPerTask":num(&row["artificial_analysis_intelligence_index_cost"]["cost_per_task"]["total_cost"]),
          "tokensPerSecond":num(&row["performance_v3"]["mean_output_tokens_per_second"])
        });
        if v["intelligence"].is_null() && v["engineering"].is_null() {
            continue;
        }
        if let Some(e) = word {
            v["effort"] = json!(e);
        }
        if let Some(m) = models.iter_mut().find(|m| m["name"] == base) {
            if let Some(variants) = m["variants"].as_array_mut()
                && !variants.iter().any(|prior| prior["effort"] == v["effort"])
            {
                variants.push(v);
            }
        } else {
            models.push(json!({"name":base,"variants":[v]}));
        }
    }
}
struct Read {
    key: String,
    by: Option<String>,
    models: Vec<Value>,
    page: u32,
}
#[derive(Default)]
pub(super) struct Bench {
    file: Option<PathBuf>,
    disk: Value,
    generation: u64,
    read: Option<Read>,
    index: Vec<String>,
    fingerprint: String,
    asked: HashMap<String, i64>,
    tried: Option<i64>,
}
impl Bench {
    pub(super) fn new(path: Option<&str>) -> Self {
        let Some(file) = path.map(PathBuf::from) else {
            return Self::default();
        };
        let disk = clean(&read(&file));
        let mut bench = Self {
            file: Some(file),
            disk,
            ..Default::default()
        };
        bench.index();
        bench
    }
    fn models(&self) -> &[Value] {
        list(&self.disk["models"])
    }
    fn index(&mut self) {
        self.index = self
            .models()
            .iter()
            .map(|m| names::keys(text(m, "name")).0)
            .collect();
        let mut names = self
            .models()
            .iter()
            .map(|m| text(m, "name"))
            .collect::<Vec<_>>();
        names.sort_unstable_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
        self.fingerprint = format!("{:x}", Sha256::digest(names.join("\n")))[..16].into();
    }
    fn commit(&mut self, next: Value) -> bool {
        if !self
            .file
            .as_ref()
            .is_some_and(|path| save(path, &next).is_ok())
        {
            return false;
        }
        self.disk = next;
        self.index();
        true
    }
    fn persist(&self) {
        if let Some(path) = &self.file {
            let _ = save(path, &self.disk);
        }
    }
    fn state(&self, checking: bool) -> Value {
        let key = text(&self.disk, "apiKey");
        if key.is_empty() {
            return json!({"connected":false,"models":0});
        }
        let mut state = json!({"connected":true,"fingerprint":&key[key.len()-4..],"models":self.models().len()});
        for k in ["at", "fetchedAt", "error"] {
            if let Some(v) = self.disk.get(k) {
                state[k] = v.clone();
            }
        }
        if checking {
            state["checking"] = json!(true);
        }
        state
    }
    fn start(&mut self, p: &Value, at: i64) -> Value {
        let (key, by) = if p["connect"] == true {
            let key = text(p, "key").trim();
            if !valid_key(key) {
                return json!({"error":"Enter a valid Artificial Analysis API key."});
            }
            (key.to_owned(), Some(text(p, "by").to_owned()))
        } else {
            let key = text(&self.disk, "apiKey");
            if key.is_empty() {
                return json!({"error":"Connect an Artificial Analysis API key first."});
            }
            self.tried = Some(at);
            (key.to_owned(), None)
        };
        self.generation += 1;
        self.read = Some(Read {
            key: key.clone(),
            by,
            models: vec![],
            page: 1,
        });
        json!({"gen":self.generation,"key":key})
    }
    fn page(&mut self, p: &Value, at: i64) -> Value {
        if p["gen"] != self.generation {
            return if p["connect"] == true {
                json!({"error":CHANGED})
            } else {
                json!({})
            };
        }
        let Some(mut pending) = self.read.take() else {
            return json!({});
        };
        let body = &p["body"];
        let mut error = String::new();
        if let Some(e) = p["error"].as_str() {
            error = e.replace(&pending.key, "…");
        } else if let Some(data) = body["data"].as_array() {
            group(data, &mut pending.models);
            if body["pagination"]["has_more"] == true && pending.page < 10 {
                pending.page += 1;
                let page = pending.page;
                self.read = Some(pending);
                return json!({"page":page});
            }
            if pending.models.is_empty() {
                error = "Artificial Analysis listed no benchmarked models.".into();
            }
        } else {
            error = "Artificial Analysis sent no model list.".into();
        }
        if !error.is_empty() {
            if pending.by.is_none() {
                self.disk["error"] = json!(error);
                self.persist();
            }
            return json!({"error":error});
        }
        let refresh = pending.by.is_none();
        let mut next = if let Some(by) = pending.by {
            json!({"apiKey":pending.key,"at":at,"by":by})
        } else {
            self.disk.clone()
        };
        next["models"] = Value::Array(pending.models);
        next["fetchedAt"] = json!(at);
        next.as_object_mut().unwrap().remove("error");
        if !self.commit(next) {
            if refresh {
                self.disk["error"] = json!(SAVE_ERROR);
            }
            return json!({"error":SAVE_ERROR});
        }
        self.generation += 1;
        let stale = self.disk["aliases"]
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(_, v)| v["families"] != self.fingerprint)
            .map(|(name, _)| name)
            .collect::<Vec<_>>();
        json!({"ask":stale})
    }
    fn lookup(&self, name: &str, at: i64) -> Value {
        if self.models().is_empty() {
            return json!({});
        }
        if let Some(i) = names::lookup(name, &self.index) {
            return json!({"model":self.models()[i]});
        }
        let alias = &self.disk["aliases"][name];
        if alias["families"] == self.fingerprint {
            return json!({"model":self.models().iter().find(|m|m["name"]==alias["family"])});
        }
        json!({"ask":self.asked.get(name).is_none_or(|t|at.saturating_sub(*t)>=HOUR)})
    }
    fn accept(&mut self, p: &Value) {
        if p["gen"] != self.generation || self.models().is_empty() {
            return;
        }
        let options = names::options(self.models());
        let mut aliases = self.disk["aliases"]
            .as_object()
            .cloned()
            .unwrap_or_default();
        for (i, name) in list(&p["names"]).iter().enumerate() {
            let Some(name) = name.as_str() else { continue };
            let answer = &p["answers"][format!("m{i}")];
            if answer["type"] != "choice" {
                continue;
            }
            let choice = text(answer, "choice");
            let confidence = answer["probabilities"][choice]
                .as_f64()
                .or_else(|| answer["confidence"].as_f64())
                .unwrap_or_default();
            let family = options
                .get(choice)
                .and_then(Value::as_str)
                .filter(|s| confidence >= 0.8 && names::same_version(name, s));
            aliases.shift_remove(name);
            aliases.insert(
                name.into(),
                json!({"family":family,"families":self.fingerprint}),
            );
        }
        while aliases.len() > 200 {
            if let Some(first) = aliases.keys().next().cloned() {
                aliases.shift_remove(&first);
            }
        }
        self.disk["aliases"] = Value::Object(aliases);
        self.persist();
    }
    pub(super) fn call(&mut self, action: &str, p: &Value, at: i64) -> Result<Value, String> {
        Ok(match action {
            "bench.valid" => json!(valid_key(text(p, "key").trim())),
            "bench.group" => {
                let mut into = list(&p["into"]).to_vec();
                group(list(&p["rows"]), &mut into);
                Value::Array(into)
            }
            "bench.options" => Value::Object(names::options(list(&p["models"]))),
            "bench.state" => self.state(p["checking"] == true),
            "bench.begin" => self.start(p, at),
            "bench.page" => self.page(p, at),
            "bench.disconnect" => {
                self.generation += 1;
                self.read = None;
                json!((!self.commit(json!({}))).then_some(SAVE_ERROR))
            }
            "bench.due" => json!(
                self.disk["apiKey"].is_string()
                    && self.disk["fetchedAt"]
                        .as_i64()
                        .is_none_or(|t| at.saturating_sub(t) >= 24 * HOUR)
                    && self.tried.is_none_or(|t| at.saturating_sub(t) >= HOUR)
            ),
            "bench.lookup" => self.lookup(text(p, "name"), at),
            "bench.ask" => {
                for n in list(&p["names"]).iter().filter_map(Value::as_str) {
                    self.asked.insert(n.into(), at);
                }
                json!({"gen":self.generation,"options":names::options(self.models())})
            }
            "bench.answers" => {
                self.accept(p);
                Value::Null
            }
            _ => return Err("Unknown benchmark operation".into()),
        })
    }
}
