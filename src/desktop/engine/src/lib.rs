//! Stateful office services. No dependence on a particular event loop, UI,
//! JavaScript runtime or transport. Each service belongs to its caller.
use serde_json::Value;

pub mod access;
pub mod board;
pub mod building;
pub mod catalog;
pub mod dispatch;
pub mod factory_sdk;
pub mod floor;
pub mod images;
pub mod labels;
pub mod mcp;
pub mod mission;
pub mod screen;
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
    Images(Box<images::Images>),
    Screen(Option<Box<screen::Screen>>),
    Board(Box<board::Board>),
    Mcp(Box<mcp::Mcp>),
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
            "images" => images::Images::new(init).map(Box::new).map(Self::Images),
            "screen" => screen::Screen::new(init)
                .map(Box::new)
                .map(Some)
                .map(Self::Screen),
            "board" => board::Board::new(init).map(Box::new).map(Self::Board),
            "mcp" => mcp::Mcp::new(init).map(Box::new).map(Self::Mcp),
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
            Self::Images(service) => service.call(action, payload),
            Self::Screen(service) if action == "dispose" => {
                *service = None;
                Ok(Value::Null)
            }
            Self::Screen(service) => service
                .as_mut()
                .ok_or("Disposed screen")?
                .call(action, payload),
            Self::Board(service) => service.call(action, payload),
            Self::Mcp(service) => service.call(action, payload),
            Self::Dispatch(service) => service.call(action, payload),
        }
    }
}

impl Engine {
    pub fn call_bytes(
        &mut self,
        action: &str,
        payload: Value,
        data: &[u8],
    ) -> Result<(Value, Vec<u8>), String> {
        match self {
            Self::Images(service) => service.call_bytes(action, payload, data),
            _ => Err(format!("Unsupported binary operation {action}")),
        }
    }
}
