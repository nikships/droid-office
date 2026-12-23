//! Stateful office services. No dependence on a particular event loop, UI,
//! JavaScript runtime or transport. Each service belongs to its caller.
use serde_json::Value;

pub mod access;
pub mod api;
pub mod board;
pub mod building;
pub mod calls;
pub mod canvas;
pub mod catalog;
pub mod channel;
pub mod checkout;
mod command;
pub mod dispatch;
pub mod events;
pub mod factory;
pub mod factory_relay;
pub mod factory_sdk;
pub mod floor;
pub mod forge;
pub mod grok;
pub mod images;
#[cfg(unix)]
pub mod ingress;
pub mod label_runner;
pub mod labels;
pub mod launch;
pub mod links;
pub mod mcp;
pub mod mission;
pub mod owner;
pub mod provider;
#[cfg(unix)]
pub mod pty_client;
pub mod receipt;
pub mod recovery;
pub mod remote;
pub mod renderer;
pub mod runtime;
pub mod screen;
pub mod setup;
pub mod store;
pub mod telemetry;
pub mod terminal;
pub mod thread;
pub mod tools;
pub mod usage;
pub mod voice;
pub mod watch;
pub mod whiteboard;
pub mod workers;
pub enum Engine {
    Grok,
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
    Renderer(Box<renderer::Renderer>),
    Usage(Box<usage::Usage>),
    Terminal(Box<terminal::Terminal>),
    Factory(Box<factory::Factory>),
    Store(Box<store::Store>),
    Provider(Box<provider::Provider>),
    Receipt(Box<receipt::Receipt>),
    Setup(Box<setup::Setup>),
    Checkout(Box<checkout::Checkout>),
    Tools(tools::Tools),
    Forge(Box<forge::Forge>),
    Events(Box<events::Events>),
    Watch(Box<watch::Watch>),
    Launch(Box<launch::Launch>),
    Links(Box<links::Links>),
    Recovery(Box<recovery::Recovery>),
    Remote(Box<remote::Remote>),
    Owner(Box<owner::Owner>),
    Canvas(Box<canvas::Canvas>),
    Runtime(Box<runtime::Runtime>),
    Calls(Box<calls::Calls>),
    Api(Box<api::Api>),
    Dispatch(Box<dispatch::Dispatch>),
}

impl Engine {
    pub fn new(service: &str, init: Value) -> Result<Self, String> {
        match service {
            "grok" => Ok(Self::Grok),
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
            "renderer" => renderer::Renderer::new(init)
                .map(Box::new)
                .map(Self::Renderer),
            "usage" => usage::Usage::new(init).map(Box::new).map(Self::Usage),
            "terminal" => terminal::Terminal::new(init)
                .map(Box::new)
                .map(Self::Terminal),
            "factory" => factory::Factory::new(init).map(Box::new).map(Self::Factory),
            "store" => store::Store::new(init).map(Box::new).map(Self::Store),
            "provider" => provider::Provider::new(init)
                .map(Box::new)
                .map(Self::Provider),
            "receipt" => receipt::Receipt::new(init).map(Box::new).map(Self::Receipt),
            "setup" => setup::Setup::new(init).map(Box::new).map(Self::Setup),
            "checkout" => checkout::Checkout::new(init)
                .map(Box::new)
                .map(Self::Checkout),
            "tools" => tools::Tools::new(init).map(Self::Tools),
            "forge" => forge::Forge::new(init).map(Box::new).map(Self::Forge),
            "events" => events::Events::new(init).map(Box::new).map(Self::Events),
            "watch" => watch::Watch::new(init).map(Box::new).map(Self::Watch),
            "launch" => launch::Launch::new(init).map(Box::new).map(Self::Launch),
            "links" => links::Links::new(init).map(Box::new).map(Self::Links),
            "recovery" => recovery::Recovery::new(init)
                .map(Box::new)
                .map(Self::Recovery),
            "remote" => remote::Remote::new(init).map(Box::new).map(Self::Remote),
            "owner" => owner::Owner::new(init).map(Box::new).map(Self::Owner),
            "canvas" => canvas::Canvas::new(init).map(Box::new).map(Self::Canvas),
            "runtime" => runtime::Runtime::new(init).map(Box::new).map(Self::Runtime),
            "calls" => calls::Calls::new(init).map(Box::new).map(Self::Calls),
            "api" => api::Api::new(init).map(Box::new).map(Self::Api),
            "dispatch" => dispatch::Dispatch::new(init)
                .map(Box::new)
                .map(Self::Dispatch),
            _ => Err(format!("Unknown office service {service}")),
        }
    }
    pub fn call(&mut self, action: &str, payload: Value) -> Result<Value, String> {
        match self {
            Self::Grok => grok::call(action, payload),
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
            Self::Renderer(service) => service.call(action, payload),
            Self::Usage(service) => service.call(action, payload),
            Self::Terminal(service) => service.call(action, payload),
            Self::Factory(service) => service.call(action, payload),
            Self::Store(service) => service.call(action, payload),
            Self::Provider(service) => service.call(action, payload),
            Self::Receipt(service) => service.call(action, payload),
            Self::Setup(service) => service.call(action, payload),
            Self::Checkout(service) => service.call(action, payload),
            Self::Tools(service) => service.call(action, payload),
            Self::Forge(service) => service.call(action, payload),
            Self::Events(service) => service.call(action, payload),
            Self::Watch(service) => service.call(action, payload),
            Self::Launch(service) => service.call(action, payload),
            Self::Links(service) => service.call(action, payload),
            Self::Recovery(service) => service.call(action, payload),
            Self::Remote(service) => service.call(action, payload),
            Self::Owner(service) => service.call(action, payload),
            Self::Canvas(service) => service.call(action, payload),
            Self::Runtime(service) => service.call(action, payload),
            Self::Calls(service) => service.call(action, payload),
            Self::Api(service) => service.call(action, payload),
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
            Self::Whiteboard(service) => service.call_bytes(action, payload, data),
            Self::Store(service) => service.call_bytes(action, payload, data),
            Self::Images(service) => service.call_bytes(action, payload, data),
            Self::Thread(service) => service.call_bytes(action, payload, data),
            Self::Renderer(service) => service.call_bytes(action, payload, data),
            _ => Err(format!("Unsupported binary operation {action}")),
        }
    }
}
