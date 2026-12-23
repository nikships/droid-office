use super::{Dispatch, clip, list, text};
use serde_json::{Value, json};

pub(super) fn upgrade(p: &Value) -> Value {
    let path = text(&p["path"]);
    let voice = path == "/ws/voice";
    let reject = json!({"kind":"refuse","status":401});
    if !voice && path != "/ws" {
        return reject;
    }
    if p["guest"] == true {
        return if voice {
            reject
        } else {
            json!({"kind":"guest"})
        };
    }
    if text(&p["protocols"])
        .split(',')
        .any(|s| s.trim() == "droid-office-guest")
    {
        return reject;
    }
    let gate = &p["gate"];
    if gate["rebound"] == true {
        return json!({"kind":"refuse","status":403});
    }
    if gate["ok"] != true
        || (p["sameOrigin"] != true && !(gate["device"].is_object() && gate["header"] == true))
    {
        return reject;
    }
    let dashboard = gate["device"]["kind"] == "browser" || p["client"] == "dashboard";
    if p["companion"] != true && dashboard && p["ownPage"] != true {
        return reject;
    }
    json!({"kind":if voice{"voice"}else{"office"},"dashboard":dashboard})
}

pub(super) fn connect(p: &Value, landing: Option<&str>) -> Result<Value, String> {
    let mut random = [0u8; 5];
    getrandom::fill(&mut random).map_err(|e| e.to_string())?;
    let id = random
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let guest = p["guest"] == true;
    let device = p["device"].is_object();
    let phone = device && p["device"]["kind"] != "browser";
    let dashboard = guest || p["client"] == "dashboard" || (device && !phone);
    let surface = if guest {
        "guest"
    } else if phone {
        "android"
    } else if p["mac"] == true {
        "mac-companion"
    } else if dashboard {
        "dashboard"
    } else {
        "office"
    };
    let owner = p["ownPage"] == true && !guest;
    let floors = list(&p["floors"]);
    let wanted = &p["wanted"];
    let arrival = if guest {
        json!({"floor":landing})
    } else if wanted == "@roof" || floors.contains(wanted) {
        json!({"floor":wanted})
    } else {
        let mut a = json!({"floor":floors.first()});
        if !wanted.is_null() {
            a["removed"] = true.into();
        }
        a
    };
    let name = clip(text(&p["name"]), 24).trim();
    let peer = if guest {
        text(&p["guestName"]).to_owned()
    } else if name.is_empty() {
        format!("Guest {}", &id[..3])
    } else {
        name.to_owned()
    };
    Ok(
        json!({"id":id,"arrival":arrival,"ownPage":owner,"localOwner":owner&&!device,
        "surface":surface,"peer":{"name":peer},"phone":phone,"dashboard":dashboard,"quickCall":p["client"]=="quick-call"}),
    )
}

impl Dispatch {
    pub(super) fn admit(&mut self, p: &Value) -> Value {
        let request = clip(text(&p["requestId"]), 64);
        let msg = text(&p["type"]);
        let worker = p["worker"].as_str();
        let target = p["targetFloor"].as_str();
        let floor = p["floor"].as_str();
        let requested = p["requestFloor"].as_str().filter(|s| !s.is_empty());
        let denied = |why: &str| json!({"error":why,"requestId":request});
        if !request.is_empty() {
            if self.requests.contains(request) {
                return denied("That action was already received. It was not sent again.");
            }
            if self.requests.len() >= 4096 {
                return json!({"error":"Too many actions on this connection. Reconnect to continue.","requestId":request,"close":true});
            }
            self.requests.insert(request.to_string());
        }
        let cross = matches!(msg, "worker.answer" | "worker.fork" | "worker.kill")
            && worker.is_some_and(|w| w != "orchestrator");
        if !p["requestFloor"].is_null() && !p["requestFloor"].is_string() {
            return denied("The active floor changed. Nothing was sent.");
        }
        if let Some(id) = requested {
            if (cross && p["knownFloor"] != true) || (!cross && floor != Some(id)) {
                return denied("The active floor changed. Nothing was sent.");
            }
            if cross && target.is_some_and(|f| f != id) {
                return denied("That worker is not on that floor. Nothing was sent.");
            }
        }
        if !(request.is_empty() || (cross && requested.is_some()))
            && target.is_some()
            && floor != target
        {
            return denied("That worker is not on the active floor. Nothing was sent.");
        }
        let family = msg.split_once('.').map_or("", |(name, _)| name);
        let target = if worker == Some("orchestrator")
            && matches!(family, "worker" | "term" | "thread" | "changes")
        {
            "orchestrator"
        } else if p["cloud"] == true && matches!(family, "worker" | "term" | "changes") {
            "cloud"
        } else {
            "office"
        };
        json!({"target":target,"requestId":request})
    }
}

pub(super) fn answer(m: &Value) -> Value {
    let choices = m["choices"].is_array();
    let choice = m["choice"].is_number();
    let typed = m["text"].is_string();
    if m.get("choices").is_some() && !choices {
        return json!({"error":"Send checkbox selections as numbered choices."});
    }
    if (choice && (choices || typed)) || (!choice && !choices && !typed) {
        return json!({"error":"Send one choice, a checkbox selection, or a typed answer."});
    }
    let mut answer = json!({});
    if choice {
        answer["choice"] = m["choice"].clone();
    }
    if choices {
        answer["choices"] = m["choices"].clone();
    }
    if typed {
        answer["text"] = clip(text(&m["text"]), 20000).into();
    }
    json!({"answer":answer})
}

pub(super) fn queue(p: &Value) -> Value {
    let m = &p["message"];
    let action = text(&m["action"]);
    match action {
        "clear" => return json!({"action":"clear"}),
        "promote" | "delete" => (),
        _ => return json!({"error":"Unknown queue action."}),
    }
    let index = m["index"]
        .as_u64()
        .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991);
    let wanted = clip(text(&m["text"]), 20000);
    let delivery = match text(&m["group"]) {
        "queued" => Some("after_turn"),
        "steering" => Some("steering"),
        _ => None,
    };
    let items = list(&p["items"]);
    let pool = || {
        items
            .iter()
            .filter(|i| delivery.is_none_or(|d| i["source"] == "droid" && i["delivery"] == d))
    };
    let mut selected = index.and_then(|i| {
        if delivery.is_some() {
            pool().nth((i - 1) as usize)
        } else {
            pool().find(|e| e["index"] == i)
        }
    });
    if !wanted.is_empty() {
        let matches = |item: &Value| item["text"] == wanted || item["withoutImages"] == wanted;
        if index.is_none() {
            let mut exact = pool().filter(|item| matches(item));
            selected = exact.next();
            if exact.next().is_some() {
                selected = None;
            }
        }
        if !selected.is_some_and(matches) {
            return json!({"error":"That queued message changed. Read the queue again."});
        }
    }
    if delivery.is_some() && selected.is_none() {
        return json!({"error":"That queued message changed groups. Read the queue again."});
    }
    let Some(index) = selected.and_then(|i| i["index"].as_u64()).or(index) else {
        return json!({"error":"Choose a queued message first."});
    };
    json!({"action":action,"index":index})
}

// Apply backpressure before serializing a large frame. A stale terminal may
// only resume with a fresh checkpoint, never with an arbitrary suffix.
pub(super) fn delivery(p: &Value) -> Value {
    let mut send = Vec::new();
    let mut stale = Vec::new();
    let mut dropped = false;
    let via = text(&p["via"]);
    for (i, c) in list(&p["clients"]).iter().enumerate() {
        if c["open"] != true {
            continue;
        }
        let queued = c["queued"].as_u64().unwrap_or_default();
        match via {
            "terminal" if c["guest"] == true => continue,
            "terminal" if c["stale"] == true || queued > 8 * 1024 * 1024 => {
                stale.push(i);
                continue;
            }
            "floor" if c["floor"] != p["floor"] => continue,
            "away" if c["floor"] == p["floor"] => continue,
            "all" if c["id"] == p["except"] => continue,
            "all" | "floor" | "away" if p["droppable"] == true && queued > 4 * 1024 * 1024 => {
                dropped = true;
                continue;
            }
            "all" | "floor" | "away" | "terminal" => (),
            _ => continue,
        }
        send.push(i);
    }
    json!({"send":send,"stale":stale,"dropped":dropped})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actions_are_scoped_and_checked_before_routing() {
        let mut d = Dispatch::default();
        let msg = json!({"type":"worker.kill","requestId":"1","floor":"b","worker":"w","targetFloor":"a","requestFloor":"a","knownFloor":true,"cloud":true});
        assert_eq!(d.admit(&msg)["target"], "cloud");
        assert!(d.admit(&msg)["error"].is_string());
        let mut changed = msg;
        changed["type"] = "worker.prompt".into();
        assert!(Dispatch::default().admit(&changed)["error"].is_string());
    }
    #[test]
    fn upgrade_requires_origin_or_authenticated_device_header() {
        let mut p = json!({"path":"/ws","gate":{"ok":true,"device":{"kind":"phone"}}});
        assert_eq!(upgrade(&p)["status"], 401);
        p["gate"]["header"] = true.into();
        assert_eq!(upgrade(&p)["kind"], "office");
        p["protocols"] = "other, droid-office-guest".into();
        assert_eq!(upgrade(&p)["status"], 401);
        p["guest"] = true.into();
        p["path"] = "/ws/voice".into();
        assert_eq!(upgrade(&p)["status"], 401);
    }
    #[test]
    fn terminal_slow_clients_resync_before_more_data() {
        let result = delivery(
            &json!({"via":"terminal","clients":[{"open":true},{"open":true,"queued":8388609},{"open":true,"stale":true},{"open":true,"guest":true}]}),
        );
        assert_eq!(result, json!({"send":[0],"stale":[1,2],"dropped":false}));
    }
}
