//! Learn secrets before scrubbing free text. This includes the stringified
//! copies of credentials in tool output, console logs and terminal bursts.
use super::*;
use regex::Regex;
use std::{collections::HashSet, sync::LazyLock};

static FIELD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:proxy-)?authorization$|(?:^|[_-])(?:token|password|secret)$|(?:access|auth|device|guest|hook|pair(?:ing)?|refresh|bearer)Token$|api[-_]?key$|^cookie$|^set-cookie$|^rewriteKey$").unwrap()
});
static ENV: LazyLock<Regex> = LazyLock::new(|| Regex::new("(?i)(?:_KEY|_CREDENTIALS?)$").unwrap());
static RULES: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
    r#"(?i)\b(?:proxy-)?authorization["']?\s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\r\n,;}]+)"#,
    r#"(?i)\b(?:Bearer|Basic)\s+[^\s"',;]+"#,
    r#"(?i)\b[a-z0-9_-]*(?:api[_-]?key|token|password|secret|cookie|rewriteKey)["']?\s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;}]+)"#,
    r"(?i)\b(?:[a-f0-9]{32}){1,2}\b",
].map(|s|Regex::new(s).unwrap()).into()
});
static QUERY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)([?&#](?:t|d|g|token|key)=)[^&\s"'#]+"#).unwrap());
static TOKEN: LazyLock<Regex> = LazyLock::new(|| Regex::new("[a-zA-Z0-9_-]+").unwrap());
const HIDDEN: &str = "[redacted]";

#[derive(Clone, Default)]
pub(super) struct Secrets {
    values: HashSet<String>,
}
impl Secrets {
    pub fn remember(&mut self, value: &str) {
        let s = value.trim();
        if s.encode_utf16().count() >= 6 {
            self.values.insert(s.to_owned());
        }
    }
    fn collect(&mut self, v: &Value, factory: bool) {
        match v {
            Value::Array(items) => {
                for item in items {
                    self.collect(item, factory);
                }
            }
            Value::Object(obj) => {
                for (k, item) in obj {
                    if (FIELD.is_match(k) || factory && k == "key")
                        && let Some(s) = item.as_str()
                    {
                        self.remember(s);
                    }
                    self.collect(item, factory);
                }
            }
            _ => (),
        }
    }
    pub fn load(&mut self, dir: &Path) -> io::Result<()> {
        for (key, value) in std::env::vars_os() {
            if let (Some(k), Some(v)) = (key.to_str(), value.to_str())
                && (FIELD.is_match(k) || ENV.is_match(k))
            {
                self.remember(v);
            }
        }
        for name in [
            "factory",
            "jira",
            "gemini",
            "artificial-analysis",
            "worker-labels",
            "remote-workers",
            "remote-grok-bots",
            "voice-settings",
        ] {
            match fs::read(dir.join(format!("{name}.json"))) {
                Ok(bytes) => {
                    if let Ok(value) = serde_json::from_slice(&bytes) {
                        self.collect(&value, name == "factory");
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }
    fn clean(&self, s: &mut String) {
        for value in &self.values {
            if s.contains(value) {
                *s = s.replace(value, HIDDEN);
            }
        }
        for regex in RULES.iter() {
            if let std::borrow::Cow::Owned(cleaned) = regex.replace_all(s, HIDDEN) {
                *s = cleaned;
            }
        }
        if let std::borrow::Cow::Owned(cleaned) = QUERY.replace_all(s, "${1}[redacted]") {
            *s = cleaned;
        }
        // URL-safe unpadded 32-byte tokens are 43 characters. Match the whole
        // atom, never an unrelated substring of a longer identifier.
        if s.len() >= 43 && TOKEN.find_iter(s).any(|m| m.len() == 43) {
            *s = TOKEN
                .replace_all(s, |m: &regex::Captures<'_>| {
                    if m[0].len() == 43 {
                        HIDDEN.to_string()
                    } else {
                        m[0].to_string()
                    }
                })
                .into_owned();
        }
    }
    pub fn scrub(&self, v: &mut Value) {
        match v {
            Value::String(s) => self.clean(s),
            Value::Array(items) => items.iter_mut().for_each(|item| self.scrub(item)),
            Value::Object(obj) => {
                let connected = matches!(
                    obj.get("t").and_then(Value::as_str),
                    Some("factory.connect" | "gemini.connect" | "benchmarks.connect")
                );
                obj.retain(|k, _| !FIELD.is_match(k) && !(connected && k == "key"));
                obj.values_mut().for_each(|item| self.scrub(item));
            }
            _ => (),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn removes_credentials_in_nested_payloads_and_stacks() {
        let mut secrets = Secrets::default();
        secrets.remember("stored-value");
        let token = "Z".repeat(43);
        let mut event = json!({"key":"ordinary","nested":[{"t":"factory.connect","key":"dropme"},{"apiKey":"dropme","authorization":"dropme","rewriteKey":"dropme"}],"trace":format!("stored-value https://x/?g=dropme\nAuthorization: Bearer dropme\n{token},{token}")});
        secrets.scrub(&mut event);
        assert_eq!(event["key"], "ordinary");
        for secret in ["stored-value", "dropme", &token] {
            assert!(!event.to_string().contains(secret));
        }
    }
}
