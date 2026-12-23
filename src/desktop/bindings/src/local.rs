//! Request callbacks pin the event loop only while work is outstanding.
//! The reusable sidecar and its pipes never occupy the libuv thread pool.
use napi::{
    Error, Result,
    threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode},
};
use napi_derive::napi;
use office_engine::factory_sdk::local::{Callback, LocalSessions};

fn reply(done: ThreadsafeFunction<String>) -> Callback {
    Box::new(move |value| {
        done.call(
            value.map(|v| v.to_string()).map_err(Error::from_reason),
            ThreadsafeFunctionCallMode::NonBlocking,
        );
    })
}

#[napi]
pub struct LocalSdk(LocalSessions);
#[napi]
impl LocalSdk {
    #[napi(constructor)]
    pub fn new(node: String, entry: String, home: String, data_dir: String) -> Result<Self> {
        LocalSessions::new(node.into(), entry.into(), home.into(), data_dir.into())
            .map(Self)
            .map_err(Error::from_reason)
    }
    #[napi]
    pub fn submit(
        &self,
        droid: String,
        key: Option<String>,
        prewarm: bool,
        params: String,
        done: ThreadsafeFunction<String>,
    ) -> Result<()> {
        self.0
            .submit(droid.into(), key, prewarm, &params, reply(done))
            .map_err(Error::from_reason)
    }
    #[napi]
    pub fn close(&mut self, stop: bool, done: ThreadsafeFunction<String>) {
        self.0.close(stop, reply(done))
    }
}
