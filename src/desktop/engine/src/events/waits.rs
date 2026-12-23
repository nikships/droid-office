//! Each outstanding MCP wait owns a separate baseline. Simultaneous clients
//! cannot consume each other's idle transition or suppress a new terminal ask.
use super::{HashMap, HashSet, Value, json, rows, text};
use sha2::{Digest, Sha256};

pub(super) fn parse_cursor(p: &Value) -> Option<Value> {
    let mut cursor = serde_json::Map::<String, Value>::new();
    for part in text(&p["value"]).split(',').map(str::trim) {
        let (floor, digits) = if let Some(named) = part.strip_prefix("team:") {
            let (id, d) = named.split_once(':')?;
            if id.is_empty()
                || !id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            {
                return None;
            }
            (id, d)
        } else {
            (p["own"].as_str()?, part)
        };
        if !digits.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let seq = digits.parse::<u64>().ok()?;
        if seq > 9_007_199_254_740_991 {
            return None;
        }
        let old = cursor
            .get(floor)
            .and_then(Value::as_u64)
            .unwrap_or_default();
        cursor.insert(floor.into(), json!(seq.max(old)));
    }
    Some(Value::Array(
        cursor.into_iter().map(|(k, v)| json!([k, v])).collect(),
    ))
}

pub(super) fn menu_hash(p: &Value) -> Value {
    // Hash the immutable question shape, not pointer position or selections.
    // Keep insertion order identical to the original JSON.stringify contract.
    let choices: Vec<_> = rows(&p["choices"])
        .iter()
        .map(|c| json!([c["number"], c["label"], text(&c["description"])]))
        .collect();
    let mut shape = json!({"q":text(&p["question"]),"m":p["multiSelect"]==true});
    if let Some(f) = p.get("freeText") {
        shape["f"] = f.clone()
    }
    shape["c"] = Value::Array(choices);
    if p["review"].is_array() {
        shape["review"] = p["review"].clone()
    }
    let digest = Sha256::digest(shape.to_string().as_bytes());
    json!(&format!("{digest:x}")[..12])
}
fn busy(team: &Value) -> bool {
    rows(team)
        .iter()
        .any(|w| matches!(text(&w["status"]), "starting" | "working" | "idle"))
}
fn asks(team: &Value) -> impl Iterator<Item = String> + '_ {
    rows(team)
        .iter()
        .filter(|w| {
            w["status"] == "needs_input"
                && w["kind"] == "agent"
                && w["cloud"] != true
                && w["askKind"] == "question"
        })
        .map(|w| {
            json!([
                w["id"],
                w["waitingSince"].as_i64().unwrap_or(0),
                w["questions"]
            ])
            .to_string()
        })
}
const BEAT_MS: u64 = 15_000;
struct Wait {
    hold_ms: u64,
    next_beat: u64,
    requested_ms: u64,
    lead: String,
    until: HashSet<String>,
    busy: bool,
    asked: HashSet<String>,
}
impl Wait {
    // Elapsed time comes from the event loop's monotonic clock. Each live
    // wait has at most one timer. A stall never causes a burst of progress.
    fn tick(&mut self, p: &Value) -> Value {
        let elapsed = super::num(p, "elapsed");
        if elapsed >= self.hold_ms {
            return json!({"done":true});
        }
        let mut out = json!({});
        if elapsed >= self.next_beat {
            self.next_beat = elapsed.saturating_add(BEAT_MS);
            out["progress"] = json!((elapsed + 500) / 1000);
        }
        out["delay"] = json!(self.hold_ms.min(self.next_beat) - elapsed);
        out
    }
    fn finish(&self, p: &Value) -> Value {
        let requested = self.requested_ms / 1000;
        let capped = self.requested_ms > self.hold_ms;
        let reason = p["reason"].as_str().unwrap_or("timeout");
        let matched = reason != "timeout";
        let headline = if matched {
            format!("Matched {reason}.")
        } else if capped {
            format!(
                "Nothing matched within {} s (capped from {requested} s to stay under MCP client timeouts; call team_wait again with since set to Cursor to keep waiting).",
                ((self.hold_ms + 500) / 1000).max(1)
            )
        } else {
            format!("Nothing matched within {requested} s.")
        };
        let mut seen = serde_json::Map::new();
        if p["remote"] != true {
            for floor in rows(&p["floors"]) {
                let ids: Vec<_> = rows(&p["events"])
                    .iter()
                    .filter(|e| e["floor"] == *floor)
                    .map(|e| &e["seq"])
                    .collect();
                seen.insert(text(floor).to_owned(), json!(ids));
            }
        }
        let mut body =
            json!({"matched":matched,"reason":reason,"cursor":super::cursor(&p["latest"])});
        if capped && !matched {
            body["capped"] = json!(true)
        }
        json!({"body":body,"headline":headline,"seen":seen})
    }
    fn check(&mut self, p: &Value) -> Value {
        if let Some(kind) = p["event"].as_str() {
            return json!(
                if kind == "needs_input" && !self.until.contains("needs_input") {
                    "blocked"
                } else {
                    kind
                }
            );
        }
        let team = &p["team"];
        if self.until.contains("question") && asks(team).any(|q| !self.asked.contains(&q)) {
            return json!("question");
        }
        if self.until.contains("idle") {
            if busy(team) {
                self.busy = true
            } else if self.busy {
                return json!("idle");
            }
        }
        Value::Null
    }
}

#[derive(Default)]
pub(super) struct Waits {
    next: u64,
    active: HashMap<u64, Wait>,
}
impl Waits {
    pub(super) fn call(&mut self, action: &str, p: &Value) -> Result<Value, String> {
        Ok(match action {
            "cursor" => parse_cursor(p).unwrap_or(Value::Null),
            "menuHash" => menu_hash(p),
            "kinds" => Value::Array(
                rows(&p["filters"])
                    .iter()
                    .filter_map(|f| {
                        if f == "blocked" {
                            Some(json!("needs_input"))
                        } else if rows(&p["kinds"]).contains(f) {
                            Some(f.clone())
                        } else {
                            None
                        }
                    })
                    .collect(),
            ),
            "wait.open" => {
                let lead = text(&p["lead"]);
                let count = self.active.values().filter(|w| w.lead == lead).count();
                if count >= 4 {
                    return Ok(
                        json!({"error":format!("You already have {count} team_wait calls open: let one return before starting another.")}),
                    );
                }
                let requested = p["requestedMs"].as_f64().unwrap_or(30000.0);
                let limit = p["overrideMs"]
                    .as_f64()
                    .filter(|n| *n > 0.0)
                    .unwrap_or_else(|| p["maxMs"].as_f64().unwrap_or(90000.0));
                self.next += 1;
                self.active.insert(
                    self.next,
                    Wait {
                        hold_ms: requested.min(limit) as u64,
                        requested_ms: requested as u64,
                        next_beat: BEAT_MS,
                        lead: lead.into(),
                        until: rows(&p["until"])
                            .iter()
                            .map(|x| text(x).to_owned())
                            .collect(),
                        asked: asks(&p["team"]).collect(),
                        busy: busy(&p["team"]),
                    },
                );
                json!({"id":self.next,"holdMs":requested.min(limit),"capped":requested>limit})
            }
            "wait.tick" | "wait.finish" => {
                let wait = self
                    .active
                    .get_mut(&super::num(p, "id"))
                    .ok_or("unknown team wait")?;
                if action == "wait.tick" {
                    wait.tick(p)
                } else {
                    wait.finish(p)
                }
            }
            "wait.check" => self
                .active
                .get_mut(&p["id"].as_u64().unwrap_or_default())
                .ok_or("unknown team wait")?
                .check(p),
            "wait.close" => json!(
                self.active
                    .remove(&p["id"].as_u64().unwrap_or_default())
                    .is_some()
            ),
            _ => return Err(format!("unknown team event action {action}")),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cursors_are_scoped_and_monotonic() {
        assert_eq!(
            parse_cursor(&json!({"value":"team:a:4, 7, team:a:1,team:b:3","own":"a"})),
            Some(json!([["a", 7], ["b", 3]]))
        );
        for value in [
            "1",
            "team:A:1",
            "team:a:9007199254740992",
            "team:a:+1",
            "team:a:1,",
        ] {
            assert_eq!(parse_cursor(&json!({"value":value})), None);
        }
    }
    #[test]
    fn callers_and_overlapping_waits_have_independent_state() {
        let mut w = Waits::default();
        let ask = json!({"id":"bob","status":"needs_input","kind":"agent","askKind":"question","questions":["First?"]});
        let req = json!({"lead":"A","until":["idle","question"],"team":[ask],"requestedMs":110000});
        for id in 1..=4 {
            assert_eq!(
                w.call("wait.open", &req).unwrap(),
                json!({"id":id,"holdMs":90000.0,"capped":true})
            );
        }
        assert!(w.call("wait.open", &req).unwrap()["error"].is_string());
        assert_eq!(w.call("wait.open", &json!({"lead":"B"})).unwrap()["id"], 5);
        assert!(
            w.call("wait.check", &json!({"id":1,"team":[ask]}))
                .unwrap()
                .is_null()
        );
        assert!(
            w.call("wait.check", &json!({"id":1,"team":[{"status":"working"}]}))
                .unwrap()
                .is_null()
        );
        assert_eq!(
            w.call("wait.check", &json!({"id":1,"team":[ask]})).unwrap(),
            "idle"
        );
        assert!(
            w.call("wait.check", &json!({"id":2,"team":[ask]}))
                .unwrap()
                .is_null()
        );
        let mut next = ask.clone();
        next["questions"] = json!(["Second?"]);
        assert_eq!(
            w.call("wait.check", &json!({"id":2,"team":[next]}))
                .unwrap(),
            "question"
        );
        assert_eq!(w.call("wait.close", &json!({"id":2})).unwrap(), true);
        assert_eq!(w.call("wait.open", &req).unwrap()["id"], 6);
    }
}
