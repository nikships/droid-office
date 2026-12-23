//! The JavaScript event loop owns the lifetime of a service, while its state
//! and decisions live in office-engine. No native handles cross the wire.
pub mod channel;
#[cfg(unix)]
pub mod ingress;
pub mod label;
pub mod local;
#[cfg(unix)]
pub mod pty_client;
pub mod relay;
pub mod setup;
pub mod thread;
pub mod voice;
pub mod whiteboard;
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

// Keep large binary bodies out of the JSON bridge. The input is borrowed only
// during this synchronous call. Node takes ownership of the returned vector.
use napi::bindgen_prelude::{Buffer, BufferSlice};
#[napi(object)]
pub struct ByteReply {
    pub meta: String,
    pub bytes: Buffer,
}

#[napi]
impl Service {
    #[napi]
    pub fn call_bytes(
        &mut self,
        action: String,
        payload: String,
        bytes: Option<BufferSlice<'_>>,
    ) -> Result<ByteReply> {
        let (meta, body) = self
            .0
            .call_bytes(
                &action,
                decode(&payload)?,
                bytes.as_deref().unwrap_or_default(),
            )
            .map_err(Error::from_reason)?;
        Ok(ByteReply {
            meta: meta.to_string(),
            bytes: body.into(),
        })
    }
}

// Per-office history can be large. Retain the projection cache between
// queries, but never hold a borrow of the JS object across a worker callback.
use office_engine::thread::history::History;
use std::sync::{Arc, Mutex};
#[napi]
pub struct SessionIndex(Arc<Mutex<History>>);
pub struct Search {
    index: Arc<Mutex<History>>,
    action: String,
    payload: String,
}
#[napi]
impl SessionIndex {
    #[napi(constructor)]
    pub fn new(init: String) -> Result<Self> {
        Ok(Self(Arc::new(Mutex::new(
            History::new(decode(&init)?).map_err(Error::from_reason)?,
        ))))
    }
    #[napi]
    pub fn query(&self, action: String, payload: String) -> AsyncTask<Search> {
        AsyncTask::new(Search {
            index: self.0.clone(),
            action,
            payload,
        })
    }
}
impl Task for Search {
    type Output = String;
    type JsValue = String;
    fn compute(&mut self) -> Result<String> {
        let payload = decode(&self.payload)?;
        let mut history = self
            .index
            .lock()
            .map_err(|_| Error::from_reason("Session index unavailable"))?;
        history
            .call(&self.action, payload)
            .map(|v| v.to_string())
            .map_err(Error::from_reason)
    }
    fn resolve(&mut self, _: Env, result: String) -> Result<String> {
        Ok(result)
    }
}

// A range read owns only its requested span. Execute the seek and read on the
// worker pool, then transfer the resulting Vec directly to the JS buffer.
pub struct ByteOperation {
    name: String,
    action: String,
    payload: String,
}
impl Task for ByteOperation {
    type Output = (Value, Vec<u8>);
    type JsValue = ByteReply;
    fn compute(&mut self) -> Result<Self::Output> {
        Engine::new(&self.name, Value::Null)
            .map_err(Error::from_reason)?
            .call_bytes(&self.action, decode(&self.payload)?, &[])
            .map_err(Error::from_reason)
    }
    fn resolve(&mut self, _: Env, (meta, body): Self::Output) -> Result<ByteReply> {
        Ok(ByteReply {
            meta: meta.to_string(),
            bytes: body.into(),
        })
    }
}
#[napi]
pub fn execute_bytes(name: String, action: String, payload: String) -> AsyncTask<ByteOperation> {
    AsyncTask::new(ByteOperation {
        name,
        action,
        payload,
    })
}
