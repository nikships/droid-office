//! Patches are optional. When the client would need a different sort order
//! or no rows overlap, send a full page instead.
use super::{Page, Value, array, json, text};
use std::collections::{HashMap, HashSet};

fn diff_rows(p: &Value, n: &Value, delta: &mut Value) {
    if p.is_null() && n.is_null() {
        delta["presentationMode"] = json!("same");
    } else if n.is_null() {
        delta["presentationMode"] = json!("none");
    } else if p.is_null() || p["version"] != n["version"] {
        delta["presentationMode"] = json!("replace");
        delta["presentation"] = n.clone();
    } else if p["rows"] == n["rows"] {
        delta["presentationMode"] = json!("same");
    } else {
        let old = array(&p["rows"]);
        let rows = array(&n["rows"]);
        let keep = old.iter().zip(rows).take_while(|(a, b)| a == b).count();
        let index: HashMap<_, _> = old
            .iter()
            .enumerate()
            .skip(keep)
            .map(|(i, r)| (text(&r["id"]), i))
            .collect();
        let mut tail: Vec<Value> = vec![];
        for row in rows.iter().skip(keep) {
            if let Some(&i) = index.get(text(&row["id"])).filter(|&&i| old[i] == *row) {
                if let Some(last) = tail.last_mut()
                    && last["op"] == "keep"
                {
                    let count = last["count"].as_u64().unwrap_or(1);
                    if last["prevIndex"].as_u64().unwrap_or_default() + count == i as u64 {
                        last["count"] = json!(count + 1);
                        continue;
                    }
                }
                tail.push(json!({"op":"keep","prevIndex":i}));
            } else {
                tail.push(json!({"op":"row","row":row}));
            }
        }
        delta["presentationMode"] = json!("patch");
        delta["presentationVersion"] = n["version"].clone();
        delta["keepRows"] = json!(keep);
        delta["rowsTail"] = Value::Array(tail);
    }
}

fn seq(e: &Value) -> i64 {
    e["seq"].as_i64().unwrap_or_default()
}
pub(super) fn patch(prev: &Page, next: &Page, mut envelope: Value) -> Option<Value> {
    let p = &prev.state;
    let n = &next.state;
    if p["sessionId"] != n["sessionId"] || p["error"] != n["error"] || !text(&n["error"]).is_empty()
    {
        return None;
    }
    let old = array(&p["entries"]);
    let entries = array(&n["entries"]);
    // Equal seq would require matching each client's localeCompare.
    if entries
        .windows(2)
        .any(|pair| seq(&pair[0]) >= seq(&pair[1]))
    {
        return None;
    }
    let index: HashMap<_, _> = old
        .iter()
        .map(|entry| (text(&entry["id"]), entry))
        .collect();
    let ids: HashSet<_> = entries.iter().map(|e| text(&e["id"])).collect();
    if ids.len() != entries.len() || old.len() != index.len() {
        return None;
    }
    let drop = entries
        .first()
        .map(seq)
        .filter(|&s| old.first().is_some_and(|e| seq(e) < s));
    let retained = |e: &Value| drop.is_none_or(|s| seq(e) >= s);
    let removed: Vec<_> = old
        .iter()
        .filter(|e| retained(e) && !ids.contains(text(&e["id"])))
        .map(|e| &e["id"])
        .collect();
    let mut overlap = false;
    let mut added = vec![];
    for e in entries {
        if let Some(&original) = index.get(text(&e["id"])).filter(|v| retained(v)) {
            overlap = true;
            if original == e {
                continue;
            }
        }
        added.push(e);
    }
    if !entries.is_empty() && !overlap {
        return None;
    }
    envelope["t"] = json!("thread.delta");
    envelope["baseRev"] = json!(prev.rev);
    envelope["rev"] = json!(next.rev);
    envelope["hasMore"] = n["hasMore"].clone();
    if !n["sessionId"].is_null() {
        envelope["sessionId"] = n["sessionId"].clone()
    }
    if let Some(drop) = drop {
        envelope["dropBeforeSeq"] = json!(drop)
    }
    if !removed.is_empty() {
        envelope["removedIds"] = json!(removed)
    }
    if !added.is_empty() {
        envelope["addedEntries"] = json!(added)
    }
    diff_rows(&p["presentation"], &n["presentation"], &mut envelope);
    Some(envelope)
}
