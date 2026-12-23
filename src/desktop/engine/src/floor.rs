//! Per-office activity and per-floor services. Live terminals, sockets and
//! attachment buffers stay with the host. Each instance owns one state machine.
use serde_json::Value;
mod activity;
mod chat;
mod setup;
mod visits;

pub struct Floor(Service);

enum Service {
    Activity(activity::Activity),
    Chat(chat::Chat),
    Setup(setup::Setup),
    Visits(visits::Visits),
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

impl Floor {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self(match text(&init["service"]) {
            "activity" => Service::Activity(activity::Activity::load(text(&init["dataDir"]))),
            "chat" => Service::Chat(chat::Chat::new(&init)),
            "setup" => Service::Setup(setup::Setup::default()),
            "visits" => Service::Visits(visits::Visits::default()),
            _ => return Err("Unknown floor service".into()),
        }))
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match &mut self.0 {
            Service::Activity(s) => s.call(action, p),
            Service::Chat(s) => s.call(action, p),
            Service::Setup(s) => s.call(action, p),
            Service::Visits(s) => s.call(action, p),
        }
    }
}
