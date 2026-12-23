//! Family identity must agree with shared/benchmarks.ts. Exact names win,
//! while a relaxed match must have exactly one candidate.
use super::*;
use regex::Regex;
use std::sync::LazyLock;
pub(super) fn effort(s: &str) -> bool {
    matches!(
        s,
        "low" | "medium" | "high" | "xhigh" | "max" | "reasoning" | "non-reasoning"
    )
}
pub(super) fn split(s: &str) -> (&str, Option<String>) {
    static PAREN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(.*?)\s*\(([^)]*)\)$").unwrap());
    let s = s.trim();
    if let Some(m) = PAREN.captures(s) {
        let base = m.get(1).unwrap().as_str().trim();
        let word = m[2]
            .split(',')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        if !base.is_empty() && effort(&word) {
            return (base, Some(word));
        }
    }
    (s, None)
}
fn words(s: &str, id: bool) -> String {
    let lower = s.to_lowercase();
    let mut parts: Vec<_> = lower
        .split(|c: char| matches!(c, '-' | '_') || !id && c.is_whitespace())
        .filter(|v| !v.is_empty())
        .collect();
    if id && parts.len() > 1 && matches!(parts.last(), Some(&("low" | "medium" | "high" | "xhigh")))
    {
        parts.pop();
    }
    let mut words = Vec::<String>::new();
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    for part in parts {
        if id
            && digits(part)
            && let Some(last) = words.last_mut()
            && last.split('.').all(digits)
        {
            last.push('.');
            last.push_str(part);
        } else {
            words.push(part.into());
        }
    }
    if words.len() > 2
        && matches!(
            words[0].as_str(),
            "claude" | "anthropic" | "openai" | "google" | "xai" | "meta"
        )
    {
        words.remove(0);
    }
    words.join(" ")
}
pub(super) fn keys(name: &str) -> (String, String) {
    static GATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:[^:()]*:\s*)+").unwrap());
    static NOTE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s*\([^()]*\)\s*$").unwrap());
    let own = GATE.replace(name.trim(), "");
    let own = own.trim();
    if !own.contains(char::is_whitespace) && own.contains(['-', '_']) {
        let key = words(own, true);
        return (key.clone(), key);
    }
    let (base, _) = split(own);
    let mut bare = base;
    while let Some(suffix) = NOTE.find(bare) {
        bare = &bare[..suffix.start()];
    }
    (words(base, false), words(bare, false))
}
fn sorted(s: &str) -> String {
    let mut parts = s.split(' ').collect::<Vec<_>>();
    parts.sort_unstable();
    parts.join(" ")
}
fn versions(s: &str) -> String {
    static VERSION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[0-9]+(?:\.[0-9]+)*").unwrap());
    let mut v = VERSION.find_iter(s).map(|m| m.as_str()).collect::<Vec<_>>();
    v.sort_unstable();
    v.join(" ")
}
pub(super) fn same_version(name: &str, family: &str) -> bool {
    versions(&keys(name).1) == versions(&keys(family).0)
}
pub(super) fn lookup(name: &str, index: &[String]) -> Option<usize> {
    let (exact, loose) = keys(name);
    if exact.is_empty() {
        return None;
    }
    let only = |fits: &dyn Fn(&str) -> bool| {
        let mut matches = index.iter().enumerate().filter(|(_, s)| fits(s));
        let (i, _) = matches.next()?;
        matches.next().is_none().then_some(i)
    };
    let reversed = sorted(&loose);
    index
        .iter()
        .position(|s| s == &exact)
        .or_else(|| only(&|s| s == loose))
        .or_else(|| {
            only(&|s| {
                s.strip_suffix(" preview")
                    .or_else(|| s.strip_suffix(" (preview)"))
                    .unwrap_or(s)
                    == loose
            })
        })
        .or_else(|| only(&|s| sorted(s) == reversed))
}
pub(super) fn options(models: &[Value]) -> Map<String, Value> {
    static BREAK: LazyLock<Regex> = LazyLock::new(|| Regex::new("[^a-z0-9]+").unwrap());
    let mut out = Map::new();
    for m in models {
        let lower = text(m, "name").to_lowercase();
        let clean = BREAK.replace_all(&lower, "_");
        let trimmed = clean.trim_matches('_');
        let slug = if trimmed.is_empty() {
            "family"
        } else {
            &trimmed[..trimmed.len().min(56)]
        };
        let mut key = if slug == "none" {
            "none_family".to_string()
        } else {
            slug.to_string()
        };
        let mut i = 2;
        while out.contains_key(&key) {
            key = format!("{slug}_{i}");
            i += 1;
        }
        out.insert(key, m["name"].clone());
    }
    out
}
