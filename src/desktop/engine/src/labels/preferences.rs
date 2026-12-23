use super::{LazyLock, PathBuf, Regex, Url, Value, json, model_id, read, save, text};

#[derive(Default)]
pub(super) struct Preferences {
    path: PathBuf,
    value: Value,
    pending: Value,
}

fn origin(v: &Value) -> Option<url::Origin> {
    let url = Url::parse(v.as_str()?).ok()?;
    matches!(url.scheme(), "https" | "http").then(|| url.origin())
}
fn resolve(v: &Value, endpoint: &Value, previous: &Value) -> Result<Value, String> {
    static INVALID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{Cc}\p{Cf}]").unwrap());
    if !v.is_object() {
        return Err("Choose a model, effort, and refresh interval from 15 to 3600 seconds.".into());
    }
    if !v["on"].is_boolean()
        || !matches!(
            text(&v["effort"]),
            "off" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
        )
        || !matches!(v["intervalSeconds"].as_i64(), Some(15..=3600))
    {
        return Err(
            "Choose a refresh interval from 15 to 3600 seconds and a valid reasoning effort."
                .into(),
        );
    }
    let mut settings = json!({"on":v["on"],"model":v["model"],"effort":v["effort"],"intervalSeconds":v["intervalSeconds"]});
    if v.get("implementation").is_none() || v["implementation"] == "droid" {
        if model_id(&v["model"]).is_none() {
            return Err("Choose an available Droid label model.".into());
        }
        return Ok(json!({"settings":settings}));
    }
    if v["implementation"] != "openai" {
        return Err("Choose Droid or OpenAI-compatible endpoint.".into());
    }
    // URL normalization and address policy are shared with the web client.
    if let Some(e) = endpoint["error"].as_str() {
        return Err(e.into());
    }
    let Some(target) = origin(&endpoint["baseUrl"]) else {
        return Err("Enter a valid endpoint URL.".into());
    };
    let model = text(&v["model"]).trim();
    if model.is_empty() || model.encode_utf16().count() > 256 || INVALID.is_match(model) {
        return Err(
            "Enter the model slug your endpoint expects (1–256 characters, no control characters)."
                .into(),
        );
    }
    if let Some(e) = v.get("endpointEffort") {
        if !matches!(
            text(e),
            "none" | "minimal" | "low" | "medium" | "high" | "xhigh"
        ) {
            return Err("Choose Provider default or a supported reasoning effort.".into());
        }
        settings["endpointEffort"] = e.clone();
    }
    let key = if let Some(key) = v.get("apiKey") {
        if !key.is_string()
            || text(key).encode_utf16().count() > 4096
            || INVALID.is_match(text(key))
        {
            return Err("Enter a valid API key without control characters.".into());
        }
        text(key).trim()
    } else if previous["settings"]["implementation"] == "openai"
        && origin(&previous["settings"]["baseUrl"]) == Some(target)
    {
        text(&previous["apiKey"])
    } else {
        ""
    };
    settings["implementation"] = "openai".into();
    settings["baseUrl"] = endpoint["baseUrl"].clone();
    settings["model"] = model.into();
    settings["hasApiKey"] = (!key.is_empty()).into();
    let mut result = json!({"settings":settings});
    if !key.is_empty() {
        result["apiKey"] = key.into();
    }
    Ok(result)
}
impl Preferences {
    pub(super) fn new(init: Value) -> Self {
        let mut prefs = Self {
            value: json!({"settings":init["defaults"]}),
            ..Self::default()
        };
        if let Some(dir) = init["dataDir"].as_str() {
            prefs.path = PathBuf::from(dir).join("worker-labels.json");
            let raw = read(&prefs.path);
            if raw["implementation"] == "custom" {
                prefs.value["settings"]["on"] = false.into();
            } else {
                prefs.pending = raw;
            }
        }
        prefs
    }
    pub(super) fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            "pendingUrl" => self.pending["baseUrl"].clone(),
            "load" => {
                let raw = self.pending.take();
                if let Ok(valid) = resolve(&raw, &p, &Value::Null) {
                    self.value = valid;
                }
                Value::Null
            }
            "get" => self.value["settings"].clone(),
            "key" => self.value["apiKey"].clone(),
            "resolve" | "set" => {
                let valid = match resolve(
                    &p["value"],
                    &p["endpoint"],
                    p.get("previous").unwrap_or(&self.value),
                ) {
                    Ok(value) => value,
                    Err(error) => {
                        return Ok(if action == "set" {
                            json!(error)
                        } else {
                            json!({"error":error})
                        });
                    }
                };
                if action == "resolve" {
                    return Ok(valid);
                }
                let mut disk = valid["settings"].clone();
                if let Some(settings) = disk.as_object_mut() {
                    settings.remove("hasApiKey");
                }
                if let Some(key) = valid.get("apiKey") {
                    disk["apiKey"] = key.clone();
                }
                if save(&self.path, &disk).is_err() {
                    return Ok(json!(
                        "Could not save worker labels. Your previous settings are unchanged."
                    ));
                }
                self.value = valid;
                Value::Null
            }
            _ => return Err("Unknown label action".into()),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changing_origin_never_forwards_credentials() {
        let req = json!({"on":true,"implementation":"openai","model":"m","effort":"low","intervalSeconds":60});
        let prev = json!({"settings":{"implementation":"openai","baseUrl":"https://endpoint.example/v1"},"apiKey":"secret"});
        for url in [
            "http://endpoint.example/v1",
            "https://endpoint.example:8080",
            "https://new.example/v1",
        ] {
            let out = resolve(&req, &json!({"baseUrl":url}), &prev).unwrap();
            assert!(out.get("apiKey").is_none());
            assert_eq!(out["settings"]["hasApiKey"], false);
        }
        let same = resolve(
            &req,
            &json!({"baseUrl":"https://endpoint.example:443/v2"}),
            &prev,
        )
        .unwrap();
        assert_eq!(same["apiKey"], "secret");
        assert!(same["settings"].get("apiKey").is_none());
    }
}
