use super::{Value, json, text};
use regex::Regex;
use std::sync::LazyLock;

const MAX_ACCEPTED: usize = 32;
const TTL_MS: i64 = 6 * 60 * 60_000;

struct Accepted {
    text: String,
    at: i64,
    images: bool,
    queued: bool,
    interruption: String,
}
pub struct Submissions {
    accepted: Vec<Accepted>,
    notice: String,
}

fn lines(raw: &str) -> String {
    static SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new("[ \t]+").unwrap());
    let mut out = String::new();
    let mut blank = false;
    for line in raw.replace("\r\n", "\n").replace('\r', "\n").split('\n') {
        if line.trim().is_empty() {
            blank = true;
            continue;
        }
        if !out.is_empty() {
            out.push_str(if blank { "\n\n" } else { "\n" });
        }
        out.push_str(&SPACE.replace_all(line.trim(), " "));
        blank = false;
    }
    out
}

fn words(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}
impl Submissions {
    pub fn new(init: Value) -> Self {
        Self {
            accepted: vec![],
            notice: text(&init["notice"]).into(),
        }
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let now = p["now"].as_i64().unwrap_or_default();
        match action {
            "ttl" => return Ok(json!(TTL_MS)),
            "lines" => return Ok(json!(lines(text(&p)))),
            "accept" => {
                let clean = lines(text(&p["text"]));
                if !clean.is_empty() {
                    self.accepted.push(Accepted {
                        text: clean,
                        at: now,
                        images: p["images"] == true,
                        queued: p["queued"] == true,
                        interruption: text(&p["interruption"]).trim().into(),
                    });
                    if self.accepted.len() > MAX_ACCEPTED {
                        self.accepted.remove(0);
                    }
                }
            }
            "forget" => self.accepted.retain(|a| p == true && a.queued),
            "expire" => self
                .accepted
                .retain(|a| a.at >= p.as_i64().unwrap_or_default()),
            "drop" => {
                let clean = lines(text(&p["text"]));
                let bare = lines(text(&p["bare"]));
                let shown = words(text(&p["text"]));
                if let Some(i) = self.accepted.iter().position(|a| {
                    a.text == clean
                        || a.text == bare
                        || (p["preview"] == true
                            && !shown.is_empty()
                            && words(a.text.lines().next().unwrap_or_default()).starts_with(&shown))
                }) {
                    self.accepted.remove(i);
                }
            }
            "match" => return Ok(json!(self.match_prompt(now, text(&p["prompt"])))),
            _ => return Err(format!("unknown submission action: {action}")),
        }
        Ok(Value::Null)
    }

    fn match_prompt(&mut self, now: i64, prompt: &str) -> Vec<String> {
        static IMAGE: LazyLock<Regex> = LazyLock::new(|| Regex::new("^Image [0-9]+: .+$").unwrap());
        self.accepted.retain(|a| now.saturating_sub(a.at) < TTL_MS);
        let clean = lines(prompt);
        let mut rest = clean.as_str();
        let mut notes = vec![];
        while !rest.is_empty() {
            // Longest whole-line prefix wins. Reverse traversal makes ties consume the oldest.
            let fit = self
                .accepted
                .iter()
                .enumerate()
                .rev()
                .filter(|(_, a)| {
                    rest.strip_prefix(&a.text)
                        .is_some_and(|s| s.is_empty() || s.starts_with('\n'))
                })
                .max_by_key(|(_, a)| a.text.len());
            if let Some((i, _)) = fit {
                let took = self.accepted.remove(i);
                rest = rest[took.text.len()..].trim_start_matches('\n');
                if !took.interruption.is_empty() {
                    notes.push(took.interruption);
                }
                if took.images {
                    while IMAGE.is_match(rest.lines().next().unwrap_or_default()) {
                        rest = after_line(rest);
                    }
                }
            } else if rest.starts_with(&self.notice) {
                break;
            } else {
                rest = after_line(rest);
            }
        }
        notes
    }
}
fn after_line(s: &str) -> &str {
    s.split_once('\n')
        .map(|(_, tail)| tail.trim_start_matches('\n'))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn repeated_preview_drops_only_oldest_and_skips_notices() {
        let mut log = Submissions::new(json!({"notice":"[Office]"}));
        for note in ["one", "two"] {
            log.call(
                "accept",
                json!({"text":"check\r\n\r\n  logs","interruption":note}),
            )
            .unwrap();
        }
        log.call("drop", json!({"text":"che","preview":true}))
            .unwrap();
        assert!(log.match_prompt(0, "[Office]\ncheck\n\nlogs").is_empty());
        assert_eq!(log.match_prompt(1, "check\n\n\nlogs"), ["two"]);
    }
}
