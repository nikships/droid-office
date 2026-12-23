//! Project only visible user and assistant records. Hook traffic, internal
//! prompts and attachment payloads must never reach the page or narration.
use super::*;
use regex::Regex;
use std::sync::LazyLock;

pub(super) const FIELD: usize = 12000;
pub(super) const IMAGE: &str = "[Image attachment]";

pub(super) fn reminders(raw: &str, owner: bool) -> String {
    static OPEN: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)<system-(reminder|notification)\b[^>]*>").unwrap());
    static ESC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)&lt;system-(reminder|notification)\b[^\n]*?&gt;").unwrap()
    });
    static END: LazyLock<[Regex; 4]> = LazyLock::new(|| {
        [
            "</system-reminder\\s*>",
            "</system-notification\\s*>",
            "&lt;/system-reminder\\s*&gt;",
            "&lt;/system-notification\\s*&gt;",
        ]
        .map(|pat| Regex::new(&format!("(?i){pat}")).unwrap())
    });
    static FLOOR: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?m)^[ \t]*Droid Office notice: The owner sent this from the .+ floor \(.+\)\.[ \t]*$").unwrap()
    });
    static CUT: LazyLock<Regex> = LazyLock::new(|| Regex::new("(\\n*)\u{e000}+(\\n*)").unwrap());
    let strip = |mut src: &str, escaped: bool| {
        let mut out = String::new();
        let open = if escaped { &*ESC } else { &*OPEN };
        while let Some(cap) = open.captures(src) {
            let tag = cap.get(0).unwrap();
            let index =
                2 * usize::from(escaped) + usize::from(cap[1].eq_ignore_ascii_case("notification"));
            let end = END[index].find_at(src, tag.end());
            if escaped && end.is_none() {
                break;
            }
            out.push_str(&src[..tag.start()]);
            out.push('\u{e000}');
            src = &src[end.map_or(src.len(), |m| m.end())..];
        }
        out.push_str(src);
        out
    };
    let mut out = strip(raw, false);
    if owner {
        out = strip(&out, true);
        out = FLOOR.replace_all(&out, "\u{e000}").into_owned();
    }
    if !out.contains('\u{e000}') {
        return out;
    }
    CUT.replace_all(&out, |c: &regex::Captures<'_>| {
        "\n".repeat((c[1].len() + c[2].len()).min(2))
    })
    .into_owned()
}

pub(super) fn tail(raw: &str, n: usize) -> &str {
    let mut start = raw.len();
    let mut units = 0;
    for (i, c) in raw.char_indices().rev() {
        units += c.len_utf16();
        if units > n {
            break;
        }
        start = i;
    }
    &raw[start..]
}

pub(super) fn clean(raw: &str, n: usize, owner: bool) -> String {
    static BASE64: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(?i)data:[^\s"'<>]*;base64,[a-z0-9+/=\s]+"#).unwrap());
    static BINARY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[a-zA-Z0-9+/]{256,}={0,2}").unwrap());
    let raw = reminders(raw, owner);
    let stripped = BASE64.replace_all(&raw, "[attachment omitted]");
    let text = BINARY.replace_all(&stripped, "[binary data omitted]");
    let text = text.trim();
    if text.len() <= n {
        return text.into();
    }
    let mut units = 0;
    for (i, c) in text.char_indices() {
        units += c.len_utf16();
        if units > n {
            return format!("{}\n[… truncated]", &text[..i]);
        }
    }
    text.into()
}
pub(super) fn pretty(raw: Option<&Value>) -> String {
    fn filter(v: &mut Value) {
        static SECRET: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new("(?i)^(signature|signatureProvider|encrypted.*|system.?prompt|systemInfo.*|hook.*|userMessageSource|data)$").unwrap()
        });
        match v {
            Value::Array(a) => a.iter_mut().for_each(filter),
            Value::Object(o) => {
                o.retain(|k, _| !SECRET.is_match(k));
                o.values_mut().for_each(filter);
            }
            Value::String(s) => *s = clean(s, FIELD, false),
            _ => (),
        }
    }
    let Some(mut data) = raw.cloned() else {
        return String::new();
    };
    filter(&mut data);
    clean(
        &serde_json::to_string_pretty(&data).unwrap_or_default(),
        FIELD,
        false,
    )
}
pub(super) fn content(raw: &Value) -> String {
    if let Some(s) = raw.as_str() {
        return clean(s, FIELD, false);
    }
    let text = list(raw)
        .iter()
        .take(1024)
        .filter_map(|part| match text(part, "type") {
            "text" => Some(clean(text(part, "text"), FIELD, false)),
            "image" => Some(IMAGE.to_owned()),
            _ => None,
        })
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    clean(&text, FIELD, false)
}

pub(super) fn visible(row: &Value) -> bool {
    static SKILL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"^Skill "[^"\r\n]+" activated$"#).unwrap());
    let msg = &row["message"];
    if row["type"] != "message" || !matches!(text(msg, "role"), "user" | "assistant") {
        return false;
    }
    for item in [row, msg] {
        if item
            .as_object()
            .is_some_and(|o| o.keys().any(|k| k.starts_with("hook")))
            || item
                .get("visibility")
                .is_some_and(|v| v != "both" && v != "user_only")
        {
            return false;
        }
    }
    if msg
        .get("userMessageSource")
        .is_some_and(|v| !v.is_null() && v != "" && v != "cli_tui")
    {
        return false;
    }
    !(msg["role"] == "user"
        && msg["visibility"] == "user_only"
        && SKILL.is_match(&content(&msg["content"])))
}

pub(super) fn office(text: &str) -> bool {
    static OFFICE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^Droid Office (notice|delivery)\b").unwrap());
    OFFICE.is_match(text)
}
