//! Per-call audio history. Bytes live in private temporary files, never named by
//! an untrusted message ID. All filesystem work for a frame runs off the host
//! event loop. A generation check on commit rejects late reads and writes.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::sync::{Arc, Mutex};
use tempfile::TempPath;
const CHUNK: usize = 24 * 1024;
const MAX: usize = 16 * 1024 * 1024;
const STALE: &str = "Narration changed.";
const FAILED: &str = "Audio cache unavailable.";

struct Cached {
    path: Arc<TempPath>,
    meta: Value,
}
struct Sentence {
    spoken: String,
    caption: String,
    audio: Option<Cached>,
}
struct Message {
    id: String,
    lines: Vec<Sentence>,
}
impl Message {
    fn playable(&self) -> bool {
        self.lines.iter().any(|line| line.audio.is_some())
    }
    fn plan(&self, from: usize, replay: bool) -> Value {
        let lines = self
            .lines
            .iter()
            .enumerate()
            .skip(from)
            .filter_map(|(index, line)| {
                if line.audio.is_some() {
                    Some(json!({"index":index}))
                } else if replay {
                    None
                } else {
                    Some(json!({"index":index,"spoken":line.spoken}))
                }
            })
            .collect::<Vec<_>>();
        json!({"messageId":self.id,"lines":lines})
    }
    fn history(&self) -> Value {
        let cached = self
            .lines
            .iter()
            .enumerate()
            .filter(|(_, line)| line.audio.is_some())
            .map(|(i, line)| json!({"sentenceIndex":i,"text":line.caption}))
            .collect::<Vec<_>>();
        json!({"messageId":self.id,"sentences":cached})
    }
}
#[derive(Default)]
struct State {
    generation: String,
    items: Vec<Message>,
}
#[derive(Default, Clone)]
pub struct Media(Arc<Mutex<State>>);
impl Media {
    pub fn call(&self, op: &str, p: Value) -> Reply {
        let mut s = self.0.lock().unwrap();
        let id = text(&p, "id");
        Ok(match op {
            "reset" => {
                s.generation = text(&p, "generationId").into();
                s.items.retain(Message::playable);
                Value::Null
            }
            "stop" => {
                *s = State::default();
                Value::Null
            }
            "history" => {
                json!({"t":"history","messages":s.items.iter().filter(|item|item.playable()).map(Message::history).collect::<Vec<_>>()})
            }
            "text" => s
                .items
                .iter()
                .find(|item| item.id == id)
                .map_or(Value::Null, |m| {
                    json!(m.lines.iter().map(|line| &line.caption).collect::<Vec<_>>())
                }),
            "replay" => s
                .items
                .iter()
                .rev()
                .find(|item| (id.is_empty() || item.id == id) && item.playable())
                .map_or(Value::Null, |m| m.plan(0, true)),
            "prepare" => {
                let from = p["nextSentence"].as_u64().unwrap_or_default() as usize;
                if let Some(m) = s.items.iter().find(|m| m.id == id) {
                    return Ok(m.plan(from, false));
                }
                let Some(lines) = p["lines"].as_array() else {
                    return Ok(Value::Null);
                };
                let lines = lines
                    .iter()
                    .filter_map(Value::as_str)
                    .filter_map(|speech| {
                        let caption = rewrite::caption(speech);
                        (!caption.is_empty()).then(|| Sentence {
                            spoken: speech.into(),
                            caption,
                            audio: None,
                        })
                    })
                    .collect::<Vec<_>>();
                if lines.is_empty() {
                    return Ok(Value::Null);
                }
                let m = Message {
                    id: id.into(),
                    lines,
                };
                let plan = m.plan(from, false);
                s.items.push(m);
                plan
            }
            _ => return Err("Unknown audio history operation.".into()),
        })
    }
    pub fn frame(&self, p: &Value, bytes: Option<Vec<u8>>) -> Reply {
        let id = text(p, "messageId");
        let index = p["sentenceIndex"].as_u64().ok_or(STALE)? as usize;
        let (caption, cache) = {
            let s = self.0.lock().unwrap();
            if s.generation.is_empty() || p["generationId"] != s.generation {
                return Err(STALE.into());
            }
            let line = s
                .items
                .iter()
                .find(|m| m.id == id)
                .and_then(|m| m.lines.get(index))
                .ok_or(STALE)?;
            (
                line.caption.clone(),
                line.audio
                    .as_ref()
                    .map(|a| (a.path.clone(), a.meta.clone())),
            )
        };
        let (bytes, meta, save) = if let Some((path, metadata)) = cache {
            let bytes = providers::read(&path, MAX as u64).map_err(|_| FAILED)?;
            (bytes, metadata, None)
        } else {
            let data = bytes
                .filter(|b| !b.is_empty() && b.len() <= MAX)
                .ok_or(FAILED)?;
            if !std::env::temp_dir().is_dir() {
                return Err(FAILED.into());
            }
            let mut f = tempfile::Builder::new()
                .prefix("office-voice-history-")
                .tempfile()
                .map_err(|_| FAILED)?;
            f.write_all(&data).map_err(|_| FAILED)?;
            (data, p["meta"].clone(), Some(Arc::new(f.into_temp_path())))
        };
        let mut key =
            json!({"generationId":p["generationId"],"messageId":id,"sentenceIndex":index});
        let mut sentence = key.clone();
        sentence["t"] = json!("sentence");
        sentence["text"] = json!(caption);
        if let Some(words) = meta.get("words") {
            sentence["words"] = words.clone();
            key["words"] = json!(list(words).iter().map(|w| &w["text"]).collect::<Vec<_>>());
        }
        let mut frames = vec![sentence];
        let chunks = bytes.chunks(CHUNK);
        let count = chunks.len();
        for (n, chunk) in chunks.enumerate() {
            frames.push(json!({"t":"audio","generationId":p["generationId"],"messageId":id,"sentenceIndex":index,"format":meta["format"],"sampleRate":meta["sampleRate"],"chunkIndex":n,"final":n+1==count,"data":STANDARD.encode(chunk)}));
        }
        let mut s = self.0.lock().unwrap();
        if p["generationId"] != s.generation {
            return Err(STALE.into());
        }
        if let Some(path) = save {
            let m = s.items.iter_mut().find(|m| m.id == id).ok_or(STALE)?;
            m.lines.get_mut(index).ok_or(STALE)?.audio = Some(Cached { path, meta });
            frames.push(json!({"t":"history","messages":[m.history()],"append":true}));
        }
        drop(s);
        let mut result = json!({"sent":key});
        result["frames"] = Value::Array(frames);
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replay_is_private_to_this_call_and_discards_late_frames() {
        let media = Media::default();
        media.call("reset", json!({"generationId":"a"})).unwrap();
        media
            .call(
                "prepare",
                json!({"id":"../never-a-path","lines":["[calm] Hello."]}),
            )
            .unwrap();
        let mut p = json!({"generationId":"a","sentenceIndex":0,"messageId":"../never-a-path","meta":{"sampleRate":44100,"format":"mp3"}});
        let fresh = media.frame(&p, Some(vec![1; CHUNK + 3])).unwrap();
        let frames = &fresh["frames"];
        assert_eq!(frames[0]["text"], "Hello.");
        assert_eq!(frames[1]["final"], false);
        assert_eq!(frames[2]["final"], true);
        assert_eq!(frames[2]["data"], "AQEB");
        assert_eq!(frames[3]["t"], "history");
        media.call("reset", json!({"generationId":"b"})).unwrap();
        assert!(media.frame(&p, None).is_err());
        p["generationId"] = json!("b");
        let replay = media.frame(&p, None).unwrap();
        assert_eq!(list(&replay["frames"]).len(), 3);
        assert_eq!(replay["frames"][2]["data"], frames[2]["data"]);
        media.call("stop", Value::Null).unwrap();
        assert!(media.frame(&p, None).is_err());
        assert_eq!(
            media.call("history", Value::Null).unwrap()["messages"],
            json!([])
        );
    }
}
