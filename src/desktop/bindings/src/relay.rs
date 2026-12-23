//! Deliver ordered relay frames from a dedicated reader, without occupying
//! a Node worker-pool slot. Only that reader may block on the JS queue.
use napi::{
    Error, Result, Status, bindgen_prelude::Function,
    threadsafe_function::ThreadsafeFunctionCallMode,
};
use napi_derive::napi;
use office_engine::factory_relay::Relay;
use std::path::Path;

#[napi]
pub struct FactoryRelay(Relay);

#[napi]
impl FactoryRelay {
    #[napi(constructor)]
    pub fn new(node: String, entry: String, receive: Function<'_, String, ()>) -> Result<Self> {
        let callback = receive
            .build_threadsafe_function::<String>()
            .max_queue_size::<8>()
            .build()?;
        Relay::start(Path::new(&node), Path::new(&entry), move |line| {
            callback.call(line, ThreadsafeFunctionCallMode::Blocking) == Status::Ok
        })
        .map(Self)
        .map_err(Error::from_reason)
    }
    #[napi]
    pub fn send(&self, id: u32, method: String, params: String) -> Result<()> {
        self.0
            .send(id, &method, &params)
            .map_err(Error::from_reason)
    }
    #[napi]
    pub fn close(&mut self) {
        self.0.close();
    }
}
