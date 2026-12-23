//! Provider clients and state. Credentials stay private to the provider client;
//! public views are built from explicit allowlists.
mod gemini;
mod http;
mod jira;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn take_chars(value: &str, n: usize) -> String {
    let mut left = n;
    value
        .chars()
        .take_while(|c| {
            if let Some(n) = left.checked_sub(c.len_utf16()) {
                left = n;
                true
            } else {
                false
            }
        })
        .collect()
}
fn encode(value: &str) -> String {
    use std::fmt::Write;
    let mut out = String::new();
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char)
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}
fn redact(input: &str, secrets: &[&str]) -> String {
    let mut variants: Vec<_> = secrets
        .iter()
        .filter(|s| !s.is_empty())
        .flat_map(|s| [s.to_string(), encode(s)])
        .collect();
    variants.sort_by_key(|s| std::cmp::Reverse(s.len()));
    variants.dedup();
    if variants.is_empty() {
        return input.to_owned();
    }
    // Match on the original string, so overlapping secrets never leak a suffix
    // and replacements cannot themselves be matched by a subsequent secret.
    let pattern = variants
        .iter()
        .map(|s| regex::escape(s))
        .collect::<Vec<_>>()
        .join("|");
    match regex::Regex::new(&pattern) {
        Ok(re) => re.replace_all(input, "[redacted]").into_owned(),
        Err(_) => "[redacted]".into(),
    }
}

fn persist(path: &Path, data: &Value) -> std::io::Result<()> {
    let dir = path.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tmp.as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    serde_json::to_writer_pretty(&mut tmp, data)?;
    tmp.flush()?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}

#[derive(Default)]
pub struct Provider {
    file: PathBuf,
    saved: Value,
    floor: jira::Floor,
    pages: jira::Pages,
}
impl Provider {
    pub fn new(init: Value) -> Result<Self, String> {
        let kind = text(&init["kind"]);
        let name = match kind {
            "jira" => "jira.json",
            "gemini" => "gemini.json",
            "floor" => "jira-epic.json",
            "api" | "pages" => return Ok(Self::default()),
            _ => return Err("Unknown provider service".into()),
        };
        let file = PathBuf::from(text(&init["dir"])).join(name);
        let raw = fs::read(&file)
            .ok()
            .and_then(|v| serde_json::from_slice(&v).ok())
            .unwrap_or(Value::Null);
        let saved = if kind == "gemini" {
            gemini::restore(&raw)
        } else {
            jira::restore(&raw, kind, &init["now"])
        };
        let mut instance = Self {
            file,
            saved,
            ..Self::default()
        };
        if kind == "floor" {
            instance
                .floor
                .reset(&instance.saved, init["connected"] == true)
        }
        Ok(instance)
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if let Some(method) = action.strip_prefix("gemini.") {
            return gemini::call(self, method, &p);
        }
        if let Some(method) = action.strip_prefix("jira.") {
            return jira::call(self, method, &p);
        }
        Err("Unknown provider action".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_persistence_does_not_install_an_unsaved_key() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = Provider::new(json!({"kind":"gemini","dir":directory.path()})).unwrap();
        let save = |store: &mut Provider, key: &str| {
            store
                .call("gemini.save", json!({"key":key,"by":"A","now":123}))
                .unwrap()
        };
        assert!(save(&mut store, "test-credential-alpha").is_null());
        fs::remove_file(&store.file).unwrap();
        fs::create_dir(&store.file).unwrap();
        assert!(save(&mut store, "test-credential-beta").is_string());
        assert_eq!(
            store.call("gemini.apiKey", Value::Null).unwrap(),
            "test-credential-alpha"
        );
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }
    #[test]
    fn redact_before_truncation() {
        let mut api = Provider::default();
        let secret = "a:/long test token";
        let msg = format!("{}{} {}", "x".repeat(293), secret, encode(secret));
        let raw = json!({"message":msg}).to_string();
        let error=api.call("jira.complete",json!({"creds":{"token":secret,"email":"u@example.com"},"response":{"status":403,"raw":raw}})).unwrap();
        assert!(!text(&error["error"]).contains("a:/"));
        let msg = api
            .call(
                "gemini.redact",
                json!({"text":msg,"secrets":["a:/long",secret]}),
            )
            .unwrap();
        assert!(text(&msg).ends_with("[redacted] [redacted]"));
    }
    #[test]
    fn repeated_page_tokens_terminate_and_stale_boards_do_not_overwrite() {
        let mut service = Provider::default();
        let page = json!({"issues":[{"key":"F-2"}],"nextPageToken":"repeat"});
        assert_eq!(
            service.call("jira.page", page.clone()).unwrap()["nextPageToken"],
            "repeat"
        );
        assert_eq!(
            rows(&service.call("jira.page", page).unwrap()["items"]).len(),
            2
        );
        service.saved = json!({"key":"F-1"});
        service.call("jira.reset", json!(true)).unwrap();
        let req = service.call("jira.start", json!({"now":1})).unwrap();
        service.saved = json!({"key":"F-3"});
        service.call("jira.reset", json!(true)).unwrap();
        service.call("jira.start", json!({"now":2})).unwrap();
        assert!(
            service
                .call(
                    "jira.finish",
                    json!({"generation":req["generation"],"now":3})
                )
                .unwrap()
                .is_null()
        );
        assert_eq!(
            service.call("jira.board", Value::Null).unwrap()["epic"],
            "F-3"
        );
    }
}
