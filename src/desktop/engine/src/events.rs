//! Team tool effects and projections. Live screen handles are held by the
//! caller. A question is rechecked against the screen at submission time.
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
mod commands;
mod projection;
mod questions;
mod waits;
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    text(&v[k])
}
fn num(v: &Value, k: &str) -> u64 {
    v[k].as_u64().unwrap_or_default()
}
fn yes(v: &Value, k: &str) -> bool {
    v[k] == true
}
fn has(v: &Value, k: &str) -> bool {
    !v[k].is_null()
}
fn join(v: &Value, sep: &str) -> String {
    rows(v).iter().map(text).collect::<Vec<_>>().join(sep)
}
fn copy(out: &mut Value, v: &Value, fields: &[&str]) {
    for &key in fields {
        if let Some(value) = v.get(key) {
            out[key] = value.clone()
        }
    }
}
fn label(v: &Value) -> String {
    format!("{} ({})", s(v, "name"), s(v, "id"))
}
fn cursor(v: &Value) -> String {
    v.as_object()
        .into_iter()
        .flatten()
        .map(|(floor, seq)| format!("team:{floor}:{seq}"))
        .collect::<Vec<_>>()
        .join(",")
}
fn targets(v: &Value) -> Value {
    let mut out = vec![];
    for name in rows(&v["names"]).iter().map(text) {
        let want = name.trim().to_lowercase();
        let mut found = rows(&v["workers"]).iter().filter(|w| {
            let name = s(w, "name").to_lowercase();
            w["id"] == want || name == want || name.strip_suffix(" 🐚") == Some(want.as_str())
        });
        let Some(w) = found.next() else {
            return json!(format!(
                "No subagent or watched worker called {name} in your team"
            ));
        };
        if found.next().is_some() {
            return json!(format!(
                "{name} names subagents on several floors: use the worker id"
            ));
        }
        if !out.contains(&w["id"]) {
            out.push(w["id"].clone())
        }
    }
    Value::Array(out)
}
fn report(v: &Value) -> Value {
    let mut candidates: Vec<_> = rows(&v["reports"])
        .iter()
        .enumerate()
        .filter(|(_, r)| !has(v, "seq") || (v["seq"] == r["seq"] && v["floor"] == r["floor"]))
        .collect();
    let count = |items: &[(usize, &Value)]| {
        items
            .iter()
            .map(|(_, r)| s(r, "worker"))
            .collect::<HashSet<_>>()
            .len()
    };
    let name = s(v, "worker");
    if !has(v, "id") && count(&candidates) > 1 {
        candidates.retain(|(_, r)| rows(&v["onTeam"]).contains(&r["worker"]));
        if count(&candidates) != 1 {
            return json!(format!(
                "{name} names more than one subagent: use the worker id{}.",
                if yes(v, "multi") { " or floor" } else { "" }
            ));
        }
    }
    match candidates.last() {
        Some((index, _)) => json!(index),
        None if has(v, "id") => json!(format!(
            "No report or question {} from your subagents.",
            s(v, "id")
        )),
        None => json!(format!(
            "{name} has not reported or asked anything you can still read."
        )),
    }
}
#[derive(Default)]
pub struct Events {
    waits: waits::Waits,
}
impl Events {
    pub fn new(_: Value) -> Result<Self, String> {
        Ok(Self::default())
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            "cursorOf" => json!(cursor(&p)),
            "watched" => targets(&p),
            "report" => report(&p),
            "cursor" | "kinds" | "menuHash" | "wait.open" | "wait.check" | "wait.close"
            | "wait.tick" | "wait.finish" => return self.waits.call(action, &p),
            _ => match action.split_once('.') {
                Some(("question", op)) => questions::call(op, &p),
                Some(("project", op)) => projection::call(op, &p),
                Some(("command", op)) => commands::call(op, &p),
                _ => return Err(format!("unknown event operation {action}")),
            }?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deadlines_are_per_wait_and_progress_does_not_burst() {
        let mut e = Events::default();
        let opened = e
            .call("wait.open", json!({"lead":"l","requestedMs":600000}))
            .unwrap();
        let id = opened["id"].clone();
        let mut tick = |elapsed: u64| {
            e.call("wait.tick", json!({"id":id,"elapsed":elapsed}))
                .unwrap()
        };
        assert_eq!(tick(0), json!({"delay":15000}));
        assert_eq!(tick(34000), json!({"progress":34,"delay":15000}));
        assert_eq!(tick(34001), json!({"delay":14999}));
        assert_eq!(tick(89000), json!({"progress":89,"delay":1000}));
        assert_eq!(tick(90000), json!({"done":true}));
        let mut req = json!({"id":id,"floors":["f","g"],"latest":{"f":7,"g":12},"events":[{"floor":"g","seq":11}]});
        let timeout = e.call("wait.finish", req.clone()).unwrap();
        assert_eq!(timeout["body"]["capped"], true);
        assert_eq!(timeout["seen"], json!({"f":[],"g":[11]}));
        req["remote"] = json!(true);
        req["reason"] = json!("question");
        let question = e.call("wait.finish", req).unwrap();
        assert_eq!(question["seen"], json!({}));
        assert_eq!(question["body"]["matched"], true);
        assert!(!has(&question["body"], "capped"));
        e.call("wait.close", json!({"id":id})).unwrap();
        assert!(e.call("wait.tick", json!({"id":id})).is_err())
    }
    #[test]
    fn stale_or_unauthorized_terminal_answers_never_produce_an_effect() {
        let mut e = Events::default();
        let menu = json!({"question":"Continue?","choices":[{"number":1,"label":"Approve"}]});
        let q = e
            .call(
                "question.terminal",
                json!({"name":"A","worker":"a:b","floor":"floor","menu":menu,"shown":menu}),
            )
            .unwrap();
        let args = json!({"questionId":q["id"],"optionId":"1"});
        let target = e.call("question.route", json!({"args":args})).unwrap();
        assert_eq!(target["worker"], "a:b");
        let mut req = json!({"args":args,"authorized":false,"now":q,"shown":menu});
        assert!(
            e.call("question.terminalAnswer", req.clone())
                .unwrap()
                .is_string()
        );
        req["authorized"] = json!(true);
        assert_eq!(
            e.call("question.terminalAnswer", req.clone()).unwrap(),
            json!({"choice":1})
        );
        req["shown"]["question"] = json!("Another question");
        assert!(
            e.call("question.terminalAnswer", req.clone())
                .unwrap()
                .is_string()
        );
        req["now"]["kind"] = json!("permission");
        req["shown"] = menu;
        assert!(e.call("question.terminalAnswer", req).unwrap().is_string());
    }
    #[test]
    fn compact_events_drop_full_reports_and_upload_urls() {
        let mut e = Events::default();
        let event = json!({"seq":3,"name":"A","worker":"a","kind":"report","images":[{"url":"private"}],"text":"long ".repeat(64),"result":{"status":"failed","artifacts":{"files":["private"]}}});
        let compact = e
            .call(
                "project.event",
                json!({"floor":"f","event":event,"images":[{"url":"private"}]}),
            )
            .unwrap();
        assert_eq!(compact["imageCount"], 1);
        assert_eq!(compact["resultStatus"], "failed");
        assert_eq!(s(&compact, "summary").chars().count(), 160);
        assert!(!compact.to_string().contains("private"));
    }
    #[test]
    fn team_actions_reject_ambiguous_targets_and_unrequested_pruning() {
        let mut e = Events::default();
        for (action, args) in [
            ("watch", json!({"all":true,"worker":"a"})),
            ("send", json!({"workers":["a"],"floor":"other"})),
            ("dismiss", json!({"worker":"a","keepBranch":false})),
        ] {
            assert!(
                e.call("command.plan", json!({"action":action,"args":args}))
                    .unwrap()
                    .is_string()
            )
        }
        assert_eq!(
            e.call(
                "command.plan",
                json!({"action":"dismiss","args":{"worker":"a"}})
            )
            .unwrap()["pruneWorktree"],
            false
        )
    }
}
