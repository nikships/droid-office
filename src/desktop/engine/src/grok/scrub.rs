use super::*;
use regex::Regex;
use std::sync::LazyLock;
fn encoded(s: &str) -> String {
    use std::fmt::Write;
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}
pub(super) struct Secrets {
    variants: Vec<String>,
}
impl Secrets {
    pub(super) fn new(target: &Value) -> Self {
        let mut variants = ["webhookUrl", "webhookToken"]
            .iter()
            .map(|k| text(target, k))
            .filter(|s| !s.is_empty())
            .flat_map(|s| [s.into(), encoded(s)])
            .collect::<Vec<_>>();
        variants.sort_by_key(|s| std::cmp::Reverse(s.len()));
        variants.dedup();
        Self { variants }
    }
    fn scrub(&self, mut s: &str) -> String {
        static TOKEN: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"(?i:Bearer\s+)\S+|\bcrsr_[A-Za-z0-9_-]+").unwrap());
        let mut safe = String::new();
        // Choose the leftmost, longest credential even when URL and token
        // overlap. Replacements must never themselves be searched as secrets.
        while let Some((i, secret)) = self
            .variants
            .iter()
            .filter_map(|v| s.find(v).map(|i| (i, v)))
            .min_by_key(|(i, _)| *i)
        {
            safe.push_str(&s[..i]);
            safe.push_str("[redacted]");
            s = &s[i + secret.len()..];
        }
        safe.push_str(s);
        TOKEN
            .replace_all(&safe, |m: &regex::Captures| {
                if m[0].starts_with("crsr_") {
                    "[redacted]"
                } else {
                    "Bearer [redacted]"
                }
            })
            .into_owned()
    }
    pub(super) fn error(&self, s: &str) -> String {
        trim(&compact(&self.scrub(s)), 240)
    }
    pub(super) fn payload(&self, v: &mut Value, field: &str) {
        match v {
            Value::String(s) => {
                if matches!(
                    field,
                    "source"
                        | "event"
                        | "kind"
                        | "status"
                        | "state"
                        | "reportPhase"
                        | "id"
                        | "ackId"
                        | "ackIds"
                        | "deliveryId"
                        | "reportId"
                        | "questionId"
                        | "at"
                        | "sentAt"
                        | "pushedSha"
                        | "mergeCommit"
                        | "mimeType"
                ) || field == "commits"
                    && (7..=64).contains(&s.len())
                    && s.bytes().all(|b| b.is_ascii_hexdigit())
                {
                    return;
                }
                *s = self.scrub(s);
            }
            Value::Object(map) => {
                for (k, v) in map {
                    self.payload(v, k);
                }
            }
            Value::Array(items) => {
                for v in items {
                    self.payload(v, field);
                }
            }
            _ => {}
        }
    }
}
