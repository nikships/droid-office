//! Match terminal notices without treating quoted assistant prose or tool results as control messages.
use super::*;
static ASSISTANT_MESSAGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"^⛬(?:\s|$)"#).unwrap());
static TOOL_OUTPUT_HEAD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"^ {2,}↳|^ {0,3}│ {2}↳"#).unwrap());
static TOOL_OUTPUT_CONT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"^(?: {6}| {0,3}│ {4})"#).unwrap());
static DROID_ERROR_PREFIX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)^(?:[●•✕✗!⚠]\s+|(?:API\s*)?Error(?::\s*|\s+)|\{\s*"error"\s*:)"#).unwrap()
});
static MENU_CHOICE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"^[>❯›▸▶→●◉\s]*[1-9][.)]\s+\S"#).unwrap());
static MENU_FOOTER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)^(?:↑↓|←/|Space/Enter|Enter\b|Esc(?:ape)?\b|Press\b)[^\r\n]*(?:\bEnter\b|\bEsc(?:ape)?\b|\bselect\b|\bconfirm\b|\bcancel\b|\bexit\b|\bskip\b|\bclose\b|\bnavigate\b)"#).unwrap()
});
static REACHED_LIMIT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)You've reached your (?:(?:5-hour|weekly|monthly)\s+)?(?:(Droid Core|Standard)\s+)?usage limit(?:\s*\(resets in ([^)]+)\))?\.?"#).unwrap()
});
static RECHECK_LINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)This is re-checked on every message, so if your limit was raised or has reset, send another message to continue\."#).unwrap()
});
static STANDARD_MENU: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)Your standard credit limits are exhausted\.?\s*Choose how to continue:"#)
        .unwrap()
});
static SWITCHED_CORE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)Switched to Droid Core \(([^)]+)\)\.\s*You can retry your message\."#)
        .unwrap()
});
static NEED_CORE_SWITCH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)Switch to a Droid Core model\.\s*Then you can retry your message\."#).unwrap()
});
static RETRY_EXTRA_USAGE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)Using Extra Usage for this session\.\s*Retry your message to continue\."#)
        .unwrap()
});
static PREFIXED_EXHAUSTED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)^(?:[●•✕✗!⚠]\s+|(?:API\s*)?Error(?::\s*|\s+)|\{\s*"error"\s*:)[^\r\n]*(?:Usage is exhausted for the model request\.?|\busage_limit_reached\b[^\r\n]*|\b402\b[^\r\n]*(?:exhaust|usage|quota|subscription)|(?:exhaust|usage|quota|subscription)[^\r\n]*\b402\b)"#).unwrap()
});
static STANDALONE_EXHAUSTED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)^(?:Usage is exhausted for the model request\.?$|402\s+[^\r\n]*(?:exhaust|usage|quota|subscription))"#).unwrap()
});
fn delay(s: &str) -> Option<i64> {
    static TIME: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)([0-9]+)\s*(d(?:ays?)?|h(?:ours?|rs?)?|m(?:in(?:utes?)?|ins?)?|s(?:ec(?:onds?)?|ecs?)?)\b").unwrap()
    });
    let mut ms = 0i64;
    for c in TIME.captures_iter(s) {
        let multiplier = match c[2].to_ascii_lowercase().as_bytes()[0] {
            b'd' => 86400000,
            b'h' => 3600000,
            b'm' => 60000,
            _ => 1000,
        };
        ms = ms.saturating_add(c[1].parse::<i64>().ok()?.saturating_mul(multiplier))
    }
    (ms > 0).then_some(ms)
}
fn block<'a>(lines: &'a [&'a str], end: usize, limit: usize) -> (usize, Vec<&'a str>) {
    let mut start = end;
    while start > 0 && end - start < limit {
        let line = lines[start - 1];
        if line.trim().is_empty() || TOOL_OUTPUT_OR_BOUNDARY.is_match(line) {
            break;
        }
        start -= 1;
    }
    (start, lines[start..end].iter().map(|s| s.trim()).collect())
}
fn assistant(lines: &[&str]) -> bool {
    for line in lines.iter().rev() {
        if ASSISTANT_MESSAGE.is_match(line) {
            return true;
        }
        if TOOL_OUTPUT_OR_BOUNDARY.is_match(line) || DROID_ERROR_PREFIX.is_match(line.trim()) {
            return false;
        }
    }
    false
}
fn joined(lines: &[&str]) -> String {
    lines
        .iter()
        .flat_map(|s| s.split_whitespace())
        .collect::<Vec<_>>()
        .join(" ")
}
fn hit(lines: &[&str]) -> Value {
    let Some(last) = lines.iter().rposition(|s| !s.trim().is_empty()) else {
        return Value::Null;
    };
    let (start, parts) = block(lines, last + 1, 14);
    if parts.is_empty()
        || start > 0
            && TOOL_OUTPUT_HEAD.is_match(lines[start - 1])
            && lines[start..=last]
                .iter()
                .all(|s| TOOL_OUTPUT_CONT.is_match(s))
    {
        return Value::Null;
    }
    let mut menu_start = start;
    let mut menu = parts.clone();
    let has_choice = |lines: &[&str]| lines.iter().any(|s| MENU_CHOICE.is_match(s));
    if parts.len() <= 2
        && MENU_FOOTER.is_match(&joined(&parts))
        && start >= 2
        && lines[start - 1].trim().is_empty()
    {
        let (offset, above) = block(lines, start - 1, 14);
        if has_choice(&above) {
            menu = above;
            menu_start = offset
        }
    }
    if !STANDARD_MENU.is_match(&joined(&menu))
        && has_choice(&menu)
        && menu_start >= 2
        && lines[menu_start - 1].trim().is_empty()
    {
        let (offset, mut heading) = block(lines, menu_start - 1, 6);
        heading.extend(menu);
        menu = heading;
        menu_start = offset;
    }
    if let Some(m) = STANDARD_MENU.find(&joined(&menu))
        && (has_choice(&menu) || !assistant(&lines[..menu_start]))
    {
        return json!({"kind":"standard_menu","tier":"standard","detail":clip(m.as_str(),180)});
    }
    let prose = assistant(&lines[..start]);
    if !prose || DROID_ERROR_PREFIX.is_match(parts[0]) {
        let combined = joined(&parts);
        if let Some(m) = REACHED_LIMIT.captures(&combined) {
            let mut notice = json!({"kind":"limit_hit","detail":clip(&m[0],180)});
            if let Some(t) = m.get(1) {
                notice["tier"] = json!(if t.as_str().eq_ignore_ascii_case("Droid Core") {
                    "core"
                } else {
                    "standard"
                })
            }
            if let Some(ms) = m.get(2).and_then(|s| delay(s.as_str())) {
                notice["resetDelayMs"] = json!(ms)
            }
            return notice;
        }
        if let Some(m) = RECHECK_LINE.find(&combined) {
            static RESET: LazyLock<Regex> =
                LazyLock::new(|| Regex::new(r"(?i)\(resets in ([^)]+)\)").unwrap());
            let mut notice = json!({"kind":"limit_hit","detail":clip(m.as_str(),180)});
            let lower = combined.to_ascii_lowercase();
            if lower.contains("droid core") {
                notice["tier"] = json!("core")
            } else if lower.contains("standard") {
                notice["tier"] = json!("standard")
            }
            if let Some(ms) = RESET.captures(&combined).and_then(|c| delay(&c[1])) {
                notice["resetDelayMs"] = json!(ms)
            }
            return notice;
        }
        if let Some(m) = SWITCHED_CORE.captures(&combined) {
            return json!({"kind":"switched_core","tier":"core","coreModelName":m[1].trim(),"detail":clip(&m[0],180)});
        }
        for (kind, pattern) in [
            ("need_core_switch", &NEED_CORE_SWITCH),
            ("retry_extra_usage", &RETRY_EXTRA_USAGE),
        ] {
            if let Some(m) = pattern.find(&combined) {
                return json!({"kind":kind,"tier":"standard","detail":clip(m.as_str(),180)});
            }
        }
    }
    for line in parts {
        if let Some(m) = PREFIXED_EXHAUSTED.find(line).or_else(|| {
            if prose {
                None
            } else {
                STANDALONE_EXHAUSTED.find(line)
            }
        }) {
            return json!({"kind":"limit_hit","detail":clip(m.as_str(),180)});
        }
    }
    Value::Null
}
pub(super) fn parse(p: &Value) -> Value {
    static TOP: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\s*╭─+(?: [^─]+ ─+)?╮\s*$").unwrap());
    static INPUT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*│\s?[>›]").unwrap());
    static MODEL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_.\-\[\]: ]+(?: \([A-Za-z ]+\))?$").unwrap());
    static SPLIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s{2,}").unwrap());
    static EFFORT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s*\([A-Za-z ]+\)$").unwrap());
    static CHROME: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^Plan · [0-9]+/[0-9]+|^\s*(?:Queued|Steering) messages:\s*$").unwrap()
    });
    static SPIN: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\s*[⠀-⣿]\s+.+?\s*\(Press ESC to stop\)\s*$").unwrap());
    let lines = rows(&p["rows"]).iter().map(text).collect::<Vec<_>>();
    let mut end = lines.len();
    let mut result = json!({});
    if let Some(top) = lines.iter().rposition(|line| TOP.is_match(line)) {
        end = top;
        let input = lines.get(top + 1).is_some_and(|s| INPUT.is_match(s));
        for i in (top.saturating_sub(2)..top).rev() {
            let line = lines[i].trim();
            if line.is_empty() {
                break;
            }
            let label = SPLIT.split(line).last().unwrap_or_default();
            let candidate = if label != line && MODEL.is_match(label) {
                Some(label)
            } else if i + 1 == top && EFFORT.is_match(line) && !line.contains('·') {
                Some(line)
            } else {
                None
            };
            if let Some(model) = candidate {
                if input && result["model"].is_null() {
                    result["model"] = json!(EFFORT.replace(model, ""))
                }
            } else if !line.contains('·') {
                break;
            }
            end = i;
        }
        let mut spinning = false;
        for i in (top.saturating_sub(60)..end).rev() {
            if !spinning && SPIN.is_match(lines[i]) {
                spinning = true;
                end = i
            } else if CHROME.is_match(lines[i]) {
                end = i
            }
        }
    }
    if p["activeTool"] != true {
        result["hit"] = hit(&lines[..end])
    }
    result
}
static TOOL_OUTPUT_OR_BOUNDARY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^ {2,}↳|^ {0,3}│ {2}↳|^ {2,}\.\.\. \d+ more, Ctrl\+O|^ {0,3}[>›] |^⛬(?:\s|$)|^ {0,3}╭ |^ {0,3}╰─|^ {0,3}Thinking:\s*$"#).unwrap()
});
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quoted_hits_do_not_resume() {
        for lines in [
            json!(["⛬ reply", "", "You've reached your usage limit."]),
            json!(["   ↳ test", "      You've reached your usage limit."]),
        ] {
            assert!(parse(&json!({"rows":lines}))["hit"].is_null())
        }
        assert_eq!(
            parse(
                &json!({"rows":["You've reached your Droid Core usage limit (resets in 1 hr 2 mins)."]})
            )["hit"]["resetDelayMs"],
            3720000
        );
    }
}
