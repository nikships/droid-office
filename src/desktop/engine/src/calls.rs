//! Voice call coordinator. Only callbacks and timers live in the host. A
//! generation owns its queued media work, including reads from replay cache.
//! Send only frame metadata through the coordinator, never the audio itself.
mod provider;
mod transcript;
use crate::voice::{Media, Voice};
use serde_json::{Value as V, json};
use std::collections::VecDeque;
type Reply = Result<V, String>;
#[derive(Default)]
pub struct Calls {
    voice: Voice,
    media: Media,
    transcript: transcript::Scan,
    generation: String,
    sequence: u64,
    job: V,
    lines: VecDeque<V>,
    replay: bool,
    announced: bool,
    ping_pending: bool,
    retry: bool,
    effects: Vec<V>,
}
impl Calls {
    pub fn new(_: V) -> Result<Self, String> {
        Ok(Self::default())
    }
    pub fn media(&self) -> Media {
        self.media.clone()
    }
    fn playback(&mut self, action: &str, p: V) -> Reply {
        self.voice.call(action, p)
    }
    fn emit(&mut self, v: V) {
        self.effects.push(v)
    }
    fn send(&mut self, v: V) {
        if !v.is_null() {
            self.emit(json!({"op":"send","value":v}))
        }
    }
    fn error(&mut self, text: &str) {
        self.send(json!({"t":"error","text":text}))
    }
    fn stop(&mut self, text: &str, failed: bool) -> Result<(), String> {
        if self.playback("call.stop", V::Null)? == true {
            self.clear();
            self.media.call("stop", V::Null)?;
            self.emit(json!({"op":"close","value":{"t":"ended","text":text,"failed":failed}}));
        }
        Ok(())
    }
    fn clear(&mut self) {
        self.job = V::Null;
        self.lines.clear();
        self.announced = false;
        self.replay = false;
        self.sequence += 1;
    }
    fn reset(&mut self, mut options: V, notify: bool) -> Result<(), String> {
        let mut id = [0; 16];
        getrandom::fill(&mut id).map_err(|e| e.to_string())?;
        id[6] = (id[6] & 15) | 64;
        id[8] = (id[8] & 63) | 128;
        let raw = format!("{:032x}", u128::from_be_bytes(id));
        self.clear();
        self.generation = format!(
            "{}-{}-{}-{}-{}",
            &raw[..8],
            &raw[8..12],
            &raw[12..16],
            &raw[16..20],
            &raw[20..]
        );
        options["generationId"] = json!(self.generation);
        self.media
            .call("reset", json!({"generationId":self.generation}))?;
        self.playback("call.reset", options)?;
        if notify {
            self.emit(
                json!({"op":"reset","value":{"t":"playback-reset","generationId":self.generation}}),
            )
        }
        Ok(())
    }
    fn note(&mut self, now: &V, replace: bool) -> Result<(), String> {
        let id = self.playback("call.last", V::Null)?;
        let sentences = self.media.call("text", json!({"id":id}))?;
        self.playback(
            "call.note",
            json!({"now":now,"sentences":sentences,"replace":replace}),
        )?;
        self.reset(json!({}), true)
    }
    fn flush(&mut self, turn: V) -> Result<(), String> {
        let action = self.playback("call.flush", turn.clone())?;
        if action["retry"] == true {
            if action["cancel"] == true {
                self.emit(json!({"op":"cancel","id":turn["id"],"note":true}));
            }
            // Escape may return before Droid can accept a new paste.
            if !self.retry {
                self.retry = true;
                self.emit(json!({"op":"retry","ms":200}));
            }
        } else if !action.is_null() {
            self.retry = false;
            self.emit(json!({"op":"prompt","value":action}));
        }
        Ok(())
    }
    fn next(&mut self) -> Result<(), String> {
        if !self.job.is_null() || self.playback("call.live", V::Null)? != true {
            return Ok(());
        }
        self.job = self.playback("call.next", V::Null)?;
        if self.job.is_null() {
            return Ok(());
        }
        self.sequence += 1;
        let plan = self.media.call("prepare", self.job.clone())?;
        if plan.is_null() {
            self.emit(json!({"op":"rewrite","job":self.job,"token":self.sequence}));
        } else {
            self.plan(plan)?;
        }
        Ok(())
    }
    fn plan(&mut self, mut plan: V) -> Result<(), String> {
        if let Some(lines) = plan["lines"].as_array_mut() {
            self.lines = std::mem::take(lines).into();
        }
        self.advance()
    }
    fn advance(&mut self) -> Result<(), String> {
        self.sequence += 1;
        if let Some(line) = self.lines.pop_front() {
            self.emit(json!({"op":"frame","token":self.sequence,"spoken":line["spoken"],"key":{
                "generationId":self.generation,"messageId":self.job["id"],"sentenceIndex":line["index"]
            }}));
        } else {
            self.clear();
            self.playback("call.finished", json!(self.generation))?;
            // Schedule a new turn to avoid recursing through empty cached jobs.
            self.emit(json!({"op":"next"}));
        }
        Ok(())
    }
    fn announce(&mut self) {
        if !self.announced {
            self.announced = true;
            self.send(json!({"t":"message","generationId":self.generation,"messageId":self.job["id"],"replay":self.replay}));
        }
    }
    fn command(&mut self, p: V) -> Result<(), String> {
        let m = &p["message"];
        if self.playback("call.admit", m.clone())? != true {
            return Ok(());
        }
        match m["t"].as_str().unwrap_or_default() {
            "start" => {
                self.reset(json!({}), false)?;
                self.emit(json!({"op":"start"}));
            }
            "end" => self.stop("Call ended.", false)?,
            "history" => self.send(self.media.call("history", V::Null)?),
            "type" => {
                let mut turn = p["turn"].clone();
                turn["text"] = m["text"].clone();
                if let Some(error) = self.playback("call.submit", turn)?.as_str() {
                    self.error(error)
                } else {
                    self.flush(p["turn"].clone())?
                }
            }
            "playback-progress" => {
                self.playback("call.progress", m.clone())?;
            }
            "stop-speaking" => {
                let skip = self.playback("call.skip", V::Null)?;
                self.reset(json!({"keepQueue":true,"skip":skip}), true)?;
                self.next()?;
            }
            "interrupt" if p["turn"]["id"] == m["turnId"] => {
                if let Some(progress) = m.get("progress") {
                    self.playback("call.progress", progress.clone())?;
                }
                self.note(&p["now"], true)?;
                if p["turn"]["working"] == true {
                    self.emit(json!({"op":"cancel","id":m["turnId"],"note":false}));
                }
            }
            "replay" => {
                let plan = self.media.call("replay", json!({"id":m["messageId"]}))?;
                if plan.is_null() {
                    self.error("No narration is available to replay.");
                } else {
                    self.reset(json!({"keepQueue":true,"skip":plan["messageId"]}), true)?;
                    self.playback("call.replay", plan["messageId"].clone())?;
                    self.job = json!({"id":plan["messageId"]});
                    self.replay = true;
                    self.announce();
                    self.plan(plan)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
    pub fn call(&mut self, action: &str, p: V) -> Reply {
        match action {
            op if op.starts_with("provider.") => return provider::call(op, p),
            "socket" => return Ok(json!({"maxBuffer":16*1024*1024,"pingMs":15000})),
            "ping" => return Ok(json!(!std::mem::replace(&mut self.ping_pending, true))),
            "pong" => {
                self.ping_pending = false;
                return Ok(V::Null);
            }
            "live" => return self.playback("call.live", V::Null),
            op if op.starts_with("scan.") => return self.transcript.call(op, &mut self.voice, p),
            _ => {}
        }
        self.effects.clear();
        if self.playback("call.ended", V::Null)? == true {
            return Ok(json!([]));
        }
        // A stopped job may still deliver a successful async callback.
        if matches!(action, "rewritten" | "frame") && p["token"] != self.sequence {
            return Ok(json!([]));
        }
        match action {
            "command" => self.command(p)?,
            "begin" => {
                if p["enabled"] != true {
                    self.stop(
                        "The Orchestrator is off. Turn it on in Settings → Orchestrator.",
                        true,
                    )?
                } else {
                    self.emit(json!({"op":"watch","startedAt":p["now"]}));
                }
            }
            "ready" => {
                if let Some(error) = p["error"].as_str() {
                    self.stop(error, true)?
                } else if self.playback("call.ready", V::Null)? == true {
                    self.send(json!({"t":"started","generationId":self.generation,"startedAt":p["startedAt"]}));
                    self.emit(json!({"op":"mission"}));
                    self.next()?;
                }
            }
            "mission" => {
                if p["enabled"] != true {
                    self.stop("The Orchestrator was turned off.", true)?;
                } else {
                    let frame = self.playback("call.mission", p)?;
                    self.send(frame);
                    self.emit(json!({"op":"flush"}));
                }
            }
            "retry" | "flush" => {
                if action == "retry" {
                    self.retry = false;
                }
                self.flush(p)?;
            }
            "cancelled" => {
                self.playback("call.cancelled", p["id"].clone())?;
                if p["note"] == true {
                    self.note(&p["now"], false)?;
                }
            }
            "submitted" => {
                if let Some(err) = p.as_str().filter(|e| !e.is_empty()) {
                    self.error(err)
                } else {
                    self.playback("call.submitted", V::Null)?;
                }
            }
            "rewind" => {
                if self.playback("call.rewind", p.clone())? == true {
                    self.reset(json!({"keepQueue":true,"kept":p}), true)?;
                    self.next()?;
                }
            }
            "enqueue" => {
                self.playback("call.enqueue", p)?;
                self.next()?;
            }
            "next" => self.next()?,
            "rewritten" => {
                if p["failed"] == true {
                    self.error("Could not narrate this message.");
                    self.advance()?;
                } else {
                    let mut input = self.job.clone();
                    input["lines"] = p["lines"].clone();
                    let plan = self.media.call("prepare", input)?;
                    self.plan(plan)?;
                }
            }
            "frame" => {
                if p["failed"] == true {
                    if self.replay {
                        self.error("Could not replay this message.");
                        self.lines.clear();
                    } else {
                        self.error("The voice provider could not synthesize a sentence.");
                    }
                } else {
                    self.announce();
                    self.playback("call.sent", p["sent"].clone())?;
                    self.emit(json!({"op":"deliver"}));
                }
                self.advance()?;
            }
            "stop" => self.stop(
                p["text"].as_str().unwrap_or("Call ended."),
                p["failed"] == true,
            )?,
            _ => return Err("Unknown voice call operation.".into()),
        }
        Ok(V::Array(std::mem::take(&mut self.effects)))
    }
}

#[cfg(test)]
mod tests;
