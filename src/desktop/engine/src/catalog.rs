//! Project Factory's settings and SDK discoveries onto the public model and
//! command schemas. Never forward an entire settings row or a custom API key.
use regex::Regex;
use serde_json::{Value, json};
use std::{
    collections::{HashSet, VecDeque},
    fs, io,
    path::{Path, PathBuf},
    sync::LazyLock,
    time::SystemTime,
};

pub(crate) fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
pub(crate) fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}
pub(crate) fn short(s: &str, max: usize) -> &str {
    let mut n = 0;
    for (i, c) in s.char_indices() {
        n += c.len_utf16();
        if n > max {
            return &s[..i];
        }
    }
    s
}
pub(crate) fn plain(s: &Value, max: usize) -> Option<String> {
    static SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{Cc}\p{Cf}\s]+").unwrap());
    let s = SPACE.replace_all(s.as_str()?, " ");
    (!s.trim().is_empty()).then(|| short(s.trim(), max).to_string())
}
pub(crate) fn model_id(value: &Value) -> Option<&str> {
    static INVALID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{Cc}\p{Cf}\s]").unwrap());
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.encode_utf16().count() <= 256 && !INVALID.is_match(s))
}
pub(crate) fn effort(v: &Value) -> bool {
    matches!(text(v), "low" | "medium" | "high" | "xhigh" | "max")
}
fn choices(items: &Value, labels: bool) -> Value {
    let mut seen = HashSet::new();
    json!(
        list(items)
            .iter()
            .filter(
                |v| (effort(v) || (labels && matches!(text(v), "off" | "none" | "minimal")))
                    && seen.insert(text(v))
            )
            .collect::<Vec<_>>()
    )
}
fn row(id: &str, raw: &Value, custom: bool, local: bool) -> Value {
    let name = text(&raw["displayName"]).trim();
    let mut out = json!({"id":id,"displayName":if name.is_empty(){id}else{short(name,120)}});
    if custom {
        out["custom"] = true.into();
    }
    if effort(&raw["defaultReasoningEffort"]) {
        out["defaultReasoningEffort"] = raw["defaultReasoningEffort"].clone();
    } else if local && effort(&raw["reasoningEffort"]) {
        out["defaultReasoningEffort"] = raw["reasoningEffort"].clone();
    }
    let all = &raw["supportedReasoningEfforts"];
    if all.is_array() {
        out["supportedReasoningEfforts"] = choices(all, false);
        if !local {
            out["labelReasoningEfforts"] = choices(all, true);
        }
    }
    if local {
        return out;
    }
    if raw["disabled"] == true {
        out["disabled"] = true.into();
        if let Some(reason) = plain(&raw["disabledReason"], 200) {
            out["disabledReason"] = reason.into();
        }
    }
    if !custom && (raw["legacy"] == true || raw["deprecated"] == true) {
        out["legacy"] = true.into();
    }
    if let Some(provider) = plain(&raw["modelProvider"], 40) {
        out["provider"] = provider.into();
    }
    if raw["tokenMultiplier"]
        .as_f64()
        .is_some_and(|n| (0.0..=1000.0).contains(&n))
    {
        out["tokenMultiplier"] = raw["tokenMultiplier"].clone();
    }
    if raw["noImageSupport"] == true {
        out["noImages"] = true.into();
    }
    if let Some(promo) = plain(&raw["promoLabel"], 80) {
        out["promo"] = promo.into();
    }
    out
}
fn models(raw: &Value, disabled: bool) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for r in list(raw) {
        if r["disabled"] == true && !disabled {
            continue;
        }
        if let Some(id) = model_id(&r["id"]).filter(|id| seen.insert(*id)) {
            result.push(row(id, r, r["isCustom"] == true, false));
        }
    }
    result.sort_by_key(|r| {
        if r["custom"] == true {
            0
        } else if r["legacy"] == true {
            2
        } else {
            1
        }
    });
    result
}

fn settings(raw: &Value) -> Value {
    let mut seen = HashSet::new();
    let mut models = Vec::new();
    for r in list(&raw["customModels"]) {
        if let Some(id) = model_id(&r["id"]).filter(|id| seen.insert(*id)) {
            models.push(row(id, r, true, true));
        }
    }
    let mut out = json!({});
    let defaults = &raw["sessionDefaultSettings"];
    if let Some(id) =
        model_id(&defaults["model"]).filter(|id| !id.starts_with("custom:") || seen.contains(id))
    {
        out["defaultModel"] = id.into();
        if seen.insert(id) {
            models.push(row(id, &Value::Null, false, true));
        }
    }
    if effort(&defaults["reasoningEffort"]) {
        out["defaultReasoningEffort"] = defaults["reasoningEffort"].clone();
    }
    for fav in list(&raw["modelFavorites"]) {
        if let Some(id) = model_id(fav).filter(|id| !id.starts_with("custom:") && seen.insert(*id))
        {
            models.push(row(id, &Value::Null, false, true));
        }
    }
    out["models"] = Value::Array(models);
    out
}
fn merge(settings: &Value, raw: &Value) -> Value {
    let current = models(raw, false);
    let available: HashSet<&str> = current.iter().map(|r| text(&r["id"])).collect();
    let disabled: Vec<_> = models(raw, true)
        .into_iter()
        .filter(|r| r["disabled"] == true && !available.contains(text(&r["id"])))
        .collect();
    if current.is_empty() && disabled.is_empty() {
        return settings.clone();
    }
    let mut out = json!({});
    if available.contains(text(&settings["defaultModel"])) {
        out["defaultModel"] = settings["defaultModel"].clone();
    }
    if let Some(e) = settings.get("defaultReasoningEffort") {
        out["defaultReasoningEffort"] = e.clone();
    }
    if !disabled.is_empty() {
        out["disabledModels"] = Value::Array(disabled);
    }
    out["models"] = Value::Array(current);
    out
}
fn commands(p: &Value) -> Value {
    static NAME: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$").unwrap());
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for (key, source) in [("commands", "command"), ("skills", "skill")] {
        for entry in list(&p[key][key]) {
            if result.len() == 500 {
                break;
            }
            if source == "skill" && (entry["enabled"] == false || entry["userInvocable"] == false) {
                continue;
            }
            let name = text(&entry["name"]).trim();
            if !NAME.is_match(name) || !seen.insert(name.to_ascii_lowercase()) {
                continue;
            }
            let line = |key: &str, max| {
                short(
                    text(&entry[key])
                        .split('\n')
                        .next()
                        .unwrap_or_default()
                        .trim(),
                    max,
                )
            };
            let mut command =
                json!({"name":name,"description":line("description",300),"source":source});
            let hint = line("argumentHint", 80);
            if !hint.is_empty() {
                command["argumentHint"] = hint.into();
            }
            result.push(command);
        }
    }
    Value::Array(result)
}

pub(crate) fn read(path: &Path) -> Value {
    fs::File::open(path)
        .ok()
        .and_then(|f| serde_json::from_reader(io::BufReader::new(f)).ok())
        .unwrap_or_default()
}
pub(crate) fn save(path: &Path, value: &Value) -> io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
    use io::Write;
    let mut writer = io::BufWriter::new(&mut file);
    serde_json::to_writer_pretty(&mut writer, value)?;
    writer.flush()?;
    drop(writer);
    file.persist(path)?;
    Ok(())
}
// The Rust caller owns the CLI and folder selection. The only payload
// returned to dashboard code is a whitelisted projection, never raw SDK rows.
struct Bridge {
    node: PathBuf,
    entry: PathBuf,
    data_dir: PathBuf,
}
impl Bridge {
    fn query(&self, p: &Value) -> Result<Value, String> {
        use crate::factory_sdk::{FactorySdk, Frame, Operation};
        use std::time::Duration;
        let lists = match text(&p["kind"]) {
            "models" => json!(["models"]),
            "commands" => json!(["commands", "skills"]),
            _ => return Err("Unknown discovery request".into()),
        };
        let droid = Path::new(text(&p["command"]));
        let cwd = Path::new(text(&p["cwd"]));
        if !droid.is_absolute() || !cwd.is_absolute() {
            return Err("Droid discovery needs a resolved path".into());
        }
        let mut sdk = FactorySdk::start(&self.node, &self.entry, &self.data_dir, droid, None)
            .map_err(|_| "Could not start Factory discovery")?;
        let request = sdk
            .request(Operation::Discover, json!({"cwd":cwd,"lists":lists}))
            .map_err(|_| "Could not send discovery request")?;
        let reply = sdk
            .receive(Duration::from_secs(25))
            .map_err(|_| "Factory discovery disconnected")?;
        let Some(Frame::Reply {
            id,
            result: Ok(rows),
        }) = reply
        else {
            return Err("Factory discovery failed".into());
        };
        if id != request || !rows.is_array() {
            return Err("Invalid Factory discovery reply".into());
        }
        if p["kind"] == "models" {
            if !rows[0]["models"].is_array() {
                return Err("Droid refused to list models".into());
            }
            return Ok(merge(&p["settings"], &rows[0]["models"]));
        }
        if rows[0].is_null() && rows[1].is_null() {
            return Err("Droid refused to list commands".into());
        }
        Ok(commands(&json!({"commands":rows[0],"skills":rows[1]})))
    }
}
const MAX_HIDDEN: usize = 2000;
#[derive(PartialEq)]
struct Stamp {
    path: PathBuf,
    len: u64,
    modified: SystemTime,
    #[cfg(unix)]
    inode: u64,
}
fn stamp(path: &Path) -> Option<Stamp> {
    let meta = fs::metadata(path).ok()?;
    Some(Stamp {
        path: path.to_owned(),
        len: meta.len(),
        modified: meta.modified().ok()?,
        #[cfg(unix)]
        inode: std::os::unix::fs::MetadataExt::ino(&meta),
    })
}
#[derive(Default)]
pub struct Catalog {
    cache: VecDeque<(Stamp, Value)>,
    hidden: Vec<String>,
    native: bool,
    file: PathBuf,
    agent: Value,
    bridge: Option<Bridge>,
}
fn valid_choice(choice: &Value) -> Option<&'static str> {
    if choice.get("model").is_some_and(|v| model_id(v).is_none()) {
        Some("Invalid Droid model (expected a model id without whitespace)")
    } else if choice.get("effort").is_some_and(|v| !effort(v)) {
        Some("Invalid effort (expected low, medium, high, xhigh or max)")
    } else {
        None
    }
}
impl Catalog {
    pub fn new(init: Value) -> Result<Self, String> {
        let mut out = Self::default();
        if let Some(dir) = init["dataDir"].as_str() {
            if let (Some(node), Some(entry)) = (init["node"].as_str(), init["entry"].as_str()) {
                out.bridge = Some(Bridge {
                    node: node.into(),
                    entry: entry.into(),
                    data_dir: dir.into(),
                });
                return Ok(out);
            }
            match text(&init["kind"]) {
                "hidden" => {
                    out.file = Path::new(dir).join("hidden-models.json");
                    let r = read(&out.file);
                    out.native = r["hideNative"] == true;
                    let mut seen = HashSet::new();
                    out.hidden = list(if r.is_array() { &r } else { &r["ids"] })
                        .iter()
                        .filter_map(model_id)
                        .filter(|s| seen.insert(*s))
                        .take(MAX_HIDDEN)
                        .map(String::from)
                        .collect();
                }
                "prompts" => {
                    out.file = Path::new(dir).join("prompts.json");
                    let r = read(&out.file);
                    let a = &r["agent"];
                    if a.is_object() {
                        let mut next = json!({"by":a["by"].as_str().unwrap_or("someone"),"at":a["at"].as_number().cloned().unwrap_or_else(||0.into())});
                        if a["model"].is_string() {
                            next["model"] = a["model"].clone();
                        }
                        if effort(&a["effort"]) {
                            next["effort"] = a["effort"].clone();
                        }
                        if valid_choice(&next).is_none() {
                            out.agent = next;
                        }
                    }
                    if r["custom"].as_object().is_some_and(|m| !m.is_empty()) {
                        let _ = save(&out.file, &out.state());
                    }
                }
                _ => return Err("Unknown catalog store".into()),
            }
        }
        Ok(out)
    }
    fn state(&self) -> Value {
        let mut state = json!({"custom":{}});
        if !self.agent.is_null() {
            state["agent"] = self.agent.clone();
        }
        state
    }
    fn load(&mut self, p: &Value) -> Value {
        let path = Path::new(text(&p["path"]));
        let Some(key) = stamp(path) else {
            self.cache.retain(|(s, _)| s.path != path);
            return json!({"models":[]});
        };
        if p["refresh"] != true
            && let Some((_, value)) = self.cache.iter().find(|(s, _)| *s == key)
        {
            return value.clone();
        }
        self.cache.retain(|(s, _)| s.path != path);
        let raw = read(path);
        let projected = settings(&raw);
        if raw.is_object() {
            if self.cache.len() >= 16 {
                self.cache.pop_front();
            }
            self.cache.push_back((key, projected.clone()));
        }
        projected
    }
    fn hide(&mut self, p: &Value, native: bool) -> Value {
        let id = &p["id"];
        let mut ids = self.hidden.clone();
        let mut hide_native = self.native;
        let invalid = "Choose a valid model and whether to hide it.";
        let Some(hidden) = p["hidden"].as_bool() else {
            return json!(if native {
                "Choose whether to hide native Factory models."
            } else {
                invalid
            });
        };
        if native {
            hide_native = hidden;
        } else if id.is_null() && !hidden && p.get("id").is_some() {
            ids.clear();
            hide_native = false;
        } else if let Some(model) = model_id(id) {
            if !hidden {
                ids.retain(|s| s != model);
            } else if !ids.iter().any(|s| s == model) {
                ids.push(model.to_owned());
            }
        } else {
            return json!(invalid);
        }
        if ids.len() > MAX_HIDDEN {
            return json!("At most 2000 models can be hidden.");
        }
        let payload = if hide_native {
            json!({"ids":ids,"hideNative":true})
        } else {
            json!(ids)
        };
        if save(&self.file, &payload).is_err() {
            return json!("Could not save hidden models. Your previous choices are unchanged.");
        }
        self.hidden = ids;
        self.native = hide_native;
        Value::Null
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            "discover" => return self.bridge.as_ref().ok_or("No Factory bridge")?.query(&p),
            "sessionModel" => crate::thread::history::model::project(&p).unwrap_or_default(),
            "valid" => json!(model_id(&p).is_some()),
            "commands" => commands(&p),
            "models" => json!(models(&p["list"], p["includeDisabled"] == true)),
            "merge" => merge(&p["settings"], &p["list"]),
            "settings" => self.load(&p),
            "hidden" => json!(self.hidden),
            "native" => self.native.into(),
            "hide" | "hideNative" => self.hide(&p, action == "hideNative"),
            "state" => self.state(),
            "setAgent" => {
                let choice = &p["choice"];
                if let Some(problem) = valid_choice(choice) {
                    return Ok(json!(problem));
                }
                self.agent = Value::Null;
                if !choice.is_null() {
                    self.agent = json!({"by":p["by"],"at":p["at"]});
                    for k in ["model", "effort"] {
                        if let Some(v) = choice.get(k) {
                            self.agent[k] = v.clone();
                        }
                    }
                }
                let _ = save(&self.file, &self.state());
                Value::Null
            }
            _ => return Err("Unknown catalog action".into()),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credentials_never_leave_the_settings_reader() {
        let raw = json!({"customModels":[{"id":"custom:x","apiKey":"private","displayName":"x"}],"modelFavorites":["custom:removed"]});
        assert_eq!(
            settings(&raw),
            json!({"models":[{"id":"custom:x","displayName":"x","custom":true}]})
        );
    }
    #[test]
    fn disabled_duplicate_cannot_shadow_a_live_model() {
        let merged = merge(
            &json!({"defaultModel":"a"}),
            &json!([{"id":"a","disabled":true},{"id":"a"},{"id":"b","disabled":true}]),
        );
        assert_eq!(merged["defaultModel"], "a");
        assert_eq!(list(&merged["disabledModels"]).len(), 1);
    }
    #[test]
    fn failed_hide_does_not_update_live_state() {
        let temp = tempfile::tempdir().unwrap();
        let mut c =
            Catalog::new(json!({"kind":"hidden","dataDir":temp.path().join("missing")})).unwrap();
        assert!(c.hide(&json!({"id":"a","hidden":true}), false).is_string());
        assert!(c.hidden.is_empty());
    }
}
