//! Voice configuration, call state and isolated audio operations.
//! Shipping profiles are supplied by the application so browser and host use
//! the same defaults. Keys are persisted separately from the public snapshot.
mod job;
pub use job::Job;
mod media;
pub use media::Media;
mod playback;
mod providers;
mod rewrite;
mod transcript;
use regex::Regex;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::LazyLock,
};

type Reply = Result<Value, String>;
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn short(value: &Value, max: usize) -> Option<&str> {
    value
        .as_str()
        .filter(|s| s.encode_utf16().count() <= max)
        .map(str::trim)
}
fn id(s: &str) -> bool {
    s.len() <= 64
        && s.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn model(v: &Value) -> Option<&str> {
    static MODEL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("^[a-zA-Z0-9][a-zA-Z0-9:/._-]{0,160}$").unwrap());
    short(v, 161).filter(|s| MODEL.is_match(s))
}
fn profile(v: &Value) -> Option<Value> {
    static CONTROL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{Cc}\p{Cf}]").unwrap());
    let name = short(&v["name"], 100)?;
    let voice = short(&v["voice"], 512)?;
    let personality = short(&v["personality"], 4000)?;
    let notes = short(&v["providerNotes"], 8000)?;
    if !id(text(v, "id"))
        || !id(text(v, "provider"))
        || name.is_empty()
        || voice.is_empty()
        || CONTROL.is_match(voice)
        || personality.is_empty()
    {
        return None;
    }
    Some(
        json!({"id":v["id"],"provider":v["provider"],"name":name,"voice":voice,"personality":personality,"providerNotes":notes}),
    )
}

#[derive(Default)]
pub struct Voice {
    profiles: Value,
    defaults: Value,
    settings: Value,
    file: PathBuf,
    key: Option<String>,
    transcript: transcript::Cursor,
    playback: playback::Playback,
}
impl Voice {
    pub fn new(p: Value) -> Result<Self, String> {
        let mut service = Self {
            profiles: p["profiles"].clone(),
            defaults: p["defaults"].clone(),
            settings: p["defaults"].clone(),
            ..Self::default()
        };
        if let Some(file) = p["file"].as_str() {
            service.file = file.into();
            if let Ok(data) = fs::read(file)
                && let Ok(saved) = serde_json::from_slice::<Value>(&data)
            {
                if let Ok(settings) = service.merge(&saved) {
                    service.settings = settings;
                }
                service.key = short(&saved["rewriteKey"], 1024)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
            }
        }
        Ok(service)
    }
    fn find<'a>(&'a self, settings: &'a Value, requested: &Value) -> Option<&'a Value> {
        list(&self.profiles)
            .iter()
            .chain(list(&settings["customProfiles"]))
            .find(|item| item["id"] == *requested)
    }
    fn merge(&self, p: &Value) -> Reply {
        if !p.is_object() {
            return Err("Send a voice settings object.".into());
        }
        let mut next = self.settings.clone();
        if let Some(custom) = p.get("customProfiles") {
            let Some(profiles) = custom.as_array().filter(|a| a.len() <= 50) else {
                return Err("Choose up to 50 custom voice profiles.".into());
            };
            next["customProfiles"] = json!([]);
            for item in profiles {
                let Some(item) = profile(item).filter(|v| self.find(&next, &v["id"]).is_none())
                else {
                    return Err("Each custom profile needs a unique id, name, provider, voice, and personality.".into());
                };
                next["customProfiles"].as_array_mut().unwrap().push(item);
            }
        }
        if let Some(v) = p.get("rewriteModel") {
            next["rewriteModel"] = json!(model(v).ok_or("Enter a text model identifier.")?);
        }
        if let Some(v) = p.get("profileId") {
            if self.find(&next, v).is_none() {
                return Err("Choose an existing voice profile.".into());
            }
            next["profileId"] = v.clone();
        } else if self.find(&next, &next["profileId"]).is_none() {
            next["profileId"] = self.defaults["profileId"].clone();
        }
        Ok(next)
    }
    fn save(&mut self, p: &Value) -> Result<(), String> {
        let settings = self.merge(p)?;
        let key = if let Some(k) = p.get("rewriteKey") {
            let k = short(k, 1024)
                .filter(|s| s.bytes().all(|b| b.is_ascii_graphic()))
                .ok_or("Enter a valid OpenRouter API key or clear it.")?;
            (!k.is_empty()).then(|| k.to_string())
        } else {
            self.key.clone()
        };
        let mut stored = settings.clone();
        if key.is_some() {
            stored["rewriteKey"] = json!(key);
        }
        let write = || -> std::io::Result<()> {
            let dir = self.file.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
            fs::create_dir_all(dir)?;
            let mut temp = tempfile::NamedTempFile::new_in(dir)?;
            serde_json::to_writer_pretty(&mut temp, &stored)?;
            writeln!(temp)?;
            temp.persist(&self.file)?;
            Ok(())
        };
        write().map_err(|_| "Could not save voice settings to disk.")?;
        self.settings = settings;
        self.key = key;
        Ok(())
    }
    fn phrase(&self, p: &Value) -> Value {
        let Some(text) = short(&p["text"], 600).filter(|s| !s.is_empty()) else {
            return json!({"error":"Enter a test phrase of up to 600 characters."});
        };
        let selected = if let Some(v) = p.get("profile") {
            profile(v)
        } else {
            self.find(
                &self.settings,
                p.get("profileId").unwrap_or(&self.settings["profileId"]),
            )
            .cloned()
        };
        let Some(selected) = selected else {
            return json!({"error":"Choose a voice profile to try."});
        };
        json!({"text":text,"profile":selected})
    }
    fn endpoint(&self, p: &Value) -> Option<Value> {
        if p["modelId"] != self.defaults["rewriteModel"] {
            return (!text(p, "modelId").starts_with("custom:") && p["key"].is_string())
                .then(|| json!({"key":p["key"]}));
        }
        let data = fs::read(Path::new(p["root"].as_str()?).join("rewrite.json")).ok()?;
        let config: Value = serde_json::from_slice(&data).ok()?;
        let key = short(&config["key"], 1024).filter(|s| !s.is_empty())?;
        let model = model(&config["model"])?;
        Some(json!({"baseUrl":config["baseUrl"],"key":key,"model":model,"effort":"minimal"}))
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        Ok(match action {
            "get" => self.settings.clone(),
            "change" => json!(self.save(&p).err()),
            "key" => json!(self.key),
            "profile" => json!(profile(&p)),
            "selected" => json!(self.find(&p["settings"], &p["profileId"])),
            "phrase" => self.phrase(&p),
            "endpoint" => self.endpoint(&p).unwrap_or_else(|| json!({})),
            "arm" | "reset" | "records" => self.transcript.call(action, &p),
            name if name.starts_with("rewrite.") => return rewrite::call(&name[8..], &p),
            name if name.starts_with("call.") => return self.playback.call(&name[5..], p),
            _ => return providers::call(action, &p),
        })
    }
}
