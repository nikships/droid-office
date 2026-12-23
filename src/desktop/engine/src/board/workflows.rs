//! The workflow preview only needs scalar strings, mappings, and simple lists.
//! No expansion, tags, aliases, or arbitrary object construction.
use super::{list, text};
use serde_json::{Value, json};
use std::{fs, path::Path, sync::LazyLock};

struct Line<'a> {
    indent: usize,
    text: &'a str,
}
fn uncomment(line: &str) -> &str {
    let mut quote = None;
    let mut space = true;
    for (i, c) in line.char_indices() {
        if quote.is_some() {
            if quote == Some(c) {
                quote = None
            }
        } else if matches!(c, '"' | '\'') {
            quote = Some(c)
        } else if c == '#' && space {
            return &line[..i];
        }
        space = c.is_whitespace()
    }
    line
}
fn scalar(raw: &str, depth: usize) -> Value {
    let s = raw.trim();
    if s.len() >= 2
        && matches!(s.as_bytes()[0], b'"' | b'\'')
        && s.as_bytes().last() == s.as_bytes().first()
    {
        return json!(&s[1..s.len() - 1]);
    }
    if depth < 48 && s.starts_with('[') && s.ends_with(']') {
        return s[1..s.len() - 1]
            .split(',')
            .map(|v| scalar(v, depth + 1))
            .filter(|v| v != "")
            .collect();
    }
    if s == "{}" { json!({}) } else { json!(s) }
}
fn block(lines: &[Line], pos: &mut usize, indent: usize, depth: usize) -> Value {
    let is_list = |s: &str| s == "-" || s.starts_with("- ");
    if depth >= 48 {
        while *pos < lines.len() && lines[*pos].indent >= indent {
            *pos += 1
        }
        return Value::Null;
    }
    if is_list(lines[*pos].text) {
        let mut list = vec![];
        while *pos < lines.len() && lines[*pos].indent == indent && is_list(lines[*pos].text) {
            list.push(scalar(&lines[*pos].text[1..], depth));
            *pos += 1;
            while *pos < lines.len() && lines[*pos].indent > indent {
                *pos += 1
            }
        }
        return Value::Array(list);
    }
    static KEY: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r#"^("[^"]*"|'[^']*'|[^\s:'"][^:]*?)\s*:(?:\s+(.*)|$)"#).unwrap()
    });
    let mut map = json!({});
    while *pos < lines.len() && lines[*pos].indent >= indent {
        let line = &lines[*pos];
        *pos += 1;
        if line.indent > indent {
            continue;
        }
        let Some(m) = KEY.captures(line.text) else {
            continue;
        };
        let key = scalar(&m[1], depth);
        let rest = m.get(2).map_or("", |m| m.as_str().trim());
        map[text(&key)] = if matches!(rest, ">" | "|" | ">+" | ">-" | "|+" | "|-") {
            let mut body = vec![];
            while *pos < lines.len() && lines[*pos].indent > indent {
                body.push(lines[*pos].text);
                *pos += 1
            }
            json!(body.join(if rest.starts_with('>') { " " } else { "\n" }))
        } else if !rest.is_empty() {
            scalar(rest, depth)
        } else if let Some(next) = lines.get(*pos)
            && (next.indent > indent || next.indent == indent && next.text.starts_with('-'))
        {
            block(lines, pos, next.indent, depth + 1)
        } else {
            Value::Null
        };
    }
    map
}
pub(super) fn parse(s: &str) -> Value {
    let source = s.replace('\r', "");
    let lines = source
        .lines()
        .filter_map(|raw| {
            let line = uncomment(raw).trim_end();
            let body = line.trim_start();
            (!body.is_empty() && body != "---").then_some(Line {
                indent: line.len() - body.len(),
                text: body,
            })
        })
        .collect::<Vec<_>>();
    if lines.is_empty() {
        Value::Null
    } else {
        block(&lines, &mut 0, lines[0].indent, 0)
    }
}
pub(super) fn dispatch(s: &str) -> Value {
    let doc = parse(s);
    let on = if doc["on"].is_null() {
        &doc["true"]
    } else {
        &doc["on"]
    };
    let manual = on == "workflow_dispatch"
        || list(on).iter().any(|s| s == "workflow_dispatch")
        || on.get("workflow_dispatch").is_some();
    let mut inputs = vec![];
    if let Some(map) = on["workflow_dispatch"]["inputs"].as_object() {
        for (name, d) in map {
            let ty = match text(&d["type"]) {
                t @ ("choice" | "boolean" | "number" | "environment") => t,
                _ => "string",
            };
            let mut input = json!({"name":name,"type":ty,"required":d["required"]=="true"});
            if !text(&d["description"]).is_empty() {
                input["description"] = d["description"].clone()
            }
            if !d["default"].is_null() {
                input["default"] = d["default"].clone()
            }
            if !list(&d["options"]).is_empty() {
                input["options"] = d["options"].clone()
            }
            inputs.push(input)
        }
    }
    json!({"manual":manual,"inputs":inputs})
}
pub(super) fn local(p: &Value) -> Value {
    let Some(filename) = text(&p["file"]).strip_prefix(".github/workflows/") else {
        return Value::Null;
    };
    if filename.is_empty() || filename.contains(['/', '\\', ':']) || matches!(filename, "." | "..")
    {
        return Value::Null;
    }
    let Ok(root) = Path::new(text(&p["dir"])).canonicalize() else {
        return Value::Null;
    };
    let path = root.join(".github/workflows").join(filename);
    if fs::canonicalize(&path).ok().as_ref() != Some(&path) || !path.is_file() {
        return Value::Null;
    }
    json!(fs::read_to_string(path).ok())
}
