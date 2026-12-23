//! The JavaScript event loop owns the lifetime of a service, while its state
//! and decisions live in office-engine. No native handles cross the wire.
use napi::{Env, Error, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use office_engine::Engine;
use serde_json::Value;

fn decode(text: &str) -> Result<Value> {
    serde_json::from_str(text)
        .map_err(|e| Error::from_reason(format!("Invalid office request: {e}")))
}

#[napi]
pub struct Service(Engine);

#[napi]
impl Service {
    #[napi(constructor)]
    pub fn new(name: String, init: String) -> Result<Self> {
        Engine::new(&name, decode(&init)?)
            .map(Self)
            .map_err(Error::from_reason)
    }

    #[napi]
    pub fn call(&mut self, action: String, payload: String) -> Result<String> {
        self.0
            .call(&action, decode(&payload)?)
            .map(|v| v.to_string())
            .map_err(Error::from_reason)
    }
}

// Long-running discovery and subprocess operations use independent services
// on the native worker pool. They cannot block or borrow the JS thread.
pub struct Operation {
    name: String,
    init: String,
    action: String,
    payload: String,
}

impl Task for Operation {
    type Output = String;
    type JsValue = String;
    fn compute(&mut self) -> Result<String> {
        let mut service =
            Engine::new(&self.name, decode(&self.init)?).map_err(Error::from_reason)?;
        service
            .call(&self.action, decode(&self.payload)?)
            .map(|v| v.to_string())
            .map_err(Error::from_reason)
    }
    fn resolve(&mut self, _: Env, result: String) -> Result<String> {
        Ok(result)
    }
}

#[napi]
pub fn execute(
    name: String,
    init: String,
    action: String,
    payload: String,
) -> AsyncTask<Operation> {
    AsyncTask::new(Operation {
        name,
        init,
        action,
        payload,
    })
}
