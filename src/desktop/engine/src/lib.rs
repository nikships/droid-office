//! Stateful office services. No dependence on a particular event loop, UI,
//! JavaScript runtime or transport. Each service belongs to its caller.
use serde_json::Value;

pub mod access;
pub mod building;
pub mod catalog;
pub mod dispatch;
pub mod factory_sdk;
pub mod floor;
pub mod labels;
pub mod mission;
pub mod telemetry;
pub mod thread;
pub mod voice;
pub mod whiteboard;
pub mod workers;
pub enum Engine {
    Access(Box<access::Access>),
    Workers(Box<workers::Workers>),
    Building(Box<building::Building>),
    Voice(Box<voice::Voice>),
    Whiteboard(Box<whiteboard::Whiteboard>),
    Thread(Box<thread::Thread>),
    Catalog(Box<catalog::Catalog>),
    Labels(Box<labels::Labels>),
    Floor(Box<floor::Floor>),
    Telemetry(Box<telemetry::Telemetry>),
    Mission(Box<mission::Mission>),
    Dispatch(Box<dispatch::Dispatch>),
}

impl Engine {
    pub fn new(service: &str, init: Value) -> Result<Self, String> {
        match service {
            "access" => access::Access::new(init).map(Box::new).map(Self::Access),
            "workers" => workers::Workers::new(init).map(Box::new).map(Self::Workers),
            "building" => building::Building::new(init)
                .map(Box::new)
                .map(Self::Building),
            "voice" => voice::Voice::new(init).map(Box::new).map(Self::Voice),
            "whiteboard" => whiteboard::Whiteboard::new(init)
                .map(Box::new)
                .map(Self::Whiteboard),
            "thread" => thread::Thread::new(init).map(Box::new).map(Self::Thread),
            "catalog" => catalog::Catalog::new(init).map(Box::new).map(Self::Catalog),
            "labels" => labels::Labels::new(init).map(Box::new).map(Self::Labels),
            "floor" => floor::Floor::new(init).map(Box::new).map(Self::Floor),
            "telemetry" => telemetry::Telemetry::new(init)
                .map(Box::new)
                .map(Self::Telemetry),
            "mission" => mission::Mission::new(init).map(Box::new).map(Self::Mission),
            "dispatch" => dispatch::Dispatch::new(init)
                .map(Box::new)
                .map(Self::Dispatch),
            _ => Err(format!("Unknown office service {service}")),
        }
    }
    pub fn call(&mut self, action: &str, payload: Value) -> Result<Value, String> {
        match self {
            Self::Access(service) => service.call(action, payload),
            Self::Workers(service) => service.call(action, payload),
            Self::Building(service) => service.call(action, payload),
            Self::Voice(service) => service.call(action, payload),
            Self::Whiteboard(service) => service.call(action, payload),
            Self::Thread(service) => service.call(action, payload),
            Self::Catalog(service) => service.call(action, payload),
            Self::Labels(service) => service.call(action, payload),
            Self::Floor(service) => service.call(action, payload),
            Self::Telemetry(service) => service.call(action, payload),
            Self::Mission(service) => service.call(action, payload),
            Self::Dispatch(service) => service.call(action, payload),
        }
    }
}
