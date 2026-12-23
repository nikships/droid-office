//! Stateful office services. No dependence on a particular event loop, UI,
//! JavaScript runtime or transport. Each service belongs to its caller.
use serde_json::Value;

pub mod access;
pub mod building;
pub mod dispatch;
pub mod factory_sdk;
pub mod workers;
pub enum Engine {
    Access(Box<access::Access>),
    Workers(Box<workers::Workers>),
    Building(Box<building::Building>),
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
            Self::Dispatch(service) => service.call(action, payload),
        }
    }
}
