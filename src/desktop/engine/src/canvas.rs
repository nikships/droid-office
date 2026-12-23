//! Server-side Whiteboard transaction and presentation effects. The shared
//! operation reducer is also used by optimistic clients. Here we only plan
//! side effects for accepted, durable changes and project visible responses.
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
mod checkout;
mod markdown;
mod present;
#[derive(Default)]
pub struct Canvas {
    presenter: present::Presenter,
    edit: Option<markdown::Edit>,
    caps: HashMap<String, String>,
    by_id: Value,
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn n(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn line(txt: &str) -> String {
    txt.split(|c: char| c.is_control() || c.is_whitespace() || c == '\u{feff}')
        .filter(|piece| !piece.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}
fn preview(p: &Value) -> String {
    let since = n(&p["since"]);
    let mut latest = None;
    let mut rev = since;
    for thread in list(&p["threads"]) {
        for msg in list(&thread["messages"]) {
            let at = n(&msg["stamp"]["rev"]);
            if msg["author"]["kind"] == "owner"
                && msg["stamp"]["author"]["kind"] == "owner"
                && at > since
                && at >= rev
            {
                rev = at;
                latest = Some((thread, msg));
            }
        }
    }
    let title = format!("Title: {}", line(s(&p["title"])));
    let Some((thread, msg)) = latest else {
        return title;
    };
    let resolved = if thread["resolved"] == true {
        ", resolved"
    } else {
        ""
    };
    let body = line(s(&msg["text"]));
    let mut chars = body.chars();
    let mut comment: String = chars.by_ref().take(400).collect();
    if chars.next().is_some() {
        comment.push('…')
    }
    format!(
        "{title}\nLatest unread comment ({}/{}{resolved}): {comment}",
        s(&thread["id"]),
        s(&msg["id"])
    )
}
fn ack(p: &Value) -> Value {
    let out = &p["out"];
    let mut update = json!({"kind":out["kind"],"epoch":p["epoch"],"seq":p["seq"]});
    let mut error = Value::Null;
    let mut press = false;
    if out["kind"] == "ack" {
        update["rev"] = out["rev"].clone();
        if out["duplicate"] == true {
            error = json!("Already applied")
        } else {
            press = true
        }
    } else {
        update["reason"] = out["reason"].clone();
        if out["reason"] == "expired" {
            error = json!("Expired")
        } else {
            update["error"] = out["error"].clone();
            error = out["error"]["message"].clone();
        }
    }
    json!({"msg":{"t":"whiteboard","floor":p["floor"],"update":update},"error":error,"press":press})
}
fn post(p: &Value) -> Value {
    let mut before = list(&p["before"])
        .iter()
        .map(|c| (s(&c["id"]), c))
        .collect::<HashMap<_, _>>();
    let mut fresh = Vec::new();
    let mut changed = Vec::new();
    let mut check = HashSet::new();
    for card in list(&p["after"]) {
        let id = s(&card["id"]);
        let old = before.remove(id);
        if old.is_none() {
            fresh.push(id)
        }
        if old.is_none_or(|v| v["key"] != card["key"]) {
            changed.push(id)
        }
        if card["linked"] == true
            && matches!(s(&card["format"]), "markdown" | "image" | "video")
            && old.is_none_or(|v| v["title"] != card["title"])
        {
            check.insert(id);
        }
    }
    let removed = list(&p["before"])
        .iter()
        .map(|v| s(&v["id"]))
        .filter(|id| before.contains_key(id))
        .collect::<Vec<_>>();
    let (mut links, mut apps, mut prune) = (false, false, false);
    let mut recheck = vec![];
    for op in list(&p["ops"]) {
        match s(&op["op"]) {
            "prune" => continue,
            "card.link" | "card.rm" => {
                links = true;
                apps = true;
            }
            "card.create" => links = true,
            "card.title" if check.contains(s(&op["card"])) => recheck.push(&op["card"]),
            _ => {}
        }
        prune = true;
    }
    json!({"links":links,"apps":apps,"fresh":fresh,"changed":changed,"removed":removed,"recheck":recheck,"prune":prune})
}
fn marks(p: &Value) -> Value {
    if p["current"] != p["key"] {
        return Value::Null;
    }
    let seen = list(&p["marks"])
        .iter()
        .map(|m| (s(&m["id"]), m["detached"] == true))
        .collect::<HashMap<_, _>>();
    let changed = list(&p["resolved"])
        .iter()
        .filter(|m| {
            seen.get(s(&m["id"]))
                .is_some_and(|old| *old != (m["detached"] == true))
        })
        .collect::<Vec<_>>();
    if changed.is_empty() {
        return Value::Null;
    }
    json!({"op":"marks.resolve","card":p["key"]["card"],"marks":changed})
}
fn guard(p: &Value) -> Value {
    let Some(ops) = p.as_array() else {
        return json!({"index":-1,"reason":"The envelope needs a list of operations"});
    };
    for (i, op) in ops.iter().enumerate() {
        let name = s(&op["op"]);
        if matches!(name, "card.link" | "prune" | "reader.forget")
            || (name == "card.content" && op["viaLink"] == true)
        {
            return json!({"index":i,"op":name,"reason":"only the office itself makes this change (it's how links, pruning and dismissed workers are kept)"});
        }
    }
    Value::Null
}
impl Canvas {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            presenter: present::Presenter::new(&init),
            ..Self::default()
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if let Some(action) = action.strip_prefix("checkout.") {
            return checkout::call(action, &p);
        }
        if let Some(action) = action.strip_prefix("present.") {
            return self.presenter.call(action, &p);
        }
        if let Some(action) = action.strip_prefix("markdown.") {
            return markdown::call(&mut self.edit, action, &p);
        }
        Ok(match action {
            "index" => {
                let pairs = p.as_object().ok_or("Invalid card capabilities")?;
                self.caps = pairs
                    .iter()
                    .map(|(id, cap)| (s(cap).into(), id.clone()))
                    .collect();
                self.by_id = p;
                Value::Null
            }
            "held" => json!(self.caps.get(s(&p))),
            "allCaps" => self.by_id.clone(),
            "post" => post(&p),
            "marks" => marks(&p),
            "guard" => guard(&p),
            "ack" => ack(&p),
            "preview" => json!(preview(&p)),
            "cap" => {
                use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
                let mut bytes = [0u8; 24];
                getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
                json!(format!("s{}", URL_SAFE_NO_PAD.encode(bytes)))
            }
            _ => return Err(format!("Unknown canvas action {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_receipt_per_original_connection_and_no_cross_floor_delivery() {
        let mut c=Canvas::new(json!({"placements":["opened","notice","deferred","unknown"],"cardMs":30000,"floorMs":10000})).unwrap();
        let tab = |token: u64| json!({"token":token,"dashboard":true,"guest":false,"phone":false,"open":true,"floor":"a"});
        let mut guest = tab(3);
        guest["guest"] = json!(true);
        let request = json!({"enabled":true,"now":5000,"floor":"a","card":"c","receipt":"r","clients":[tab(1),tab(2),guest]});
        let sent = c.call("present.dispatch", request.clone()).unwrap();
        assert_eq!(sent["recipients"], json!([0, 1]));
        assert_eq!(
            c.call("present.dispatch", request).unwrap()["scope"],
            "card"
        );
        let receive = |client: Value, placement: &str| json!({"receipt":"r","client":client,"placement":placement});
        let mut switched = tab(2);
        switched["floor"] = json!("b");
        for response in [
            receive(tab(1), "notice"),
            receive(tab(1), "opened"),
            receive(switched, "opened"),
            receive(tab(4), "opened"),
        ] {
            assert_eq!(c.call("present.receive", response).unwrap(), Value::Null);
        }
        assert_eq!(
            c.call("present.receive", receive(tab(2), "deferred"))
                .unwrap(),
            "notice"
        );
        assert_eq!(
            c.call("present.timeout", json!({"receipt":"r"})).unwrap(),
            Value::Null
        );
    }
    #[test]
    fn edit_uses_staged_file_and_rechecks_disk_before_publish() {
        use sha2::{Digest, Sha256};
        use std::fs;
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join(".droid-office/cards/w1");
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("page.md");
        fs::write(&file, b"initial").unwrap();
        let link = json!({"path":file,"author":{"kind":"owner"},"status":"ok"});
        let mut c = Canvas::default();
        let req = json!({"link":link,"file":file,"bases":[temp.path()],"format":"markdown","max":200,"req":{"baseLink":link,"baseHash":format!("{:x}",Sha256::digest(b"initial")),"markdown":"changed"}});
        let stage = c.call("markdown.stage", req).unwrap();
        assert!(stage["staged"].is_string());
        fs::write(&file, b"newer").unwrap();
        let refused = c.call("markdown.publish", Value::Null).unwrap();
        assert_eq!(refused["status"], 409);
        assert_eq!(refused["stale"], true);
        assert_eq!(fs::read_to_string(&file).unwrap(), "newer");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
    }
    #[test]
    fn protected_mutations_and_duplicate_messages_never_press_buttons() {
        assert_eq!(
            guard(&json!([{"op":"state.set"},{"op":"card.content","viaLink":true}]))["index"],
            1
        );
        assert_eq!(
            ack(&json!({"out":{"kind":"ack","duplicate":true}}))["press"],
            false
        );
        assert_eq!(
            ack(&json!({"out":{"kind":"rejected","reason":"expired"}}))["press"],
            false
        );
        assert_eq!(ack(&json!({"out":{"kind":"ack"}}))["press"], true);
    }
}
