//! The browser and server share the tier catalog. Billing data may be unavailable
//! for Enterprise plans. Missing, stale or unreadable windows never deny a hire.
use super::*;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
const LIMITS: &str = "Factory returned unreadable billing limits.";
const WINDOWS: &str = "Factory returned unreadable billing windows.";
const KEYS: [(&str, &str); 3] = [
    ("fiveHour", "5-hour"),
    ("weekly", "Weekly"),
    ("monthly", "Monthly"),
];
const UNAVAILABLE: &str =
    "Factory has no active subscription. Choose a custom model or renew the Factory subscription.";
fn ms(s: &Value) -> Option<i64> {
    let t = OffsetDateTime::parse(s.as_str()?, &Rfc3339).ok()?;
    Some(t.unix_timestamp_nanos().div_euclid(1_000_000) as i64)
}
fn nonnegative(v: &Value) -> bool {
    v.as_f64().is_some_and(|n| n >= 0.)
}
fn preference(v: &Value) -> bool {
    matches!(v.as_str(), Some("droidCore" | "extraUsage"))
}
fn normalize(v: &Value, now: &Value) -> Reply {
    if !v["usesTokenRateLimitsBilling"].is_boolean()
        || !v["hasActiveSubscription"].is_boolean()
        || !(v["limits"].is_null() || v["limits"].is_object())
    {
        return Err(LIMITS.into());
    }
    let mut limits = json!({});
    for tier in ["standard", "core"] {
        let raw = &v["limits"][tier];
        if raw.is_null() {
            continue;
        }
        for (key, _) in KEYS {
            let w = &raw[key];
            if !w.is_object() {
                return Err(LIMITS.into());
            }
            if !nonnegative(&w["usedPercent"])
                || !w
                    .get("windowEnd")
                    .is_some_and(|t| t.is_null() || ms(t).is_some())
                || !w
                    .get("secondsRemaining")
                    .is_some_and(|t| t.is_null() || nonnegative(t))
            {
                return Err(WINDOWS.into());
            }
            limits[tier][key] = json!({"usedPercent":w["usedPercent"],"windowEnd":w["windowEnd"],"secondsRemaining":w["secondsRemaining"]});
        }
    }
    let pref = &v["overagePreference"];
    if !pref.is_null() && !preference(pref) {
        return Err("Factory returned an unknown overage preference.".into());
    }
    let balance = &v["extraUsageBalanceCents"];
    if !balance.is_null() && !nonnegative(balance) {
        return Err(LIMITS.into());
    }
    Ok(
        json!({"usesTokenRateLimitsBilling":v["usesTokenRateLimitsBilling"],"hasActiveSubscription":v["hasActiveSubscription"],
 "limits":limits,"overagePreference":pref,"canManageOverage":v["canManageOverage"]==true,"extraUsageBalanceCents":balance.as_f64().unwrap_or_default(),
 "extraUsageAllowed":v["extraUsageAllowed"]==true,"fetchedAt":now,"error":null}),
    )
}
fn windows(s: &Value, tier: &str) -> Vec<Value> {
    let raw = &s["limits"][tier];
    if !raw.is_object() {
        return vec![];
    }
    KEYS.iter()
        .map(|&(key, name)| {
            let w = &raw[key];
            let reset = ms(&w["windowEnd"]).map(|n| n as f64).or_else(|| {
                Some(s["fetchedAt"].as_f64()? + w["secondsRemaining"].as_f64()? * 1000.)
            });
            json!({"name":name,"usedPercent":w["usedPercent"],"resetsAt":reset})
        })
        .collect()
}
fn availability(p: &Value) -> Value {
    let s = &p["limits"];
    let tier = text(p, "tier");
    let now = p["now"].as_f64().unwrap_or_default();
    if !matches!(tier, "standard" | "core")
        || p["connected"] != true
        || p["rejected"] == true
        || !text(s, "error").is_empty()
        || !s["fetchedAt"].is_number()
    {
        return Value::Null;
    }
    let hint = text(p, "hint");
    let mut result =
        json!({"tier":tier,"overageHint":hint,"until":null,"window":"","state":"ok","reason":""});
    if s["hasActiveSubscription"] == false {
        result["state"] = json!("unavailable");
        result["reason"] = json!(UNAVAILABLE);
        return result;
    }
    if s["usesTokenRateLimitsBilling"] != true
        || !s["limits"]["standard"].is_object()
        || !s["limits"][tier].is_object()
    {
        return Value::Null;
    }
    let until = |w: &Value| w["resetsAt"].as_f64().unwrap_or(f64::INFINITY);
    let mut spent = windows(s, tier)
        .into_iter()
        .filter(|w| w["usedPercent"].as_f64().is_some_and(|n| n >= 100.) && until(w) > now)
        .collect::<Vec<_>>();
    if spent.is_empty() {
        return result;
    }
    if tier == "standard"
        && s["overagePreference"] == "extraUsage"
        && s["extraUsageAllowed"] == true
        && s["extraUsageBalanceCents"].as_f64().is_some_and(|v| v > 0.)
    {
        result["reason"] = json!("Factory Standard limits reached; using Extra Usage.");
        return result;
    }
    spent.sort_by(|a, b| until(a).total_cmp(&until(b)));
    let first = &spent[0];
    let label = if tier == "core" {
        "Droid Core"
    } else {
        "Standard"
    };
    let reset = first["resetsAt"]
        .as_f64()
        .map(|t| format!(" Recheck in {}m.", ((t - now) / 60000.).ceil().max(1.)))
        .unwrap_or_default();
    let names = spent
        .iter()
        .map(|w| text(w, "name"))
        .collect::<Vec<_>>()
        .join(", ");
    result["state"] = json!("exhausted");
    result["window"] = first["name"].clone();
    result["until"] = first["resetsAt"].clone();
    result["reason"] = json!(format!(
        "Factory {label} {names} limit reached.{reset} {hint}"
    ));
    result
}
pub(super) fn call(a: &str, p: &Value) -> Reply {
    Ok(match a {
        "read" => return normalize(&p["raw"], &p["now"]),
        "windows" => Value::Array(windows(&p["limits"], text(p, "tier"))),
        "availability" => availability(p),
        "gate" => {
            let v = availability(p);
            match text(&v, "state") {
                "unavailable" => json!(UNAVAILABLE),
                "exhausted" => json!(format!(
                    "Factory {} limit reached.",
                    text(&v, "window").to_ascii_lowercase()
                )),
                _ => Value::Null,
            }
        }
        "manage" => json!(
            p["canManageOverage"] == true
                && p["fetchedAt"].is_number()
                && text(p, "error").is_empty()
        ),
        "preference" => json!(preference(p)),
        _ => return Err("Unknown billing operation".into()),
    })
}
