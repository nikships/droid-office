//! Drive one queue operation at a time. The host samples the terminal again
//! after each wait. Never issue a destructive key after leaving review mode.
use super::{Reply, Value, json, number, rows, text};
use crate::workers::Workers;

const REVIEW: &str = "\x12";
const UP: &str = "\x1b[A";
const DOWN: &str = "\x1b[B";
const DELETE: &str = "\x04";
const CLEAR: &str = "\x18";
#[derive(Default, Clone, Copy)]
enum Phase {
    #[default]
    Start,
    Opening(u8),
    Rewind(usize),
    Navigate(usize),
    Sent(u8),
    Deleted,
    ClearDraft,
    ClearQueue,
    Done,
}

#[derive(Default)]
pub(super) struct Driver {
    phase: Phase,
    action: String,
    target: Value,
    index: usize,
    total: usize,
}
fn words(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn shown(item: &Value, body: &str) -> bool {
    let first = words(
        body.lines()
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default(),
    );
    let preview = words(text(&item["text"]));
    if preview.is_empty() {
        first.is_empty()
    } else if item["cut"] == true || item["preview"] == true {
        first.starts_with(&preview)
    } else {
        preview == first
    }
}
fn key(keys: &str, delay: u64) -> Value {
    json!({"write":keys,"delay":delay})
}

impl Driver {
    fn done(&mut self, ok: bool) -> Value {
        self.phase = Phase::Done;
        json!({"done":ok})
    }
    fn close(&mut self, ok: bool, delay: u64) -> Value {
        let mut effect = self.done(ok);
        effect["write"] = json!(REVIEW);
        effect["delay"] = json!(delay);
        effect
    }
    fn step(&mut self, p: &Value) -> Value {
        let s = &p["snapshot"];
        let items = rows(&s["items"]);
        let active = s["reviewActive"] == true;
        loop {
            match self.phase {
                Phase::Start => {
                    self.action = text(&p["action"]).into();
                    self.target = p["target"].clone();
                    self.total = number(&p["total"]) as usize;
                    self.index = number(&p["index"]) as usize;
                    if self.action == "clear" {
                        if items.is_empty()
                            && number(&s["moreQueued"]) == 0
                            && number(&s["moreSteering"]) == 0
                        {
                            return self.done(false);
                        }
                        self.phase = Phase::ClearDraft;
                        if active {
                            return key(REVIEW, 20);
                        }
                        continue;
                    }
                    if !matches!(self.action.as_str(), "delete" | "promote") {
                        return self.done(false);
                    }
                    if !active {
                        self.phase = Phase::Opening(20);
                        return key(REVIEW, 20);
                    }
                    self.phase = Phase::Rewind(self.total.max(items.len()).saturating_sub(1));
                }
                Phase::Opening(left) => {
                    if !active {
                        if left <= 1 {
                            return self.done(false);
                        }
                        self.phase = Phase::Opening(left - 1);
                        return json!({"delay":20});
                    }
                    self.phase = Phase::Rewind(0);
                }
                Phase::Rewind(steps) => {
                    if !active {
                        return self.done(false);
                    }
                    if steps > 0 {
                        self.phase = Phase::Rewind(steps - 1);
                        return key(UP, 10);
                    }
                    if self.target.is_object() {
                        let matches = |row: &Value| {
                            row["group"] == self.target["group"]
                                && shown(row, text(&self.target["text"]))
                        };
                        if !items.get(self.index).is_some_and(matches) {
                            let Some(index) = items.iter().position(matches) else {
                                return self.close(false, 20);
                            };
                            self.index = index;
                        }
                    } else if self.index >= items.len() {
                        return self.close(false, 20);
                    }
                    self.total = self.total.max(items.len());
                    self.phase = Phase::Navigate(self.index);
                }
                Phase::Navigate(steps) => {
                    if !active {
                        return self.done(false);
                    }
                    if !items.get(self.index).is_some_and(|row| {
                        !self.target.is_object()
                            || (row["group"] == self.target["group"]
                                && shown(row, text(&self.target["text"])))
                    }) {
                        return self.close(false, 20);
                    }
                    if steps > 0 {
                        self.phase = Phase::Navigate(steps - 1);
                        return key(DOWN, 15);
                    }
                    if self.action == "promote" {
                        self.phase = Phase::Sent(15);
                        return key("\r", 20);
                    }
                    self.phase = Phase::Deleted;
                    return key(DELETE, 25);
                }
                Phase::Sent(left) => {
                    if !active {
                        return self.done(true);
                    }
                    if left <= 1 {
                        return self.close(false, 20);
                    }
                    self.phase = Phase::Sent(left - 1);
                    return json!({"delay":20});
                }
                Phase::Deleted => {
                    return if self.total > 1 && s["reviewActive"] != false {
                        self.close(true, 15)
                    } else {
                        self.done(true)
                    };
                }
                Phase::ClearDraft => {
                    self.phase = Phase::ClearQueue;
                    return key("\x15", 15);
                }
                Phase::ClearQueue => {
                    let mut effect = self.done(true);
                    effect["write"] = json!(CLEAR);
                    effect["delay"] = json!(25);
                    return effect;
                }
                Phase::Done => return self.done(false),
            }
        }
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        Ok(match action {
            "step" => self.step(&p),
            "failure" => failure(&p),
            "plan" => return plan(p),
            "promote" => promote(&p),
            "brief" => brief(&p),
            _ => return Err(format!("Unknown queue operation {action}")),
        })
    }
}

fn slot(item: &Value, brief: bool) -> &'static str {
    match text(&item["delivery"]) {
        "after_turn" => "after turn",
        "steering" if brief => "steering",
        "steering" => "mid-turn steer",
        _ => "next step",
    }
}
fn brief(p: &Value) -> Value {
    let n = number(&p["count"]);
    if n == 0 {
        return Value::Null;
    }
    let previews: Vec<_> = rows(&p["items"])
        .iter()
        .take(3)
        .map(|v| {
            format!(
                "#{} [{}] \"{}\"",
                v["index"],
                slot(v, true),
                super::clip(text(&v["text"]), 60)
            )
        })
        .collect();
    let extra = n.saturating_sub(previews.len() as u64);
    let suffix = if extra > 0 {
        format!(" (+{extra} more)")
    } else {
        String::new()
    };
    json!(format!("Queued ({n}): {}{suffix}", previews.join("; ")))
}
fn failure(p: &Value) -> Value {
    let remaining = &p["remaining"];
    let targets = rows(&p["targets"]);
    let count = number(&remaining["count"]);
    let matched: Vec<_> = rows(&remaining["items"])
        .iter()
        .filter(|item| {
            targets.is_empty()
                || targets
                    .iter()
                    .any(|t| item["text"] == *t || shown(item, text(t)))
        })
        .collect();
    let hidden = number(&remaining["moreQueued"]) + number(&remaining["moreSteering"]);
    let pending = if targets.is_empty() {
        count > 0
    } else {
        !matched.is_empty() || (hidden > 0 && number(&p["queued"]) > 0)
    };
    let plural = if count == 1 { "" } else { "s" };
    let suffix = if pending {
        match matched.as_slice() {
            [one] => format!(
                "Message is still pending in queue (#{} [{}]; {count} pending).",
                one["index"],
                slot(one, false)
            ),
            [] => format!("Queue still has {count} pending message{plural}."),
            _ => format!(
                "{} targeted messages are still pending in queue ({count} pending).",
                matched.len()
            ),
        }
    } else if count > 0 {
        format!(
            "Targeted message is no longer pending in queue ({count} other message{plural} pending)."
        )
    } else {
        "No messages are pending in the queue.".into()
    };
    let base = text(&p["error"]);
    let message = format!("{}. {suffix}", base.strip_suffix('.').unwrap_or(base));
    json!({"error":message,"stillPending":pending})
}
fn plan(p: Value) -> Reply {
    let name = text(&p["name"]);
    let status = text(&p["status"]);
    if status == "starting" {
        return Ok(
            json!({"error":format!("{name} is still starting up: try again in a few seconds")}),
        );
    }
    if status == "needs_input" {
        let activity = p["activity"].as_str().unwrap_or("a prompt");
        return Ok(
            json!({"error":format!("{name} is waiting on an answer in its own terminal ({activity}): someone has to answer it there")}),
        );
    }
    let items = rows(&p["items"]);
    if items.is_empty() {
        return Ok(json!({"error":format!("{name} has no queued messages to promote")}));
    }
    let selected = Workers::Turns.call("promote", p.clone())?;
    let indices = rows(&selected);
    if indices.is_empty() {
        let index = &p["index"];
        return Ok(
            json!({"error":format!("No queued message #{index} on {name} (queue has {})",items.len())}),
        );
    }
    let targets: Vec<_> = indices.iter().map(|k| &items[number(k) as usize]).collect();
    let texts: Vec<_> = targets.iter().map(|it| text(&it["text"])).collect();
    if p["urgent"] == true {
        if let Some(preview) = targets.iter().find(|t| t["preview"] == true) {
            let i = &preview["index"];
            let message = format!(
                "Queued message #{i} was typed directly in the terminal and only its truncated preview is visible; promote without urgent first or re-send full text with urgent: true"
            );
            return Ok(json!({"error":message,"targets":texts}));
        }
        let joined = texts.join("\n\n");
        if joined.trim().is_empty() {
            return Ok(json!({"error":"Empty prompt","targets":texts}));
        }
        return Ok(json!({"selected":selected,"urgent":joined}));
    }
    Ok(json!({"selected":selected}))
}
fn promote(p: &Value) -> Value {
    let item = &p["item"];
    if item["source"] == "outbox" {
        if !matches!(text(&p["status"]), "done" | "idle") {
            return json!({"action":"hold"});
        }
        let outbox = rows(&p["outbox"]);
        let index = item["outboxIndex"]
            .as_u64()
            .map(|i| i as usize)
            .filter(|i| outbox.get(*i) == Some(&item["text"]))
            .or_else(|| outbox.iter().position(|s| s == &item["text"]));
        return json!({"action":"send","index":index.map_or(-1,|n|n as i64)});
    }
    if item["inFlightIndex"].is_number() {
        return json!({"action":"submit","index":item["inFlightIndex"]});
    }
    if item["delivery"] != "after_turn" {
        return json!({"action":"skip"});
    }
    if item["droidIndex"].is_number() && p["attached"] == true {
        return json!({"action":"drive","index":item["droidIndex"]});
    }
    json!({"action":"notice"})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replacing_a_queue_target_mid_navigation_never_deletes_the_new_item() {
        let mut driver = Driver::default();
        let mut p = json!({"action":"delete","index":1,"target":{"group":"queued","text":"wanted"},"snapshot":{"reviewActive":false,"items":[]}});
        assert_eq!(driver.step(&p)["write"], REVIEW);
        p["snapshot"] = json!({"reviewActive":true,"items":[{"text":"first","group":"queued"},{"text":"wanted","group":"queued"}]});
        assert_eq!(driver.step(&p)["write"], DOWN);
        p["snapshot"]["items"][1]["text"] = json!("replacement");
        let aborted = driver.step(&p);
        assert_eq!(aborted["done"], false);
        assert_eq!(aborted["write"], REVIEW);
    }
}
