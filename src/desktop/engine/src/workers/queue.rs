//! Reconcile Droid screen previews with full pending messages before the host
//! drives the review UI. Ambiguous cross-group matches stay previews.
use super::{Value, json, rows, select, text};
use regex::Regex;
use std::{collections::HashSet, sync::LazyLock};

fn words(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn shown(row: &Value, first: &str) -> bool {
    let shown = words(text(&row["text"]));
    if shown.is_empty() {
        first.is_empty()
    } else if row["cut"] == true {
        first.starts_with(&shown)
    } else {
        first == shown
    }
}
fn delivery(v: &Value) -> &'static str {
    if v["group"] == "queued" {
        "after_turn"
    } else {
        "steering"
    }
}
fn message(index: usize, value: &Value, source: &str, timing: &str) -> Value {
    json!({"index":index+1,"text":value,"preview":false,"moreLines":0,"source":source,"delivery":timing})
}
pub fn resolve(p: &Value) -> Value {
    let now = p["now"].as_i64().unwrap_or_default();
    let grace = p["grace"].as_i64().unwrap_or_default();
    let screen = &p["droid"];
    let visible = rows(&screen["items"]);
    let more_steering = screen["moreSteering"].as_u64().unwrap_or_default();
    let more_queued = screen["moreQueued"].as_u64().unwrap_or_default();
    let hidden = |v: &Value| {
        if v["group"] == "queued" {
            more_queued > 0
        } else {
            more_steering > 0
        }
    };
    let flight = rows(&p["inFlight"]);
    let typing: HashSet<_> = flight.iter().map(|f| text(&f["text"])).collect();
    let mut resolved = vec![];
    for (i, body) in rows(&p["outbox"]).iter().enumerate() {
        let mut item = message(i, body, "outbox", "next_step");
        item["outboxIndex"] = json!(i);
        resolved.push(item);
    }
    let mut sent = rows(&p["sent"]).to_vec();
    let first: Vec<_> = sent
        .iter()
        .map(|s| {
            words(
                text(&s["text"])
                    .lines()
                    .find(|line| !line.trim().is_empty())
                    .unwrap_or_default(),
            )
        })
        .collect();
    let mut used = vec![false; sent.len()];
    let mut matches = vec![None; visible.len()];
    for (i, row) in visible.iter().enumerate() {
        if let Some(j) = (0..sent.len())
            .find(|&j| !used[j] && row["group"] == sent[j]["group"] && shown(row, &first[j]))
        {
            matches[i] = Some(j);
            used[j] = true;
        }
    }
    let unmatched: Vec<_> = (0..visible.len())
        .filter(|&i| matches[i].is_none())
        .collect();
    for &i in &unmatched {
        let mut candidates = (0..sent.len())
            .filter(|&j| !used[j] && !hidden(&sent[j]) && shown(&visible[i], &first[j]));
        let Some(j) = candidates.next() else {
            continue;
        };
        if candidates.next().is_none()
            && !unmatched
                .iter()
                .any(|&k| k != i && shown(&visible[k], &first[j]))
        {
            matches[i] = Some(j);
            used[j] = true;
        }
    }
    for (i, row) in visible.iter().enumerate() {
        let mut item = message(resolved.len(), &row["text"], "droid", delivery(row));
        item["droidIndex"] = json!(i);
        if let Some(j) = matches[i] {
            sent[j]["seen"] = json!(now);
            sent[j]["group"] = row["group"].clone();
            item["text"] = sent[j]["text"].clone();
            item["sentId"] = sent[j]["id"].clone();
        } else {
            item["preview"] =
                json!(row["cut"] == true || row["more"].as_u64().unwrap_or_default() > 0);
            item["moreLines"] = row["more"].clone();
        }
        resolved.push(item);
    }
    let mut kept = vec![];
    for (j, receipt) in sent.into_iter().enumerate() {
        if !used[j] && !typing.contains(text(&receipt["text"])) && !hidden(&receipt) {
            let age = now.saturating_sub(receipt["at"].as_i64().unwrap_or_default());
            if !screen.is_null() && (!receipt["seen"].is_null() || age >= grace) {
                continue;
            }
            let mut item = message(
                resolved.len(),
                &receipt["text"],
                "droid",
                delivery(&receipt),
            );
            item["sentId"] = receipt["id"].clone();
            resolved.push(item);
        }
        kept.push(receipt);
    }
    for (i, f) in flight.iter().enumerate() {
        let mut item = message(
            resolved.len(),
            &f["text"],
            "droid",
            if f["queued"] == true {
                "after_turn"
            } else {
                "steering"
            },
        );
        item["inFlightIndex"] = json!(i);
        resolved.push(item);
    }
    let items: Vec<_> = resolved
        .iter()
        .map(|item| {
            select(
                item,
                &[
                    "index",
                    "text",
                    "preview",
                    "moreLines",
                    "source",
                    "delivery",
                ],
            )
        })
        .collect();
    let count = (items.len() as u64)
        .saturating_add(more_steering)
        .saturating_add(more_queued);
    json!({"count":count,"items":items,"moreSteering":more_steering,"moreQueued":more_queued,"resolved":resolved,"keptSent":kept})
}

pub fn blocking(p: &Value) -> Value {
    static WATCH: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\bgh\s+(?:run\s+watch\b|pr\s+checks\b[^\n;|&]*--watch\b)|\bglab\s+ci\s+(?:status|trace)\b[^\n;|&]*--(?:wait|live)\b|\bkubectl\s+(?:wait\b|logs\b[^\n;|&]*-f\b|rollout\s+status\b)|\bdocker\s+(?:compose\s+)?logs\b[^\n;|&]*-f\b|\btail\s+(?:-[^\n;|&]*f\b|--follow\b)|(?:^|[;&|]\s*)watch\s+\S|(?:^|[;&|]\s*)sleep\s+(?:[5-9]|\d{2,})(?:\.\d+)?\b|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|watch)\b").unwrap()
    });
    let now = p["now"].as_i64().unwrap_or_default();
    let mut picked = Value::Null;
    for call in rows(&p["calls"]) {
        let elapsed = now
            .saturating_sub(call["startedAt"].as_i64().unwrap_or_default())
            .max(0);
        let command = if matches!(text(&call["tool"]), "Execute" | "Bash") {
            let input = &call["input"];
            let flat = words(
                input["command"]
                    .as_str()
                    .unwrap_or_else(|| text(&input["cmd"])),
            );
            if flat.encode_utf16().count() > 120 {
                format!("{}…", super::persistence::prefix(&flat, 119))
            } else {
                flat
            }
        } else {
            String::new()
        };
        let watch = !command.is_empty() && WATCH.is_match(&command);
        if !watch && elapsed < p["blockingMs"].as_i64().unwrap_or_default() {
            continue;
        }
        if picked.is_null()
            || (watch && picked["reason"] != "watch_command")
            || elapsed > picked["runningForMs"].as_i64().unwrap_or_default()
        {
            picked = json!({"tool":call["tool"],"reason":if watch{"watch_command"}else{"long_running"},"runningForMs":elapsed});
            if !command.is_empty() {
                picked["command"] = json!(command);
            }
        }
    }
    picked
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ambiguous_prefix_does_not_consume_hidden_queued_receipts() {
        let pending = json!({"sent":[{"text":"go alpha","group":"queued","at":1,"id":1},{"text":"go beta","group":"queued","at":1,"id":2}],
            "now":10000,"grace":4000,"droid":{"moreQueued":2,"items":[{"text":"go","group":"steering","cut":true,"more":0}]}});
        let state = resolve(&pending);
        assert_eq!(state["count"], 3);
        assert_eq!(state["items"][0]["preview"], true);
        assert_eq!(rows(&state["keptSent"]).len(), 2);
    }
}
