//! AskUser questions may be replayed after reconnect. Carry over answers
//! only for an equivalent question set. A request replacement invalidates
//! any pending delivery, even if the menu looks the same.
use super::*;
const STALE: &str = "The question changed or was already answered. Your answer was not sent.";
pub(super) struct Entry {
    pub ask: Value,
    answers: Vec<String>,
    sending: bool,
}
fn parse(p: &Value) -> Value {
    let params = &p["params"];
    let request = text(p, "requestId");
    if request.is_empty() || params["blocking"] == false {
        return Value::Null;
    }
    let mut questions = vec![];
    for raw in list(&params["questions"]).iter().take(20) {
        let question = trim(text(raw, "question").trim(), 4000);
        let options = list(&raw["options"])
            .iter()
            .take(20)
            .map(|v| trim(v.as_str().unwrap_or_default().trim(), 500))
            .collect::<Vec<_>>();
        if question.is_empty() || options.iter().any(String::is_empty) {
            return Value::Null;
        }
        let mut q = json!({"index":raw["index"].as_i64().unwrap_or(questions.len() as i64+1),"question":question,
        "options":options,"multiSelect":raw["multiSelect"]==true});
        let topic = ["header", "topic"]
            .into_iter()
            .map(|k| text(raw, k).trim())
            .find(|s| !s.is_empty());
        if let Some(topic) = topic {
            q["topic"] = json!(trim(topic, 500));
        }
        let descriptions = (0..options.len())
            .map(|i| {
                raw["optionDescriptions"][i]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| trim(s, 4000))
            })
            .collect::<Vec<_>>();
        if descriptions.iter().any(Option::is_some) {
            q["descriptions"] = json!(descriptions);
        }
        questions.push(q);
    }
    if questions.is_empty() {
        Value::Null
    } else {
        json!({"requestId":request,"toolCallId":text(params,"toolCallId"),"questions":questions})
    }
}
fn asked(ask: &Value) -> Value {
    Value::Array(list(&ask["questions"]).iter().map(|q|{
     let mut out=json!({"question":q["question"],"options":q["options"],"multiSelect":q["multiSelect"]==true});
     if !text(q,"topic").is_empty(){out["topic"]=q["topic"].clone();}
     out
  }).collect())
}
fn menu(q: &Value) -> Value {
    let choices = list(&q["options"])
        .iter()
        .enumerate()
        .map(|(i, label)| {
            let mut choice = json!({"number":i+1,"label":label});
            if q["descriptions"][i].is_string() {
                choice["description"] = q["descriptions"][i].clone();
            }
            choice
        })
        .collect::<Vec<_>>();
    let mut out = json!({"question":q["question"],"freeText":true,"choices":choices});
    if q["multiSelect"] == true {
        out["multiSelect"] = json!(true);
    }
    out
}
fn same_menu(a: &Value, b: &Value) -> bool {
    if !a["choices"].is_array() || !b["choices"].is_array() {
        return false;
    }
    let left = list(&a["choices"]);
    let right = list(&b["choices"]);
    a["question"] == b["question"]
        && (a["multiSelect"] == true) == (b["multiSelect"] == true)
        && a["freeText"] == b["freeText"]
        && a.get("review") == b.get("review")
        && left.len() == right.len()
        && left.iter().zip(right).all(|(x, y)| {
            ["number", "label", "description"]
                .iter()
                .all(|k| x.get(k) == y.get(k))
        })
}
fn answer(current: &Value, shown: &Value, reply: &Value) -> Result<String, &'static str> {
    if !same_menu(current, shown) {
        return Err(STALE);
    }
    let typed = trim(text(reply, "text").trim(), 20000);
    let nums = list(&reply["choices"]);
    if reply.get("text").is_some() && typed.is_empty() && nums.is_empty() {
        return Err("Write an answer, or pick one.");
    }
    let choices = list(&current["choices"]);
    let label = |n: &Value| {
        choices
            .iter()
            .find(|c| c["number"] == *n)
            .and_then(|c| c["label"].as_str())
    };
    if current["multiSelect"] == true {
        if reply.get("choice").is_some() {
            return Err("Select the answers, then submit them together.");
        }
        let mut picked = vec![];
        for c in choices {
            if nums.contains(&c["number"]) {
                picked.push(text(c, "label"));
            }
        }
        if picked.len() != nums.len() {
            return Err("Those choices are no longer available.");
        }
        if !typed.is_empty() {
            picked.push(&typed);
        }
        if picked.is_empty() {
            return Err("Select at least one answer.");
        }
        return Ok(picked.join(", "));
    }
    if reply.get("choices").is_some() {
        return Err("Pick one answer.");
    }
    if !typed.is_empty() {
        return Ok(typed);
    }
    label(&reply["choice"])
        .map(str::to_owned)
        .ok_or("That choice is no longer available.")
}
pub(super) fn policy(a: &str, p: &Value) -> Reply {
    Ok(match a {
        "question.parse" => parse(p),
        "question.asked" => asked(p),
        "question.menu" => menu(p),
        "question.answer" => match answer(&p["current"], &p["shown"], &p["reply"]) {
            Ok(v) => json!({"answer":v}),
            Err(e) => json!({"error":e}),
        },
        "question.validate" => {
            let single = p["choice"].is_number();
            let multi = p["choices"].is_array() && list(&p["choices"]).iter().all(Value::is_number);
            let typed = p["text"].is_string();
            if !p["menu"].is_object() {
                json!(STALE)
            } else if p.get("choices").is_some() && !multi {
                json!("Send checkbox selections as numbered choices.")
            } else if if single {
                multi || typed
            } else {
                !multi && !typed
            } {
                json!("Send one choice, a checkbox selection, or a typed answer.")
            } else {
                Value::Null
            }
        }
        _ => return Err("Unknown question operation".into()),
    })
}
fn equivalent(old: &Value, next: &mut Value) -> bool {
    if old["toolCallId"] != next["toolCallId"]
        || text(old, "toolCallId").is_empty() && old["requestId"] != next["requestId"]
    {
        return false;
    }
    let prior = list(&old["questions"]);
    if prior.len() != list(&next["questions"]).len() {
        return false;
    }
    for (i, q) in prior.iter().enumerate() {
        let n = &next["questions"][i];
        if ["question", "index", "topic", "options", "multiSelect"]
            .iter()
            .any(|k| q[k] != n[k])
            || q["descriptions"].is_array()
                && n["descriptions"].is_array()
                && q["descriptions"] != n["descriptions"]
        {
            return false;
        }
    }
    for (i, q) in prior.iter().enumerate() {
        if next["questions"][i]["descriptions"].is_null() && q["descriptions"].is_array() {
            next["questions"][i]["descriptions"] = q["descriptions"].clone();
        }
    }
    true
}
impl Worker {
    pub(super) fn clear_ask(&mut self) {
        self.ask = None;
        remove(&mut self.info, "ask");
        remove(&mut self.info["cloud"], "menu");
    }
    pub(super) fn finish_ask(&mut self, wall: i64) {
        self.clear_ask();
        if self.info["status"] == "needs_input" && !self.wait {
            self.status("working", wall);
        }
    }
    fn show(&mut self, wall: i64) {
        let Some(entry) = &self.ask else { return };
        self.turn["seenBusy"] = json!(true);
        self.info["ask"] = json!({"kind":"question","questions":asked(&entry.ask)});
        if let Some(q) = list(&entry.ask["questions"]).get(entry.answers.len()) {
            self.info["cloud"]["menu"] = menu(q);
        } else {
            remove(&mut self.info["cloud"], "menu");
        }
        self.status("needs_input", wall);
    }
    pub(super) fn ask_command(&mut self, a: &str, p: &Value, wall: i64) -> Reply {
        match a {
            "ask.set" => {
                self.revision += 1;
                let mut next = p["ask"].clone();
                if !next.is_object() {
                    self.clear_ask();
                    return Ok(Value::Null);
                }
                if let Some(entry) = &mut self.ask
                    && equivalent(&entry.ask, &mut next)
                {
                    if entry.ask["requestId"] != next["requestId"] {
                        self.question += 1;
                        entry.sending = false;
                    }
                    entry.ask = next;
                } else {
                    self.question += 1;
                    self.ask = Some(Entry {
                        ask: next,
                        answers: vec![],
                        sending: false,
                    });
                }
                self.show(wall);
                Ok(Value::Null)
            }
            "ask.wait" => {
                self.revision += 1;
                let previous = self.wait;
                self.wait = p["wait"] == true;
                if self.wait {
                    self.stream_state("waiting_for_tool_confirmation", false, wall, wall);
                } else if previous && self.ask.is_none() {
                    self.finish_ask(wall);
                    return Ok(json!(true));
                }
                Ok(json!(false))
            }
            "ask.begin" => {
                let Some(entry) = &mut self.ask else {
                    return Ok(json!({"error":STALE}));
                };
                if entry.sending {
                    return Ok(json!({"error":"The office is already sending this answer."}));
                }
                let next = match answer(&self.info["cloud"]["menu"], &p["shown"], &p["reply"]) {
                    Ok(v) => v,
                    Err(error) => return Ok(json!({"error":error})),
                };
                let questions = list(&entry.ask["questions"]);
                if entry.answers.len() + 1 < questions.len() {
                    entry.answers.push(next);
                    self.show(wall);
                    return Ok(json!({}));
                }
                entry.sending = true;
                let answers = questions
                    .iter()
                    .zip(entry.answers.iter().chain(std::iter::once(&next)))
                    .map(|(q, a)| json!({"index":q["index"],"question":q["question"],"answer":a}))
                    .collect::<Vec<_>>();
                Ok(
                    json!({"answers":answers,"requestId":entry.ask["requestId"],"token":self.question}),
                )
            }
            "ask.end" => {
                if let Some(entry) = &mut self.ask
                    && p["token"] == self.question
                {
                    entry.sending = false;
                    if p["ok"] == true {
                        self.revision += 1;
                        self.finish_ask(wall);
                        return Ok(json!(true));
                    }
                }
                Ok(json!(false))
            }
            _ => Err("Unknown cloud answer operation".into()),
        }
    }
}
