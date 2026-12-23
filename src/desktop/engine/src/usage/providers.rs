use super::*;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
pub(super) const PREFIX: &str = "custom:droidproxy:";
pub(super) fn provider(key: &str) -> Option<&'static str> {
    Some(match key {
        "claude" => "Claude",
        "codex" => "ChatGPT",
        "antigravity" => "Antigravity",
        "kimi" => "Kimi",
        "junie" => "Junie",
        "grok" => "Grok",
        "copilot" => "GitHub Copilot",
        "meta" => "Meta",
        _ => return None,
    })
}
fn time(v: &Value) -> Option<i64> {
    let t = OffsetDateTime::parse(v.as_str()?, &Rfc3339).ok()?;
    Some(t.unix_timestamp_nanos().div_euclid(1_000_000) as i64)
}
pub(super) fn windows(a: &Value) -> Value {
    let pct = |v: &Value| v.as_f64().map(|n| n.clamp(0., 100.));
    Value::Array(
        list(&a["windows"])
            .iter()
            .filter_map(|w| {
                let name = w["name"].as_str()?;
                let used = pct(&w["used_percent"])
                    .or_else(|| pct(&w["remaining_percent"]).map(|n| 100. - n))?;
                Some(json!({"name":name,"usedPercent":used,"resetsAt":time(&w["resets_at"])}))
            })
            .collect(),
    )
}
fn account(id: &str, label: &str, flags: &Value, reading: &Value, raw: &Value) -> Value {
    let mut out = json!({"id":id,"label":label,"expired":flags["expired"]==true,"disabled":flags["disabled"]==true,"windows":windows(reading)});
    if !reading.is_null()
        && let Some(at) = time(&reading["as_of"]).or_else(|| time(&raw["generated_at"]))
    {
        out["usageUpdatedAt"] = json!(at);
    }
    if !text(reading, "error").is_empty() {
        out["usageError"] = reading["error"].clone();
    }
    out
}
pub(super) fn providers(status: &Value, usage: &Value, at: i64) -> Value {
    let mut result = vec![];
    for p in list(&status["providers"]) {
        let key = text(p, "key");
        if provider(key).is_none() {
            continue;
        }
        let mut accounts = vec![];
        for a in list(&p["accounts"]) {
            let Some(id) = a["id"].as_str() else { continue };
            let label = a["label"].as_str().filter(|s| !s.is_empty()).unwrap_or(id);
            let mut mine = list(&usage["accounts"])
                .iter()
                .filter(|v| v["provider"] == key);
            let matched = mine
                .clone()
                .find(|u| u["id"] == id)
                .or_else(|| {
                    mine.find(|u| {
                        !label.is_empty()
                            && text(u, "account").to_lowercase() == label.to_lowercase()
                    })
                })
                .unwrap_or(&Value::Null);
            accounts.push(account(id, label, a, matched, usage));
        }
        let connect = match text(p, "connect") {
            v @ ("browser" | "device") => v,
            _ => "app",
        };
        let name = p["name"].as_str().filter(|s| !s.is_empty()).unwrap_or(key);
        let mut out = json!({"key":key,"name":name,"enabled":p["enabled"]!=false,"connect":connect,"accounts":accounts});
        let c = &p["connecting"];
        if c.is_object() {
            let mut connecting = json!({"since":time(&c["started_at"]).unwrap_or(at)});
            for (k, to) in [
                ("user_code", "code"),
                ("verification_uri", "url"),
                ("error", "error"),
            ] {
                if !text(c, k).is_empty() {
                    connecting[to] = c[k].clone();
                }
            }
            out["connecting"] = connecting;
        }
        result.push(out);
    }
    Value::Array(result)
}
pub(super) fn legacy(usage: &Value) -> Value {
    let mut by = Map::new();
    for a in list(&usage["accounts"]) {
        let key = text(a, "provider");
        let Some(name) = provider(key) else { continue };
        let p = by.entry(key).or_insert_with(
            || json!({"key":key,"name":name,"enabled":true,"connect":"app","accounts":[]}),
        );
        let accounts = p["accounts"].as_array_mut().unwrap();
        let fallback = format!("{key}-{}", accounts.len() + 1);
        let id = a["id"]
            .as_str()
            .or_else(|| a["account"].as_str())
            .unwrap_or(&fallback);
        let label = a["account"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(id);
        accounts.push(account(id, label, &Value::Null, a, usage));
    }
    Value::Array(by.into_iter().map(|(_, v)| v).collect())
}
pub(super) fn strip(name: &str) -> &str {
    if name
        .get(..11)
        .is_some_and(|s| s.eq_ignore_ascii_case("DroidProxy:"))
    {
        name[11..].trim_start()
    } else {
        name
    }
}
pub(super) fn models(raw: &Value) -> Value {
    let mut out = json!({"names":{},"providers":{},"availability":{},"served":[]});
    for m in list(&raw["models"]) {
        let Some(id) = m["id"].as_str().filter(|s| safe(s)) else {
            continue;
        };
        out["served"].as_array_mut().unwrap().push(json!(id));
        let key = text(m, "provider");
        if provider(key).is_some() {
            out["providers"][id] = json!(key);
        }
        if let Some(name) = m["name"].as_str().filter(|s| !s.is_empty()) {
            out["names"][id] = json!(strip(name));
        }
        if !id.starts_with(PREFIX) {
            continue;
        }
        let a = &m["availability"];
        out["availability"][id] = match text(a, "state") {
            "ok" => json!({"state":"ok"}),
            "exhausted" => {
                let window = a["window"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("usage");
                let mut e = json!({"state":"exhausted","until":time(&a["until"]),"window":window});
                if !text(a, "account").is_empty() {
                    e["account"] = a["account"].clone();
                }
                e
            }
            state @ ("signed-out" | "disabled") if provider(key).is_some() => {
                json!({"state":state,"provider":key})
            }
            _ => continue,
        };
    }
    out
}
pub(super) fn live(p: &Value) -> impl Iterator<Item = &Value> {
    list(&p["accounts"])
        .iter()
        .filter(|a| a["disabled"] != true && a["expired"] != true)
}
pub(super) fn covers(name: &str, model: &str) -> bool {
    let name = name.trim_end().to_ascii_lowercase();
    !["opus", "sonnet"].iter().any(|family| {
        name.ends_with(&format!("({family})")) && !model.to_ascii_lowercase().contains(family)
    })
}
pub(super) fn usage(p: &Value, model: &str, at: i64) -> Value {
    if !model.starts_with(PREFIX) || p["enabled"] != true {
        return Value::Null;
    }
    let mut out = json!({"provider":p["key"],"accounts":0,"windows":[],"at":at});
    let mut best = -1;
    let mut accounts = 0;
    let mut error = None;
    for a in live(p) {
        accounts += 1;
        if error.is_none() {
            error = a["usageError"].as_str().filter(|s| !s.is_empty());
        }
        let mut left = 101;
        let mut windows = vec![];
        for w in list(&a["windows"]) {
            if !covers(text(w, "name"), model) {
                continue;
            }
            let Some(n) = w["usedPercent"].as_f64() else {
                continue;
            };
            let amount = (100. - n).round().clamp(0., 100.) as i32;
            left = left.min(amount);
            windows.push(json!({"name":w["name"],"leftPercent":amount,"resetsAt":w["resetsAt"]}));
        }
        if !windows.is_empty() && left > best {
            best = left;
            out["windows"] = Value::Array(windows);
            out.as_object_mut().unwrap().remove("updatedAt");
            if a["usageUpdatedAt"].is_number() {
                out["updatedAt"] = a["usageUpdatedAt"].clone();
            }
        }
    }
    if accounts == 0 {
        return Value::Null;
    }
    out["accounts"] = json!(accounts);
    if best < 0 {
        out["unreadable"] = json!(error.unwrap_or("the plan reports no usage"));
    }
    out
}
