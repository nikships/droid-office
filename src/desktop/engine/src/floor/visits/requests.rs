use super::{ASK_REPLY, Ended, Note, Run, Visits, no, ok, text};
use serde_json::{Value, json};

fn prefix(s: &str, n: usize) -> String {
    String::from_utf16_lossy(&s.encode_utf16().take(n).collect::<Vec<_>>())
}
fn normal(v: &Value, max: usize) -> String {
    prefix(&text(v).replace("\r\n", "\n").replace('\r', "\n"), max)
        .trim()
        .to_owned()
}
fn clip(s: &str, n: usize) -> String {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.encode_utf16().count() > n {
        format!("{}…", prefix(&flat, n - 1))
    } else {
        flat
    }
}
fn person(w: &Value) -> Value {
    json!({"id":w["id"],"name":w["name"],"desk":w["desk"]})
}
fn independent(w: &Value) -> bool {
    w["kind"] == "agent" && text(&w["lead"]).is_empty() && w["cloud"] != true
}
fn list(p: &Value) -> impl Iterator<Item = &Value> {
    p["workers"].as_array().into_iter().flatten()
}
fn resolve<'a>(p: &'a Value, b: &Value) -> Result<&'a Value, Value> {
    let name = text(&b["worker"]);
    let want = name.trim().to_lowercase();
    if want.is_empty() {
        return Err(no(
            400,
            "Name the worker to visit: visit_roster lists who is here",
        ));
    }
    let Some(host) = list(p).find(|w| w["id"] == want || text(&w["name"]).to_lowercase() == want)
    else {
        return Err(no(
            404,
            format!(
                "No one called {} on this floor's roster: visit_roster lists who you can visit",
                clip(name, 40)
            ),
        ));
    };
    if host["id"] == p["caller"]["id"] {
        return Err(no(400, "That's you: visit someone else"));
    }
    let name = text(&host["name"]);
    if !text(&host["lead"]).is_empty() {
        return Err(no(
            403,
            format!(
                "{name} is a subagent: subagents can't be visited, and only their own lead reaches them"
            ),
        ));
    }
    if !independent(host) {
        return Err(no(
            403,
            format!("{name} isn't an agent at a desk here, so it can't be visited"),
        ));
    }
    Ok(host)
}
impl Visits {
    pub(super) fn cannot(&self, p: &Value) -> Value {
        let w = &p["caller"];
        if p["on"] != true {
            return json!(
                "Visits between workers are turned off in this office (⚙️ Settings → Subagents & visits → Visits)"
            );
        }
        if !text(&w["lead"]).is_empty() {
            let boss = p["boss"].as_str().unwrap_or("your lead");
            return json!(format!(
                "You're a subagent of {boss}: subagents don't visit other workers or see the roster. Ask {boss} with team_report and question: true instead"
            ));
        }
        if !independent(w) {
            return json!("Only agents at a desk on this floor visit other workers");
        }
        Value::Null
    }
    fn sending(&self, id: &str) -> Option<&Run> {
        self.open.values().find(|r| r.sending && r.visitor == id)
    }
    fn roster(&self, p: &Value) -> Value {
        let mut workers: Vec<_> = list(p).filter(|w| independent(w)).collect();
        workers.sort_by_key(|w| w["createdAt"].as_i64().unwrap_or_default());
        workers
            .into_iter()
            .map(|w| {
                let mut entry = person(w);
                entry["status"] = w["status"].clone();
                entry["busy"] = json!(matches!(
                    text(&w["status"]),
                    "starting" | "working" | "needs_input"
                ));
                if w["task"].is_string() {
                    entry["task"] = w["task"].clone()
                }
                if !text(&w["activity"]).is_empty() {
                    entry["activity"] = w["activity"].clone()
                }
                if w["id"] == p["caller"]["id"] {
                    entry["you"] = json!(true)
                }
                if let Some(r) = self.sending(text(&w["id"])) {
                    entry["visiting"] = json!(r.host_name)
                }
                entry
            })
            .collect()
    }
    pub(super) fn request(&mut self, p: &Value, now: i64) -> Result<Value, String> {
        if let Some(why) = self.cannot(p).as_str() {
            return Ok(no(403, why));
        }
        let b = &p["raw"];
        let caller = &p["caller"];
        let from = text(&caller["id"]);
        let name = text(&caller["name"]);
        let desk = text(&caller["desk"]);
        let action = text(&b["action"]);
        match action {
            "whoami" | "roster" => {
                let mut body = json!({"you":person(caller)});
                if let Some(r) = self.sending(from) {
                    body["visiting"] = json!({"visit":r.id,"host":r.host_name,"kind":r.kind})
                }
                if let Some(q) = self.inbox.iter().find(|q| q.host == from) {
                    body["queued"] = json!(q.notes.len())
                }
                if action == "roster" {
                    body["roster"] = self.roster(p)
                }
                Ok(ok(body))
            }
            "look" => {
                let host = match resolve(p, b) {
                    Ok(w) => w,
                    Err(e) => return Ok(e),
                };
                let lines = b["lines"]
                    .as_f64()
                    .filter(|x| x.fract() == 0.)
                    .map_or(80, |x| x.clamp(1., 400.) as usize);
                Ok(
                    json!({"look":{"id":host["id"],"name":host["name"],"status":host["status"],"lines":lines}}),
                )
            }
            "reply" => Ok(self.reply(caller, b, now)),
            "visit" => {
                let kind = text(&b["kind"]);
                let (what, verb, icon) = match kind {
                    "tell" => ("message", "told", "💬"),
                    "ask" => ("question", "asked", "❓"),
                    "handoff" => ("task", "handed a task to", "📦"),
                    _ => return Ok(no(400, "A visit is one of tell, ask, handoff")),
                };
                let host = match resolve(p, b) {
                    Ok(w) => w,
                    Err(e) => return Ok(e),
                };
                let to = text(&host["id"]);
                let target = text(&host["name"]);
                let body = normal(&b["text"], 20_000);
                if body.is_empty() {
                    return Ok(no(
                        400,
                        format!("Give the {what} in visit_message's text parameter"),
                    ));
                }
                if let Some(r) = self.sending(from) {
                    return Ok(no(
                        409,
                        format!(
                            "You're already on a visit to {} ({}): one at a time",
                            r.host_name, r.id
                        ),
                    ));
                }
                let id = loop {
                    let id = format!("v-{:08x}", getrandom::u32().map_err(|e| e.to_string())?);
                    if !self.open.contains_key(&id)
                        && !self.ended.contains_key(&id)
                        && !self
                            .inbox
                            .iter()
                            .any(|q| q.notes.iter().any(|n| n.id == id))
                    {
                        break id;
                    }
                };
                let urgent = b["urgent"] == true;
                let title = if kind == "handoff" {
                    normal(&b["title"], 80)
                } else {
                    String::new()
                };
                self.open.insert(
                    id.clone(),
                    Run {
                        id: id.clone(),
                        kind: kind.into(),
                        visitor: from.into(),
                        visitor_name: name.into(),
                        host: to.into(),
                        host_name: target.into(),
                        since: now,
                        sending: true,
                        delivered: false,
                        deadline: (kind == "ask").then_some(now + ASK_REPLY),
                    },
                );
                let toast = format!(
                    "{icon} {name} {verb} {target}{}: “{}”",
                    if urgent { " (urgent)" } else { "" },
                    clip(&body, 90)
                );
                self.queue(
                    to,
                    Note {
                        id: id.clone(),
                        from: from.into(),
                        name: name.into(),
                        desk: desk.into(),
                        kind: kind.into(),
                        urgent,
                        text: body,
                        title,
                        interrupted: None,
                        question: None,
                    },
                );
                Ok(
                    json!({"target":to,"body":{"visit":id,"kind":kind,"host":person(host)},"toast":toast}),
                )
            }
            _ => Ok(no(
                400,
                "Unknown action: use whoami, roster, visit, look or reply",
            )),
        }
    }
    fn reply(&mut self, caller: &Value, b: &Value, now: i64) -> Value {
        let id = text(&b["visit"]).trim();
        let from = text(&caller["id"]);
        let name = text(&caller["name"]);
        let run = self
            .open
            .get(id)
            .filter(|r| r.kind == "ask")
            .or_else(|| self.ended.get(id).map(|e| &e.run));
        let Some(run) = run.filter(|r| r.host == from) else {
            let label = if id.is_empty() {
                "(none given)".into()
            } else {
                clip(id, 20)
            };
            return no(
                404,
                format!(
                    "No question {label} is addressed to you: the visit id is in the message that asked it"
                ),
            );
        };
        let body = normal(&b["text"], 20_000);
        if body.is_empty() {
            return no(400, "Give the answer in visit_reply’s text parameter");
        }
        if let Some(ended) = self.ended.get(id) {
            if let Some(reason) = &ended.error {
                return no(409, reason);
            }
            return no(
                409,
                format!(
                    "You already answered this ask. Use visit_message to tell {} anything else",
                    run.visitor_name
                ),
            );
        }
        if run.deadline.is_some_and(|t| now >= t) {
            let error = "This ask expired: questions stay open for 30 minutes after delivery. Use visit_message to send a tell instead.";
            self.close(id, error.into(), now);
            return no(409, error);
        }
        if !run.delivered {
            return no(
                409,
                "This question has not been delivered to your session yet",
            );
        }
        let run = self.open.remove(id).expect("open question");
        let toast = format!(
            "💬 {name} answered {}: “{}”",
            run.visitor_name,
            clip(&body, 90)
        );
        self.queue(
            &run.visitor,
            Note {
                id: id.into(),
                from: from.into(),
                name: name.into(),
                desk: text(&caller["desk"]).into(),
                kind: "reply".into(),
                urgent: false,
                text: body,
                title: String::new(),
                interrupted: None,
                question: Some(run.clone()),
            },
        );
        let result =
            json!({"target":run.visitor,"body":{"visit":id,"to":run.visitor_name},"toast":toast});
        self.ended.insert(
            id.into(),
            Ended {
                run,
                at: now,
                error: None,
            },
        );
        result
    }
}
