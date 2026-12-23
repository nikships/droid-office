//! Opt-in diagnostic events. Only sanitized, versioned rows reach disk.
//! The host supplies process hooks and timers. Native writes are serialized
//! off the event loop, except for a final synchronous fatal error record.
mod events;
mod privacy;
mod storage;

use privacy::Secrets;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    fs, io,
    path::{Path, PathBuf},
    thread::JoinHandle,
    time::Instant,
};
use storage::{Reader, Writer};
use time::OffsetDateTime;
type Reply = Result<Value, String>;

fn now() -> i64 {
    (OffsetDateTime::now_utc().unix_timestamp_nanos() / 1000000) as i64
}
fn iso(ms: i64) -> String {
    let Ok(t) = OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1000000) else {
        return String::new();
    };
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        t.year(),
        u8::from(t.month()),
        t.day(),
        t.hour(),
        t.minute(),
        t.second(),
        t.millisecond()
    )
}
fn text<'a>(p: &'a Value, k: &str) -> &'a str {
    p[k].as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn message(e: io::Error) -> String {
    let code = match e.kind() {
        io::ErrorKind::NotADirectory => "ENOTDIR",
        io::ErrorKind::AlreadyExists => "EEXIST",
        io::ErrorKind::NotFound => "ENOENT",
        io::ErrorKind::PermissionDenied => "EACCES",
        _ => "telemetry storage",
    };
    format!("{code}: {e}")
}
fn seq(mut n: u64) -> String {
    let mut digits = vec![];
    loop {
        digits.push(char::from_digit((n % 36) as u32, 36).unwrap());
        n /= 36;
        if n == 0 {
            break;
        }
    }
    digits.into_iter().rev().collect()
}
#[derive(Clone)]
struct Row {
    at: i64,
    value: Value,
}
impl Row {
    fn line(mut self, secrets: &Secrets) -> Vec<u8> {
        secrets.scrub(&mut self.value);
        let mut line = self.value.to_string().into_bytes();
        line.push(b'\n');
        line
    }
}
struct Written {
    writer: Writer,
    result: Reply,
    dropped: u64,
}
pub struct Telemetry {
    dir: PathBuf,
    enabled: bool,
    locked: bool,
    boot: String,
    version: String,
    start: Instant,
    sequence: u64,
    part: u64,
    dropped: u64,
    reported: u64,
    secrets: Secrets,
    queue: VecDeque<Row>,
    writer: Option<Writer>,
    active: Option<JoinHandle<Written>>,
    reader: Option<Reader>,
    limits: Value,
    workers: HashMap<String, Value>,
    bursts: Vec<events::Burst>,
}
impl Telemetry {
    pub fn new(p: Value) -> Result<Self, String> {
        let dir = PathBuf::from(text(&p, "dataDir"));
        let mut random = [0u8; 8];
        getrandom::fill(&mut random).map_err(|e| e.to_string())?;
        let reader = if let Some(filter) = p.get("filter") {
            Some(Reader::new(&dir.join("telemetry"), filter.clone()).map_err(message)?)
        } else {
            None
        };
        Ok(Self {
            dir,
            enabled: p["on"] == true,
            locked: p["locked"] == true,
            boot: random.iter().map(|n| format!("{n:02x}")).collect(),
            version: text(&p, "version").into(),
            start: Instant::now(),
            sequence: 0,
            part: 0,
            dropped: 0,
            reported: 0,
            secrets: Secrets::default(),
            queue: VecDeque::new(),
            writer: None,
            active: None,
            reader,
            limits: p["limits"].clone(),
            workers: HashMap::new(),
            bursts: vec![],
        })
    }
    fn stamp(&mut self, mut value: Value) -> Row {
        let at = now();
        self.sequence += 1;
        let mut v = json!({"v":1,"id":format!("{}-{}",self.boot,seq(self.sequence)),"at":iso(at),"ms":self.start.elapsed().as_secs_f64()*1000.,"boot":self.boot});
        if let Some(obj) = value.as_object_mut() {
            for key in [
                "src",
                "surface",
                "type",
                "d",
                "cid",
                "aid",
                "rid",
                "worker",
                "floor",
                "sessionId",
            ] {
                if let Some(item) = obj.remove(key)
                    && !item.is_null()
                {
                    v[key] = item;
                }
            }
        }
        Row { at, value: v }
    }
    fn meta(&self, event: &str) -> Value {
        json!({"src":"server","surface":"office","type":"telemetry.meta","d":{"event":event,"version":self.version}})
    }
    fn record(&mut self, event: Value) {
        if self.queue.len() >= 2048 {
            self.dropped += 1;
            return;
        }
        let row = self.stamp(event);
        self.queue.push_back(row);
    }
    fn flush(&mut self) -> Reply {
        if self.active.is_some() {
            return Err("telemetry writer is busy".into());
        }
        if self.queue.is_empty() {
            return Ok(Value::Null);
        }
        let mut batch = std::mem::take(&mut self.queue);
        if self.dropped > self.reported {
            let mut meta = self.meta("drops");
            meta["d"]["count"] = json!(self.dropped - self.reported);
            self.reported = self.dropped;
            batch.push_back(self.stamp(meta));
        }
        let mut writer = self
            .writer
            .take()
            .unwrap_or_else(|| Writer::new(self.dir.join("telemetry"), &self.limits));
        let secrets = self.secrets.clone();
        // Reserve unique names up front so a fatal monitor can always write
        // its own private file without waiting on the active segment.
        let part = self.part + 1;
        let count = batch.len() as u64;
        self.part += count + 1;
        let rotation = self.stamp(self.meta("rotation"));
        let job = std::thread::Builder::new()
            .name("office-telemetry".into())
            .spawn(move || {
                let mut dropped = 0;
                let result = writer
                    .append(batch, rotation, part, &secrets, &mut dropped)
                    .map_err(message);
                if result.is_err() {
                    dropped += count;
                }
                Written {
                    writer,
                    dropped,
                    result,
                }
            });
        match job {
            Ok(handle) => {
                self.active = Some(handle);
                Ok(json!({"pending":true}))
            }
            Err(err) => {
                self.dropped += count;
                Ok(json!({"error":message(err)}))
            }
        }
    }
    fn poll(&mut self) -> Value {
        if self.active.as_ref().is_some_and(|job| !job.is_finished()) {
            return json!({"pending":true});
        }
        let Some(job) = self.active.take() else {
            return Value::Null;
        };
        let Ok(done) = job.join() else {
            return json!({"error":"Telemetry writer stopped."});
        };
        self.dropped += done.dropped;
        match done.result {
            Ok(stats) => {
                self.writer = Some(done.writer);
                stats
            }
            Err(err) => json!({"error":err}),
        }
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        Ok(match action {
            "status" => storage::status(&self.dir, &p),
            "next" => {
                return self
                    .reader
                    .as_mut()
                    .ok_or("missing telemetry reader")?
                    .next()
                    .map_err(message);
            }
            "boot" => json!(self.boot),
            "stats" => json!({"depth":self.queue.len(),"dropped":self.dropped}),
            "drop" => {
                self.dropped += 1;
                Value::Null
            }
            "control" => return events::control(&p, self.enabled, self.locked),
            "prepare" => {
                if let Err(err) = self
                    .secrets
                    .load(&self.dir)
                    .and_then(|_| storage::directory(&self.dir.join("telemetry")))
                {
                    self.enabled = false;
                    return Err(message(err));
                }
                Value::Null
            }
            "set" => {
                if self.locked {
                    return Err("DROID_OFFICE_TELEMETRY controls recording.".into());
                }
                let on = p["on"].as_bool().ok_or("Choose on or off.")?;
                storage::set(&self.dir, &p).map_err(message)?;
                // The disable boundary flushes input and an off marker first.
                if on {
                    self.enabled = true;
                }
                Value::Null
            }
            _ if !self.enabled && !matches!(action, "flush" | "poll" | "clear") => Value::Null,
            "mark" => {
                self.record(self.meta(p.as_str().unwrap_or_default()));
                Value::Null
            }
            "record" => {
                self.record(p);
                Value::Null
            }
            "fatal" => {
                self.part += 1;
                let row = self.stamp(p);
                storage::fatal(&self.dir.join("telemetry"), row, self.part, &self.secrets)
                    .map_err(message)?;
                Value::Null
            }
            "flush" => return self.flush(),
            "poll" => self.poll(),
            "clear" => {
                if self.enabled && self.locked {
                    return Err("DROID_OFFICE_TELEMETRY controls recording.".into());
                }
                if self.active.is_some() {
                    return Err("telemetry writer is busy".into());
                }
                self.queue.clear();
                self.writer = None;
                storage::clear(&self.dir.join("telemetry")).map_err(message)?;
                json!({"bytes":0})
            }
            _ => return self.event(action, p),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn disabled_and_locked_never_create_a_switch_or_fatal_log() {
        let dir = tempfile::tempdir().unwrap();
        let mut service = Telemetry::new(json!({"dataDir":dir.path(),"locked":true})).unwrap();
        let input = json!({"src":"server","type":"server.error","surface":"office","d":{"message":"offline"}});
        for action in ["record", "fatal"] {
            service.call(action, input.clone()).unwrap();
        }
        assert_eq!(service.call("stats", Value::Null).unwrap()["depth"], 0);
        assert!(service.call("set", json!({"on":true})).is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }
    #[test]
    fn worker_transition_never_appends_agent_text_to_a_shell_burst() {
        let dir = tempfile::tempdir().unwrap();
        let mut service = Telemetry::new(json!({"dataDir":dir.path(),"on":true})).unwrap();
        for (kind, data) in [("shell", "visible"), ("agent", "private")] {
            service
                .call("enable", json!([{"id":"worker","kind":kind}]))
                .unwrap();
            let p = json!({"client":{"cid":"c"},"msg":{"workerId":"worker","t":"term.input","data":data}});
            let action = service.call("begin", p.clone()).unwrap();
            service
                .call("finish", json!({"action":action,"msg":p["msg"],"start":1}))
                .unwrap();
        }
        service.call("disable", json!("off")).unwrap();
        assert_eq!(service.queue.len(), 3);
        assert_eq!(service.queue[0].value["d"]["data"], "visible");
        assert_eq!(service.queue[1].value["d"]["length"], 7);
        assert!(
            service
                .queue
                .iter()
                .all(|row| !row.value.to_string().contains("private"))
        );
        service.call("mark", json!("ignored")).unwrap();
        assert_eq!(service.queue.len(), 3);
    }
}
