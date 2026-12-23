//! Whiteboard read projection. Snapshot tiles stay in the SDK transport;
//! only tile metadata and image labels are needed to describe the board.
use super::*;
use std::collections::HashMap;

fn ago(at: u64, now: u64) -> String {
    let seconds = now.saturating_sub(at).saturating_add(500) / 1000;
    if seconds < 60 {
        return format!("{seconds}s ago");
    }
    let minutes = (seconds + 30) / 60;
    if minutes < 60 {
        return format!("{minutes}m ago");
    }
    let hours = (minutes + 30) / 60;
    if hours < 48 {
        format!("{hours}h ago")
    } else {
        format!("{}d ago", (hours + 12) / 24)
    }
}
fn who(author: &Value) -> &str {
    if author["kind"] == "worker" {
        s(author, "name")
    } else {
        "the owner"
    }
}
fn quote(value: &str, max: usize) -> String {
    let one = value.split_whitespace().collect::<Vec<_>>().join(" ");
    json!(if units(&one) > max {
        format!("{}…", first(&one, max - 1))
    } else {
        one
    })
    .to_string()
}
fn indent(value: &str, by: &str) -> String {
    value
        .split('\n')
        .map(|line| format!("{by}{line}"))
        .collect::<Vec<_>>()
        .join("\n")
}
fn anchor(v: &Value) -> String {
    let point = &v["point"];
    if v["kind"] == "point" {
        return format!("at {},{}", point["x"], point["y"]);
    }
    let mut out = if !s(v, "wbId").is_empty() {
        format!("on [data-wb-id=\"{}\"]", s(v, "wbId"))
    } else {
        format!("on {}", s(v, "selector"))
    };
    if !s(v, "quote").is_empty() {
        out.push_str(&format!(" {}", quote(s(v, "quote"), 40)))
    }
    let off = &v["offset"];
    if off["x"].as_f64().unwrap_or_default() != 0. || off["y"].as_f64().unwrap_or_default() != 0. {
        out.push_str(&format!(" +{},{}", off["x"], off["y"]))
    }
    out
}
fn removed(t: &Value, now: u64) -> String {
    let id = s(t, "id");
    let what = match s(t, "kind") {
        "state" => format!(
            "state {}",
            words(&serde_json::from_str(id).unwrap_or_default(), ".")
        ),
        "message" => format!("comment {}/{id}", s(t, "parent")),
        kind => format!("{kind} {id}"),
    };
    format!(
        "{what} removed by {} {}",
        who(&t["author"]),
        ago(num(t, "at"), now)
    )
}
fn changes(c: &Value, now: u64) -> String {
    let mut order = vec![];
    let mut groups = HashMap::new();
    for piece in list(&c["changes"]) {
        let id = s(piece, "id");
        let field = s(piece, "field");
        let (name, detail) = match s(piece, "kind") {
            "title" => ("the title".into(), None),
            "content" => ("the content".into(), None),
            "state" => {
                let path = words(&piece["path"], ".");
                (
                    "state".into(),
                    Some(if path.is_empty() {
                        "(root)".into()
                    } else {
                        path
                    }),
                )
            }
            "thread" => (
                format!("comment thread {id}"),
                Some(
                    if field == "resolved" {
                        "open or resolved"
                    } else {
                        "place"
                    }
                    .into(),
                ),
            ),
            "message" => (format!("comment {}/{id}", s(piece, "thread")), None),
            kind => (
                format!("{kind} {id}"),
                Some(
                    match field {
                        "box" => "position or size",
                        "anchor" => "place",
                        other => other,
                    }
                    .into(),
                ),
            ),
        };
        let fields = groups.entry(name.clone()).or_insert_with(|| {
            order.push(name);
            Vec::<String>::new()
        });
        if let Some(d) = detail {
            fields.push(d)
        }
    }
    let names = order.into_iter().map(|key| {
        let fields = groups[&key].join(", ");
        if key == "state" {
            format!("state {fields}")
        } else if fields.is_empty() {
            key
        } else {
            format!("{key} ({fields})")
        }
    });
    names
        .chain(list(&c["removed"]).iter().map(|v| removed(v, now)))
        .collect::<Vec<_>>()
        .join("; ")
}
fn content(c: &Value, now: u64, full: bool, lines: &mut Vec<String>) {
    let link = &c["link"];
    if link.is_object() {
        let folder = if yes(link, "dir") { " (folder)" } else { "" };
        let status = if link["status"] == "ok" {
            "following it".into()
        } else {
            format!(
                "BROKEN — {}",
                link["reason"].as_str().unwrap_or("unreadable")
            )
        };
        lines.push(format!("  Linked to {}{folder}: {status}", s(link, "path")))
    }
    let build = &link["app"]["build"];
    if build.is_object() {
        let reason = if build["state"] == "failed" {
            ". The card keeps its last good build; fix the app folder and save to rebuild."
        } else {
            ""
        };
        lines.push(format!(
            "  App build: {} {}{reason}",
            s(build, "state"),
            ago(num(build, "at"), now)
        ));
        if !s(build, "log").is_empty() {
            lines.extend([
                "  Build log:".into(),
                indent(s(build, "log").trim_end(), "    | "),
            ])
        }
    }
    let preview = &c["preview"];
    if preview.is_object() {
        let stale = if yes(preview, "stale") {
            " (stale, request a new preview)"
        } else {
            ""
        };
        let connected = if yes(preview, "connected") {
            "connected"
        } else {
            "not confirmed"
        };
        let errors = list(&preview["errors"]);
        lines.push(format!(
            "  Your preview: build r{}{stale}, bridge {connected}. Runtime errors reported: {}.",
            preview["contentRev"],
            errors.len()
        ));
        lines.extend(
            errors
                .iter()
                .filter_map(Value::as_str)
                .map(|e| indent(e, "    | ")),
        )
    }
    let content = &c["content"];
    if let Some(files) = content["files"].as_object() {
        let entry = s(content, "entry");
        let detail = files
            .get(entry)
            .map(|v| format!(" ({} B) {}", v["size"], s(v, "file")))
            .unwrap_or_default();
        lines.push(format!("  Page: {entry}{detail}"));
        let others: Vec<_> = files
            .iter()
            .filter(|(k, _)| k.as_str() != entry)
            .map(|(k, v)| format!("    {k}: {}", s(v, "file")))
            .collect();
        if !others.is_empty() {
            lines.push("  Files:".into());
            lines.extend(others)
        }
        for missing in list(&content["missing"]) {
            lines.push(format!(
                "  Not collected: {} ({})",
                s(missing, "ref"),
                s(missing, "reason")
            ))
        }
        if full {
            for (key, label) in [("markdown", "Markdown"), ("html", "HTML")] {
                if let Some(page) = content[key].as_str() {
                    lines.extend([format!("  {label}:"), indent(page.trim_end(), "    | ")]);
                    break;
                }
            }
        }
    }
}
fn mark(changed: bool) -> &'static str {
    if changed { "  ← CHANGED" } else { "" }
}
fn feedback(c: &Value, now: u64, lines: &mut Vec<String>) {
    let changes = list(&c["changes"]);
    let state = s(c, "stateJson");
    if state != "{}" {
        lines.push(format!(
            "  State{}: {state}",
            mark(changes.iter().any(|x| x["kind"] == "state"))
        ))
    }
    let threads = list(&c["threads"]);
    if !threads.is_empty() {
        lines.push("  Comments:".into())
    }
    for t in threads {
        let id = s(t, "id");
        let changed = mark(
            changes
                .iter()
                .any(|x| x["kind"] == "thread" && x["id"] == id),
        );
        let detached = if yes(t, "detached") {
            " (detached)"
        } else {
            ""
        };
        let status = if yes(t, "resolved") {
            "resolved"
        } else {
            "open"
        };
        lines.push(format!(
            "    {id} {}{detached} [{status}]{changed}",
            anchor(&t["anchor"])
        ));
        for msg in list(&t["messages"]) {
            let changed = mark(
                changes
                    .iter()
                    .any(|x| x["kind"] == "message" && x["id"] == msg["id"] && x["thread"] == id),
            );
            let text = s(msg, "text");
            let body = if text.contains('\n') {
                format!("\n{}", indent(text, "        "))
            } else {
                text.into()
            };
            lines.push(format!(
                "      {} {}, {}: {body}{changed}",
                s(msg, "id"),
                who(&msg["author"]),
                ago(num(msg, "at"), now)
            ));
        }
    }
    for (key, kind, label) in [
        ("stickies", "sticky", "Sticky"),
        ("pictures", "picture", "Picture"),
    ] {
        for item in list(&c[key]) {
            let id = s(item, "id");
            let changed = changes
                .iter()
                .filter(|x| x["kind"] == kind && x["id"] == id)
                .map(|x| s(x, "field"))
                .collect::<Vec<_>>()
                .join(", ");
            let suffix = if changed.is_empty() {
                String::new()
            } else {
                format!("  ← CHANGED ({changed})")
            };
            let (detail, text) = if kind == "sticky" {
                (s(item, "color"), s(item, "text"))
            } else {
                (s(&item["file"], "mime"), s(&item["file"], "file"))
            };
            let detached = if yes(item, "detached") {
                ", detached"
            } else {
                ""
            };
            let b = &item["box"];
            lines.push(format!(
                "  {label} {id} ({detail}, {}×{} at {},{}, anchored {}{detached}): {text}{suffix}",
                b["w"],
                b["h"],
                b["x"],
                b["y"],
                anchor(&item["anchor"])
            ))
        }
    }
}
fn card(c: &Value, now: u64, full: bool) -> String {
    let mut kind = s(c, "kind").to_owned();
    if !matches!(s(c, "format"), "html" | "canvas") {
        kind.push(':');
        kind.push_str(s(c, "format"))
    }
    let changed = if yes(c, "changed") {
        " — CHANGED"
    } else {
        ""
    };
    let mut lines = vec![format!(
        "{} {} ({kind}, by {}, updated {}){changed}",
        s(c, "id"),
        quote(s(c, "title"), 80),
        who(&c["author"]),
        ago(num(c, "updatedAt"), now)
    )];
    if yes(c, "changed") {
        lines.push(format!("  Changed for you: {}", changes(c, now)))
    }
    content(c, now, full, &mut lines);
    feedback(c, now, &mut lines);
    let png = &c["png"];
    if let Some(shot) = c["shot"].as_str() {
        lines.push(format!("  PNG: {shot}"))
    } else if png.is_object() && !yes(png, "ok") {
        let last = &png["last"];
        let info = if last.is_object() {
            format!(
                " The last image is of revision {}, {}.",
                last["rev"],
                ago(num(last, "at"), now)
            )
        } else {
            String::new()
        };
        lines.push(format!(
            "  PNG: none — {}{info} Your read point for this card wasn't moved.",
            s(png, "error")
        ))
    }
    lines.extend(
        list(&c["labels"])
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned),
    );
    lines.join("\n")
}
pub(super) fn read(p: &Value) -> String {
    let now = num(p, "now");
    let selection = if p["selection"]["kind"] == "card" {
        format!("card {}", s(&p["selection"], "id"))
    } else {
        "the grid".into()
    };
    let peek = if yes(p, "peek") {
        " (peek — read points unchanged)"
    } else {
        ""
    };
    let cards = list(&p["cards"]);
    let changed = cards.iter().filter(|v| yes(v, "changed")).count();
    let note = if changed > 0 {
        format!(", {changed} changed for you")
    } else {
        String::new()
    };
    let reason = if yes(&p["renderer"], "available") {
        String::new()
    } else {
        format!(
            " Renders: unavailable ({}).",
            p["renderer"]["reason"].as_str().unwrap_or("no renderer")
        )
    };
    let mut lines = vec![
        format!(
            "Whiteboard on {}, revision {}. The board shows {selection}.{peek}",
            s(&p["floor"], "name"),
            p["rev"]
        ),
        format!(
            "{} card{}{note}.{reason}",
            cards.len(),
            if cards.len() == 1 { "" } else { "s" }
        ),
    ];
    for c in cards {
        lines.extend([String::new(), card(c, now, yes(p, "full"))])
    }
    let gone = list(&p["removed"]);
    if !gone.is_empty() {
        lines.extend([String::new(), "Removed:".into()]);
        lines.extend(gone.iter().map(|v| format!("  {}", removed(v, now))))
    }
    if !list(&p["unknown"]).is_empty() {
        lines.extend([
            String::new(),
            format!("No such card: {}", words(&p["unknown"], ", ")),
        ])
    } else if cards.is_empty() && gone.is_empty() {
        lines.extend([
            String::new(),
            if yes(p, "onlyChanged") && num(p, "totalCards") > 0 {
                "No cards changed for you since your last read."
            } else {
                "The board is empty. Create a card with whiteboard_card."
            }
            .into(),
        ])
    }
    lines.join("\n")
}
