use super::*;
pub(super) fn policy(action: &str, p: Value) -> Reply {
    if action != "guest.owner" {
        return Access::Policy.call(action, p);
    }
    let mut plan = Access::Policy.call(action, p.clone())?;
    if plan["route"] == "create" {
        let input = &p["body"];
        let mut data = json!({});
        for key in [
            "label", "preset", "floorId", "floorIds", "workerId", "expiry",
        ] {
            if let Some(value) = input.get(key) {
                data[key] = value.clone();
            }
        }
        if data["expiry"].is_null() {
            data["expiry"] = json!("never");
        }
        plan["input"] = data;
    }
    Ok(plan)
}
fn targets(p: &Value) -> Value {
    Value::Array(
        list(p)
            .iter()
            .map(|f| {
                let workers = list(&f["workers"])
                    .iter()
                    .filter(|w| w["kind"] != "shell")
                    .map(|w| json!({"id":w["id"],"name":w["name"]}))
                    .collect::<Vec<_>>();
                json!({"id":f["id"],"name":f["name"],"workers":workers})
            })
            .collect(),
    )
}
fn target(p: &Value) -> Value {
    if p["mission"] == true {
        return json!({"kind":"missionControl"});
    }
    if !p["floorId"].is_string() {
        return json!({"kind":"floor"});
    }
    let mut out = json!({"kind":"floor","floorId":p["floorId"],"floorName":p["floorName"]});
    if p["workerId"].is_string() {
        out["kind"] = json!("worker");
        out["workerId"] = p["workerId"].clone();
        out["workerName"] = p["workerName"].clone();
    }
    out
}
fn refusal(p: &Value) -> Value {
    let status = match s(&p["reason"]) {
        "expired" | "revoked" => 410,
        "disabled" => 403,
        _ => 401,
    };
    let mut out =
        json!({"status":status,"body":{"ok":false,"reason":p["reason"],"error":p["message"]}});
    if let Some(ms) = p["retryAfterMs"].as_f64().filter(|v| *v != 0.0) {
        out["status"] = json!(429);
        out["headers"] = json!({"retry-after":(ms/1000.0).ceil().to_string()});
    }
    out
}
pub(super) fn call(action: &str, p: &Value) -> Reply {
    Ok(match action {
        "refuse" => refusal(p),
        "headers" => json!({"x-content-type-options":"nosniff","referrer-policy":"no-referrer"}),
        "frame" => json!({"x-frame-options":"DENY"}),
        "hello" => ok(json!({"ok":true,"session":p})),
        "target" => target(p),
        "targets" => targets(p),
        "record" => json!(p.as_u64().is_some_and(|code| code < 300)),
        "audit" => {
            let limit = p["limit"]
                .as_f64()
                .unwrap_or(50.0)
                .min(p["max"].as_f64().unwrap_or(100.0));
            let mut opts = json!({"limit":limit});
            if !s(&p["before"]).is_empty() {
                opts["before"] = p["before"].clone();
            }
            opts
        }
        "state" => {
            json!({"manage":p["manage"],"on":p["on"],"transport":p["transport"],"links":p["links"],"guests":p["guests"],"max":p["max"],"targets":targets(&p["floors"])})
        }
        "updating" => error(503, "This office is updating. Try again in a minute."),
        "json" => error(400, "Send JSON"),
        "inactive" => error(404, "No such active share link"),
        "internal" => error(500, "Something went wrong"),
        _ => return Err(format!("Unknown guest response {action}")),
    })
}
