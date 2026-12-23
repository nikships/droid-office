//! Terminal interaction and live worker decisions. The host owns the actual
//! PTY, terminal screen and timers, and supplies fresh snapshots before writes.
mod answers;
mod effects;
mod hooks;
mod live;
mod queue;
mod spool;
mod status;
use serde_json::{Value, json};
type Reply = Result<Value, String>;
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn number(v: &Value) -> u64 {
    v.as_u64().unwrap_or_default()
}

#[derive(Default)]
pub struct Terminal {
    answers: answers::Answers,
    queue: queue::Driver,
    live: live::Live,
}
impl Terminal {
    pub fn new(_: Value) -> Result<Self, String> {
        Ok(Self::default())
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        match action {
            s if s.starts_with("spool.") => spool::call(&s[6..], &p),
            s if s.starts_with("queue.") => self.queue.call(&s[6..], p),
            s if s.starts_with("hook.") => hooks::call(&s[5..], p),
            "inspect" => Ok(status::inspect(&p)),
            "slim" => Ok(status::slim(p)),
            s if s.starts_with("effect.") => effects::call(&s[7..], p),
            s if s.starts_with("live.") => self.live.call(&s[5..], p),
            s if s.starts_with("answer.") => self.answers.call(&s[7..], p),
            _ => Err(format!("Unknown terminal operation {action}")),
        }
    }
}

fn clip(s: &str, width: usize) -> String {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.encode_utf16().count() <= width {
        return flat;
    }
    let mut n = 0;
    let head: String = flat
        .chars()
        .take_while(|c| {
            n += c.len_utf16();
            n < width
        })
        .collect();
    format!("{head}…")
}
