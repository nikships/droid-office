//! Playback arbitration belongs to a call. A generation ends atomically on
//! rewinds, interruptions, replays and skips. Late acknowledgements cannot
//! affect the next generation, even if its sentence numbers are the same.
use super::*;
use std::collections::{BTreeMap, VecDeque};

#[derive(Default)]
struct Heard {
    words: Vec<String>,
    count: usize,
    complete: bool,
}
#[derive(Default)]
struct Sent {
    id: String,
    sentences: BTreeMap<usize, Heard>,
}
impl Sent {
    fn incomplete(&self) -> Option<usize> {
        self.sentences
            .iter()
            .find(|(_, s)| !s.complete)
            .map(|(&i, _)| i)
    }
}
#[derive(Default, PartialEq)]
enum Phase {
    #[default]
    Waiting,
    Starting,
    Live,
    Ended,
}
#[derive(Default)]
pub(super) struct Playback {
    phase: Phase,
    generation: String,
    sent: Vec<Sent>,
    queue: VecDeque<Value>,
    active: Option<Value>,
    replay: Option<String>,
    last: Option<String>,
    prompt: Option<Value>,
    interrupted: Option<Value>,
    pending: Option<String>,
    shown: Value,
}

fn timestamp(ms: i64) -> Result<String, String> {
    let t = time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        t.year(),
        u8::from(t.month()),
        t.day(),
        t.hour(),
        t.minute(),
        t.second(),
        t.millisecond()
    ))
}
impl Playback {
    fn progress(&mut self, p: &Value) {
        if p["generationId"] != self.generation {
            return;
        }
        let id = text(p, "messageId");
        let Some(index) = p["sentenceIndex"].as_u64() else {
            return;
        };
        let Some(sent) = self.sent.iter_mut().find(|s| s.id == id) else {
            return;
        };
        let Some(heard) = sent.sentences.get_mut(&(index as usize)) else {
            return;
        };
        heard.complete |= p["completed"] == true;
        let count = p["wordsHeard"].as_u64().unwrap_or_default() as usize;
        heard.count = if heard.complete {
            heard.words.len()
        } else {
            heard.count.max(count.min(heard.words.len()))
        };
        self.last = Some(id.to_owned());
    }
    fn sent(&mut self, p: &Value) {
        if p["generationId"] != self.generation {
            return;
        }
        let id = text(p, "messageId");
        let Some(index) = p["sentenceIndex"].as_u64() else {
            return;
        };
        let n = self
            .sent
            .iter()
            .position(|s| s.id == id)
            .unwrap_or_else(|| {
                self.sent.push(Sent {
                    id: id.to_owned(),
                    ..Sent::default()
                });
                self.sent.len() - 1
            });
        self.sent[n].sentences.insert(
            index as usize,
            Heard {
                words: list(&p["words"])
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_owned))
                    .collect(),
                ..Heard::default()
            },
        );
    }
    fn note(&self, p: &Value) -> Result<String, String> {
        let at = timestamp(p["now"].as_i64().ok_or("missing call time")?)?;
        let mut lines = vec![format!("The owner interrupted at {at}.")];
        if let Some(sent) = self.sent.iter().find(|s| Some(&s.id) == self.last.as_ref()) {
            for (i, line) in list(&p["sentences"]).iter().enumerate() {
                let n = i + 1;
                lines.push(match sent.sentences.get(&i) {
                    Some(s) if s.complete => format!("Heard sentence {n}: {line}"),
                    Some(s) if s.count > 0 => {
                        let words = json!(s.words[..s.count].join(" "));
                        format!(
                            "Heard up to {words} in sentence {n}. Did not hear the rest of {line}"
                        )
                    }
                    _ => format!("Did not hear sentence {n} in full: {line}"),
                });
            }
        } else {
            lines.push("No narration playback was reported.".into());
        }
        let mut units = 0;
        Ok(lines
            .join("\n")
            .chars()
            .take_while(|c| {
                units += c.len_utf16();
                units <= 12000
            })
            .collect())
    }
    fn reset(&mut self, p: &Value) {
        if p["keepQueue"] == true {
            let eligible = |id: &str| {
                p["skip"] != id
                    && p["kept"]
                        .as_array()
                        .is_none_or(|ids| ids.iter().any(|x| x == id))
            };
            let mut resume = VecDeque::new();
            for s in &self.sent {
                if eligible(&s.id)
                    && Some(&s.id) != self.replay.as_ref()
                    && let Some(i) = s.incomplete()
                {
                    resume.push_back(json!({"id":s.id,"text":"","nextSentence":i}));
                }
            }
            if let Some(mut job) = self.active.take() {
                let id = text(&job, "id");
                if eligible(id) && !resume.iter().any(|item| item["id"] == id) {
                    if let Some(i) = self
                        .sent
                        .iter()
                        .find(|s| s.id == id)
                        .and_then(|s| s.sentences.keys().next_back())
                    {
                        job["nextSentence"] = json!(i + 1);
                    }
                    resume.push_back(job);
                }
            }
            resume.append(&mut self.queue);
            self.queue = resume;
        } else {
            self.queue.clear();
        }
        self.active = None;
        self.generation = text(p, "generationId").to_owned();
        self.last = None;
        self.sent.clear();
        self.replay = None;
    }
    fn rewind(&mut self, p: &Value) -> bool {
        let kept = |id: &str| list(p).iter().any(|x| x == id);
        self.queue.retain(|m| kept(text(m, "id")));
        self.active.as_ref().is_some_and(|m| !kept(text(m, "id")))
            || self
                .sent
                .iter()
                .any(|s| !kept(&s.id) && s.incomplete().is_some())
    }
    fn submit(&mut self, p: Value) -> Value {
        if p["waiting"] == true {
            return json!(
                "Answer the Orchestrator’s question in the office before sending a message."
            );
        }
        if self.prompt.is_some() {
            return json!("A message is already waiting for the interrupted turn to stop.");
        }
        self.prompt = Some(p);
        Value::Null
    }
    fn flush(&mut self, turn: &Value) -> Value {
        let Some(prompt) = &self.prompt else {
            return Value::Null;
        };
        if turn["waiting"] == true || turn["working"] == true {
            let cancel = turn["waiting"] != true
                && prompt["id"] == turn["id"]
                && self.interrupted.as_ref() != Some(&turn["id"]);
            return json!({"retry":true,"cancel":cancel});
        }
        let mut result = json!({"text":prompt["text"]});
        if let Some(note) = &self.pending {
            result["note"] = json!(note);
        }
        self.prompt = None;
        result
    }
    fn mission(&mut self, p: &Value) -> Value {
        let turn = &p["turn"];
        let working = turn["working"] == true;
        let waiting = turn["waiting"] == true;
        if !working || self.interrupted.as_ref() != Some(&turn["id"]) {
            self.interrupted = None;
        }
        let team: Vec<_> = list(&p["team"])
            .iter()
            .filter(|m| matches!(text(m, "status"), "working" | "starting"))
            .collect();
        let phase = if waiting {
            "waiting"
        } else if working {
            "working"
        } else {
            "idle"
        };
        let mut frame = json!({"t":"state","phase":phase});
        if let Some(id) = turn.get("id") {
            frame["turnId"] = id.clone();
        }
        if waiting || working || !team.is_empty() {
            let label = if waiting {
                "Paused until you answer".into()
            } else if working {
                if p["asked"] == true {
                    "Working on your request".into()
                } else {
                    "Working on an update".into()
                }
            } else {
                let names = team
                    .iter()
                    .take(3)
                    .map(|m| text(m, "name"))
                    .collect::<Vec<_>>();
                let shown = if names.len() == 3 {
                    format!("{}, {} and {}", names[0], names[1], names[2])
                } else {
                    names.join(" and ")
                };
                let more = if team.len() > 3 {
                    format!(" and {} more", team.len() - 3)
                } else {
                    String::new()
                };
                format!(
                    "{shown}{more} {} still working",
                    if team.len() == 1 { "is" } else { "are" }
                )
            };
            let members = team
                .iter()
                .take(4)
                .map(|m| {
                    let mut item = json!({"name":m["name"]});
                    if let Some(f) = m.get("floorName") {
                        item["floor"] = f.clone();
                    }
                    if !text(m, "activity").is_empty() {
                        item["doing"] = m["activity"].clone();
                    } else if m["status"] == "starting" {
                        item["doing"] = json!("Starting");
                    }
                    item
                })
                .collect::<Vec<_>>();
            frame["work"] = json!({"label":label,"paused":waiting,"timed":working&&!waiting,"team":members,"more":team.len().saturating_sub(4)});
        }
        if self.shown == frame {
            return Value::Null;
        }
        self.shown = frame.clone();
        frame
    }
    pub(super) fn call(&mut self, action: &str, p: Value) -> Reply {
        match action {
            "admit" => {
                let t = text(&p, "t");
                let allowed = match t {
                    "start" if self.phase == Phase::Waiting => {
                        self.phase = Phase::Starting;
                        true
                    }
                    "end" => self.phase != Phase::Ended,
                    "start" => false,
                    "stop-speaking" | "interrupt" => {
                        self.phase == Phase::Live && p["generationId"] == self.generation
                    }
                    _ => self.phase == Phase::Live,
                };
                return Ok(json!(allowed));
            }
            "ready" => {
                if self.phase != Phase::Starting {
                    return Ok(json!(false));
                }
                self.phase = Phase::Live;
                return Ok(json!(true));
            }
            "live" => return Ok(json!(self.phase == Phase::Live)),
            "ended" => return Ok(json!(self.phase == Phase::Ended)),
            "mission" => return Ok(self.mission(&p)),
            "submit" => return Ok(self.submit(p)),
            "flush" => return Ok(self.flush(&p)),
            "cancelled" => self.interrupted = Some(p),
            "submitted" => self.pending = None,
            "note" => {
                if self.pending.is_none() || p["replace"] == true {
                    self.pending = Some(self.note(&p)?);
                }
            }
            "last" => return Ok(json!(self.last)),
            "progress" => self.progress(&p),
            "sent" => self.sent(&p),
            "skip" => {
                return Ok(json!(
                    self.last
                        .as_deref()
                        .or(self.replay.as_deref())
                        .or_else(|| self.sent.first().map(|s| s.id.as_str()))
                        .or_else(|| self.active.as_ref().and_then(|m| m["id"].as_str()))
                ));
            }
            "replay" => self.replay = p.as_str().map(str::to_string),
            "reset" => self.reset(&p),
            "rewind" => return Ok(json!(self.rewind(&p))),
            "enqueue" => self.queue.push_back(p),
            "next" => {
                if self.active.is_some() || self.replay.is_some() {
                    return Ok(Value::Null);
                }
                self.active = self.queue.pop_front();
                return Ok(json!(self.active));
            }
            "finished" => {
                if p == self.generation {
                    self.active = None;
                    self.replay = None;
                }
            }
            "stop" => {
                if self.phase == Phase::Ended {
                    return Ok(json!(false));
                }
                *self = Self {
                    phase: Phase::Ended,
                    ..Default::default()
                };
                return Ok(json!(true));
            }
            _ => return Err("unknown playback action".into()),
        }
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rewind_requeues_incomplete_turns_and_rejects_stale_progress() {
        let mut playback = Playback::default();
        playback.reset(&json!({"generationId":"gen1"}));
        for id in ["removed", "keep"] {
            playback.sent(&json!({"generationId":"gen1","messageId":id,"sentenceIndex":0,"words":["first","second"]}));
        }
        let progress =
            json!({"generationId":"gen1","messageId":"keep","sentenceIndex":0,"wordsHeard":1});
        playback.progress(&progress);
        assert!(
            playback
                .note(&json!({"now":0,"sentences":["first second"]}))
                .unwrap()
                .contains("Heard up to \"first\"")
        );
        assert!(playback.rewind(&json!(["keep"])));
        playback.reset(&json!({"generationId":"gen2","keepQueue":true,"kept":["keep"]}));
        assert_eq!(playback.queue.len(), 1);
        assert_eq!(playback.queue[0]["id"], "keep");
        playback.sent(&json!({"generationId":"gen2","messageId":"keep","sentenceIndex":0,"words":["first","second"]}));
        playback.progress(&progress);
        assert!(playback.last.is_none());
    }
}
