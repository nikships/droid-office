//! A bounded callback queue keeps slow JavaScript consumers from retaining
//! arbitrary amounts of PTY output. The reader thread applies backpressure.
use napi::{
    Error, Result, Status,
    threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode},
};
use napi_derive::napi;
use office_engine::pty_client::{Config, Link};

#[napi]
pub struct TerminalLink(Link);

#[napi]
impl TerminalLink {
    #[napi(constructor)]
    pub fn new(
        config: String,
        callback: ThreadsafeFunction<String, (), String, Status, false, false, 32>,
    ) -> Result<Self> {
        let config: Config = serde_json::from_str(&config)
            .map_err(|_| Error::from_reason("Invalid terminal options"))?;
        Link::start(config, move |event| {
            callback.call(event, ThreadsafeFunctionCallMode::Blocking) == Status::Ok
        })
        .map(Self)
        .map_err(|e| Error::from_reason(e.to_string()))
    }

    #[napi]
    pub fn send(&mut self, message: String) -> Result<()> {
        self.0
            .send(message)
            .map_err(|e| Error::from_reason(e.to_string()))
    }
    #[napi]
    pub fn close(&mut self, stop: bool) {
        self.0.close(stop);
    }
}
#[napi]
pub fn terminal_socket(data_dir: String, tmp_dir: String) -> String {
    office_engine::pty_client::socket_path(data_dir.as_ref(), tmp_dir.as_ref())
        .to_string_lossy()
        .to_string()
}
