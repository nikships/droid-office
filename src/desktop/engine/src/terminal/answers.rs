//! Emit at most one write per observation. Never guess keyboard focus or
//! combine selecting a checkbox with pressing Enter on a stale screen.
use super::{Reply, Value, json, number, rows, text};
use regex::Regex;
use std::{collections::HashMap, sync::LazyLock};

static OTHER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^other\b|type (your|an?) (own )?answer").unwrap());
static CONTROL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{Cc}\p{Cf}]").unwrap());
static NEWLINES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\r\n]+").unwrap());
const UP: &str = "\x1b[A";
const DOWN: &str = "\x1b[B";
const STALE: &str = "The question changed or was already answered. Your answer was not sent.";
const FOCUS: &str =
    "Keyboard focus could not be verified. Nothing was submitted; use the terminal.";
const ROW: &str = "The typed-answer row could not be verified. Finish in the terminal.";
const INVALID: &str = "Those choices are no longer available.";
const ORDINARY: &str = "Use ordinary text for this answer, or interact with the terminal.";
const SUBMIT: &str = "The submit row or selection could not be verified. Nothing was submitted; finish in the terminal.";

fn same(a: &Value, b: &Value) -> bool {
    let left = rows(&a["choices"]);
    let right = rows(&b["choices"]);
    !left.is_empty()
        && left.len() == right.len()
        && a["question"] == b["question"]
        && (a["multiSelect"] == true) == (b["multiSelect"] == true)
        && a["freeText"] == b["freeText"]
        && a["review"] == b["review"]
        && left.iter().zip(right).all(|(x, y)| {
            x.is_object()
                && ["number", "label", "description"]
                    .iter()
                    .all(|k| x[*k] == y[*k])
        })
}
fn move_keys(from: usize, to: usize) -> String {
    if from > to {
        UP.repeat(from - to)
    } else {
        DOWN.repeat(to - from)
    }
}
fn failed(message: &str) -> Value {
    json!({"error":message})
}
fn submit(keys: &str) -> Value {
    json!({"write":keys,"done":true})
}

#[derive(Default)]
pub(super) struct Answers {
    active: HashMap<String, Attempt>,
    sent: HashMap<String, Value>,
}

#[derive(Clone, Copy)]
enum Phase {
    Start,
    Text(usize),
    ClearFocus,
    Clearing,
    First,
    Toggle(usize),
    Finish,
    Typed,
}
struct Attempt {
    menu: Value,
    phase: Phase,
    until: u64,
    desired: Vec<Value>,
    line: String,
}
impl Answers {
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        let id = text(&p["id"]);
        Ok(match action {
            "changed" => {
                if p["status"] != "needs_input" {
                    self.sent.remove(id);
                }
                Value::Null
            }
            "close" => {
                if let Some(a) = self.active.remove(id)
                    && p["sent"] == true
                {
                    self.sent.insert(id.into(), a.menu);
                }
                Value::Null
            }
            "begin" => {
                let menu = &p["menu"];
                if self.active.contains_key(id)
                    || self.sent.get(id).is_some_and(|old| same(old, menu))
                {
                    return Ok(failed(
                        "That question is already being answered. Check the terminal.",
                    ));
                }
                if !same(&p["shown"], menu) {
                    return Ok(failed(STALE));
                }
                let mut a = Attempt {
                    menu: menu.clone(),
                    phase: Phase::Start,
                    until: 0,
                    desired: vec![],
                    line: String::new(),
                };
                let effect = a.start(&p);
                if effect["error"].is_null() {
                    self.active.insert(id.into(), a);
                }
                effect
            }
            "observe" => self
                .active
                .get_mut(id)
                .map_or_else(|| failed(STALE), |a| a.observe(&p)),
            _ => return Err("Unknown answer operation".into()),
        })
    }
}
fn pointer(menu: &Value) -> Option<usize> {
    let index = menu["pointer"].as_u64()? as usize;
    (index <= rows(&menu["choices"]).len() + 1).then_some(index)
}
impl Attempt {
    fn start(&mut self, p: &Value) -> Value {
        let menu = &p["menu"];
        let reply = &p["reply"];
        let choices = rows(&menu["choices"]);
        let n = choices.len();
        let multi = menu["multiSelect"] == true;
        let keys = |i: usize| match pointer(menu) {
            None => choices[i]["number"].to_string(),
            Some(from) => format!("{}\r", move_keys(from, i)),
        };
        if !multi {
            if reply.get("choices").is_some() {
                return failed("This question takes one answer, not a checkbox selection.");
            }
            if let Some(choice) = reply.get("choice") {
                return choices
                    .iter()
                    .position(|c| c["number"] == *choice)
                    .map_or_else(
                        || failed("That choice is no longer available."),
                        |i| submit(&keys(i)),
                    );
            }
        } else {
            if reply.get("choice").is_some()
                || (reply.get("choices").is_none() && reply.get("text").is_none())
            {
                return failed("Select the answers, then submit them together.");
            }
            if let Some(wanted) = reply.get("choices") {
                if !wanted.is_array() {
                    return failed(INVALID);
                }
                for number in rows(wanted) {
                    if !number.is_u64()
                        || self.desired.contains(number)
                        || !choices.iter().any(|c| c["number"] == *number)
                    {
                        return failed(INVALID);
                    }
                    self.desired.push(number.clone());
                }
            } else {
                self.desired = choices
                    .iter()
                    .filter(|c| c["selected"] == true)
                    .map(|c| c["number"].clone())
                    .collect()
            }
        }
        self.line = NEWLINES
            .replace_all(text(&reply["text"]), " ")
            .trim()
            .to_string();
        if (!multi || reply.get("text").is_some())
            && (self.line.is_empty() || CONTROL.is_match(&self.line))
        {
            return failed(ORDINARY);
        }
        if !multi {
            if menu["freeText"] != true {
                return choices.iter().position(|c|OTHER.is_match(text(&c["label"]))).map_or_else(||failed("This menu cannot safely take a typed answer. Your text is kept; use the terminal."),|i|submit(&format!("{}{}\r",keys(i),self.line)));
            }
            let steps = n.saturating_sub(pointer(menu).unwrap_or(0));
            self.phase = Phase::Text(steps);
            self.until = number(&p["now"]).saturating_add(2500);
            return json!({"write":DOWN.repeat(steps),"wait":40});
        }
        if self.desired.is_empty() && self.line.is_empty() {
            return failed("Select at least one answer.");
        }
        if menu["freeText"] != true {
            return failed(
                "This checkbox dialog cannot be verified safely. Finish in the terminal.",
            );
        }
        if p["empty"] != true {
            self.focus(p, n, Phase::ClearFocus)
        } else {
            self.focus(p, 0, Phase::First)
        }
    }
    fn focus(&mut self, p: &Value, target: usize, phase: Phase) -> Value {
        let Some(from) = pointer(&p["menu"]) else {
            return failed(FOCUS);
        };
        self.phase = phase;
        self.until = number(&p["now"]).saturating_add(2000);
        if from == target {
            return json!({});
        }
        json!({"write":move_keys(from,target)})
    }
    fn observe(&mut self, p: &Value) -> Value {
        let menu = &p["menu"];
        let now = number(&p["now"]);
        let unchanged = same(&self.menu, menu);
        if let Phase::Text(steps) = self.phase {
            if !unchanged {
                return failed("The question changed. Your text is kept; check the terminal.");
            }
            if now >= self.until {
                return json!({"write":UP.repeat(steps),"error":"The typed-answer row could not be verified. Your text is kept; finish in the terminal."});
            }
            if p["textRow"] == true {
                return submit(&format!("{}\r", self.line));
            }
            return json!({"wait":40});
        }
        if !unchanged {
            return failed("The question changed. Check the terminal before trying again.");
        }
        let choices = rows(&menu["choices"]);
        let n = choices.len();
        let selected = |c: &Value| c["selected"] == self.desired.contains(&c["number"]);
        let focused = pointer(menu);
        let wait = |error: &str| {
            if now < self.until {
                json!({"wait":40})
            } else {
                failed(error)
            }
        };
        let next = match self.phase {
            Phase::ClearFocus => {
                if focused != Some(n) {
                    return wait(ROW);
                }
                if p["textRow"] != true {
                    return failed(ROW);
                }
                self.phase = Phase::Clearing;
                self.until = now.saturating_add(2000);
                return json!({"write":"\x01\x0b"});
            }
            Phase::Clearing => {
                if focused != Some(n) || p["empty"] != true {
                    return wait(
                        "The previous typed answer could not be cleared safely. Finish in the terminal.",
                    );
                }
                return self.focus(p, 0, Phase::First);
            }
            Phase::First => {
                if focused != Some(0) {
                    return wait(FOCUS);
                }
                0
            }
            Phase::Toggle(i) => {
                if !selected(&choices[i]) {
                    return wait(
                        "The selection could not be verified. Nothing was submitted; check the terminal.",
                    );
                }
                i + 1
            }
            Phase::Finish => {
                if self.line.is_empty() {
                    if focused != Some(n + 1) {
                        return wait(SUBMIT);
                    }
                    if !choices.iter().all(selected) {
                        return failed(SUBMIT);
                    }
                    return submit("\r");
                }
                if focused != Some(n) {
                    return wait(ROW);
                }
                if p["textRow"] != true {
                    return failed(ROW);
                }
                self.phase = Phase::Typed;
                self.until = now.saturating_add(2000);
                return json!({"write":format!("{}\r",self.line)});
            }
            Phase::Typed => {
                if focused != Some(n + 1) || !choices.iter().all(selected) {
                    return wait("The typed answer could not be verified. Finish in the terminal.");
                }
                return submit("\r");
            }
            _ => return failed(STALE),
        };
        for (i, c) in choices.iter().enumerate().skip(next) {
            if !selected(c) {
                self.phase = Phase::Toggle(i);
                self.until = now.saturating_add(2000);
                return json!({"write":c["number"].to_string()});
            }
        }
        self.focus(
            p,
            if self.line.is_empty() { n + 1 } else { n },
            Phase::Finish,
        )
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_review_cannot_type() {
        let mut a = Answers::default();
        let m = json!({"review":["old"],"freeText":true,"choices":[{"number":1,"label":"accept"}]});
        let mut p = json!({"id":"w","shown":m,"menu":m,"reply":{"text":"private"}});
        assert_eq!(a.call("begin", p.clone()).unwrap()["write"], DOWN);
        p["menu"]["review"] = json!(["changed"]);
        p["textRow"] = json!(true);
        assert!(a.call("observe", p).unwrap()["write"].is_null());
    }
}
