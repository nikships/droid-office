//! One office owns its client directory and computer reservations. Only live
//! socket handles and the current floor's presentation stay with the adapter.
use super::{list, text, websocket};
use crate::access::{floor_ids, scope};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub(super) struct Office {
    sessions: Vec<Session>,
    reserved: HashSet<String>,
    last: HashMap<&'static str, Value>,
    audit: bool,
}

struct Session {
    id: String,
    floor: Option<String>,
    access: Access,
}

enum Access {
    Owner,
    Office,
    Floors(Vec<String>),
    Worker(String),
    Denied,
}

impl Access {
    fn guest(grant: &Value) -> Self {
        match scope(text(&grant["preset"])) {
            Some("office") => Self::Office,
            Some("worker") => Self::Worker(text(&grant["floorId"]).to_owned()),
            Some("floor") => Self::Floors(floor_ids(grant, true)),
            _ => Self::Denied,
        }
    }
    fn unrestricted(&self) -> bool {
        matches!(self, Self::Owner | Self::Office)
    }
    fn lists(&self, id: &str) -> bool {
        !id.is_empty()
            && id != "@roof"
            && match self {
                Self::Office | Self::Owner => true,
                Self::Floors(ids) => ids.iter().any(|f| f == id),
                Self::Worker(floor) => id == floor,
                Self::Denied => false,
            }
    }
    fn landing<'a>(&self, open: &'a [Value], wanted: Option<&str>) -> Option<&'a str> {
        let id = |key: &str| {
            open.iter()
                .filter_map(Value::as_str)
                .find(|f| *f == key && self.lists(f))
        };
        wanted.and_then(id).or_else(|| match self {
            Self::Floors(ids) => ids.iter().find_map(|f| id(f)),
            _ => open
                .iter()
                .filter_map(Value::as_str)
                .find(|f| self.lists(f)),
        })
    }
}

impl Office {
    pub(super) fn connect(&mut self, p: &Value) -> Result<Value, String> {
        let access = if p["guest"] == true {
            Access::guest(&p["grant"])
        } else {
            Access::Owner
        };
        let landing = access.landing(list(&p["floors"]), p["wanted"].as_str());
        let mut out = websocket::connect(p, landing)?;
        while self.sessions.iter().any(|s| s.id == out["id"]) {
            out = websocket::connect(p, landing)?;
        }
        self.sessions.push(Session {
            id: text(&out["id"]).to_owned(),
            floor: out["arrival"]["floor"].as_str().map(str::to_owned),
            access,
        });
        Ok(out)
    }
    fn resync(&mut self, p: &Value) -> Value {
        let Some(s) = self
            .sessions
            .iter_mut()
            .find(|s| s.id == p["id"] && !matches!(s.access, Access::Owner))
        else {
            return Value::Null;
        };
        s.access = Access::guest(&p["grant"]);
        let floor = s.access.landing(list(&p["floors"]), s.floor.as_deref());
        let moved = s.floor.as_deref() != floor;
        let notice = if moved && s.floor.is_some() {
            Some(
                if let Some(name) = floor.and_then(|id| p["names"][id].as_str()) {
                    format!("Access for this link was updated, so you moved to {name}.")
                } else {
                    "This floor is no longer shared.".into()
                },
            )
        } else {
            None
        };
        s.floor = floor.map(str::to_owned);
        json!({"floor":floor,"moved":moved,"notice":notice})
    }
    fn close_floor(&mut self, p: &Value) -> Value {
        let closed = text(&p["floor"]);
        let who = text(&p["who"]);
        let name = text(&p["name"]);
        let open: Vec<_> = list(&p["floors"])
            .iter()
            .filter(|f| *f != closed)
            .cloned()
            .collect();
        let mut out = vec![];
        for s in &mut self.sessions {
            if s.floor.as_deref() != Some(closed) {
                if s.access.unrestricted() {
                    out.push(json!({"id":s.id,"text":format!("{who} took {name} off the building"),"level":"info"}));
                }
                continue;
            }
            let next = s.access.landing(&open, None);
            let dest = next.and_then(|id| p["names"][id].as_str());
            let notice = match (s.access.unrestricted(), dest) {
                (false, Some(dest)) => format!("This floor closed, so you moved to {dest}."),
                (false, None) => "This floor is no longer shared.".to_owned(),
                (true, Some(dest)) => {
                    format!("{who} took {name} off the building, so you moved to {dest}")
                }
                (true, None) => format!("{who} took {name}, the last floor, off the building"),
            };
            s.floor = next.map(str::to_owned);
            out.push(json!({"id":s.id,"floor":next,"text":notice,"level":"warn"}));
        }
        Value::Array(out)
    }

    fn computer(&mut self, p: &Value, claim: bool) -> Value {
        let cid = text(&p["id"]);
        if cid.is_empty() {
            return json!("Missing computer id");
        }
        for w in list(&p["workers"]) {
            if w["ssh"]["computerId"] == cid || w["cloud"]["computerId"] == cid {
                let name = w["ssh"]["computerName"]
                    .as_str()
                    .or_else(|| w["cloud"]["computerName"].as_str())
                    .unwrap_or(cid);
                return json!(format!(
                    "{} already uses {name}: one worker per computer",
                    text(&w["name"])
                ));
            }
        }
        if claim && !self.reserved.insert(cid.to_owned()) {
            return json!("That computer already has a worker being prepared");
        }
        Value::Null
    }
    pub(super) fn call(&mut self, action: &str, mut p: Value) -> Result<Value, String> {
        Ok(match action {
            "drop" => {
                self.sessions.retain(|s| s.id != p);
                Value::Null
            }
            "resync" => self.resync(&p),
            "close" => self.close_floor(&p),
            "open" => {
                let id = text(&p);
                let mut out = vec![];
                for s in &mut self.sessions {
                    if s.floor.is_none() && !s.access.unrestricted() && s.access.lists(id) {
                        s.floor = Some(id.to_owned());
                        out.push(&s.id);
                    }
                }
                json!(out)
            }
            "go" => {
                let floor = text(&p["floor"]);
                let Some(s) = self.sessions.iter_mut().find(|s| s.id == p["id"]) else {
                    return Ok(json!(false));
                };
                if !s.access.lists(floor)
                    || matches!(s.access, Access::Worker(_))
                    || s.floor.as_deref() == Some(floor)
                {
                    return Ok(json!(false));
                }
                s.floor = Some(floor.to_owned());
                json!(true)
            }
            "claim" | "conflict" => self.computer(&p, action == "claim"),
            "release" => json!(self.reserved.remove(text(&p))),
            "guests" => {
                self.audit |= p == true;
                Value::Null
            }
            "guestMessage" => {
                if std::mem::take(&mut self.audit) {
                    json!({"t":"guestLinks.changed","audit":true})
                } else {
                    json!({"t":"guestLinks.changed"})
                }
            }
            "publish" => {
                let key = match p["topic"].as_str() {
                    Some("floors") => "floors",
                    Some("missionControl") => "missionControl",
                    Some("workerLabels") => "workerLabels",
                    Some("subscriptions") => "subscriptions",
                    _ => return Err("Unknown office broadcast topic".into()),
                };
                if p["force"] != true && self.last.get(key) == Some(&p["state"]) {
                    json!(false)
                } else {
                    self.last.insert(key, p["state"].take());
                    json!(true)
                }
            }
            _ => return Err(format!("Unknown office operation {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scoped_clients_cannot_land_on_unshared_floors_or_see_their_names() {
        let mut o = Office::default();
        let grant = json!({"preset":"view-floor","floorIds":["c","a","b"]});
        let client = o
            .connect(
                &json!({"guest":true,"grant":grant,"wanted":"secret","floors":["secret","a","b"]}),
            )
            .unwrap();
        let id = &client["id"];
        assert_eq!(client["arrival"]["floor"], "a");
        assert_eq!(
            o.call("go", json!({"id":id,"floor":"secret"})).unwrap(),
            false
        );
        let move_to=o.call("close",json!({"floor":"a","floors":["secret","a","b"],"names":{"secret":"SECRET","b":"B"}})).unwrap();
        assert_eq!(move_to[0]["floor"], "b");
        assert!(!move_to.to_string().contains("SECRET"));
        let grant = json!({"preset":"view-worker","floorId":"c","floorIds":["secret"]});
        assert!(
            o.call(
                "resync",
                json!({"id":id,"grant":grant,"floors":["secret","b"]})
            )
            .unwrap()["floor"]
                .is_null()
        );
        assert_eq!(o.call("open", json!("secret")).unwrap(), json!([]));
        assert_eq!(o.call("open", json!("c")).unwrap(), json!([id]));
        o.call("drop", id.clone()).unwrap();
        assert!(o.sessions.is_empty());
    }
    #[test]
    fn reservations_and_snapshots_are_scoped_to_the_office() {
        let mut o = Office::default();
        let p = json!({"id":"mac"});
        assert!(o.call("claim", p.clone()).unwrap().is_null());
        assert!(o.call("claim", p.clone()).unwrap().is_string());
        assert!(o.call("conflict", p.clone()).unwrap().is_null());
        assert_eq!(o.call("release", json!("mac")).unwrap(), true);
        assert!(o.call("claim", p).unwrap().is_null());
        let p = json!({"topic":"missionControl","state":{"orchestrator":{"open":false}}});
        assert_eq!(o.call("publish", p.clone()).unwrap(), true);
        assert_eq!(o.call("publish", p).unwrap(), false);
        o.call("guests", json!(true)).unwrap();
        o.call("guests", json!(false)).unwrap();
        assert_eq!(o.call("guestMessage", Value::Null).unwrap()["audit"], true);
        assert!(o.call("guestMessage", Value::Null).unwrap()["audit"].is_null());
    }
}
