use super::*;

// The server streams the actual session objects itself. Transfer only paths
// for the local alias comparison, never transcripts or model responses.
fn aliases(p: &Value) -> Value {
    let dir = &p["dir"];
    let paths = list(&p["paths"]);
    let physical = paths.iter().find(|v| &v[0] == dir).map(|v| &v[1]);
    let mut aliases = serde_json::Map::new();
    if p["library"] == true {
        for pair in paths {
            if pair[0] != pair[1] {
                aliases.insert(s(&pair[1]).into(), pair[0].clone());
            }
        }
    }
    let folders = list(&p["folders"])
        .iter()
        .enumerate()
        .filter_map(|(i, v)| (v == dir || Some(v) == physical).then_some(i))
        .collect::<Vec<_>>();
    let sessions = list(&p["sessions"])
        .iter()
        .enumerate()
        .filter_map(|(i, v)| (Some(v) == physical && v != dir).then_some(i))
        .collect::<Vec<_>>();
    let mut plan = json!({"folders":folders,"sessions":sessions});
    if p["library"] == true {
        plan["aliases"] = Value::Object(aliases);
    }
    plan
}
pub(super) fn call(action: &str, p: Value) -> Reply {
    Ok(match action {
        "redirect" => {
            json!({"location":format!("{}{}",s(&p["location"]),s(&p["search"])),"cache-control":"no-store","referrer-policy":"no-referrer"})
        }
        "script" => {
            json!({"content-type":"text/javascript; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"})
        }
        "bundleMissing" => error(
            503,
            "Companion bundle missing. Rebuild or update Droid Office.",
        ),
        "internal" => error(500, "Internal error"),
        "paired" => {
            let Some(name) = p.as_str().filter(|s| !s.is_empty()) else {
                return Ok(Value::Null);
            };
            json!(format!("📱 {name} paired with the office"))
        }
        "hello" => {
            let mut body = json!({"ok":true,"office":p["office"]});
            if let Some(id) = p.get("deviceId") {
                body["deviceId"] = id.clone();
            }
            ok(body)
        }
        "releaseFailed" => error(
            502,
            &format!(
                "The office couldn't read the newest release from GitHub: {}",
                s(&p)
            ),
        ),
        "conflict" => error(409, s(&p)),
        "unpaired" => ok(json!({"ok":true})),
        "forgot" => {
            if p == true {
                Value::Null
            } else {
                error(404, "No such phone")
            }
        }
        "voiceStatus" => json!(if p == true { 400 } else { 200 }),
        "webhook" => {
            if p["ok"] == true {
                Value::Null
            } else {
                error(502, p["error"].as_str().unwrap_or("Webhook test failed"))
            }
        }
        "reload" => {
            if s(&p).is_empty() {
                Value::Null
            } else {
                error(400, s(&p))
            }
        }
        "aliases" => aliases(&p),
        _ => return Err(format!("Unknown office response {action}")),
    })
}
