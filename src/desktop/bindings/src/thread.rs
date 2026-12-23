//! The file cache outlives each asynchronous read, never the owning session.
use napi::{Env, Error, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use office_engine::thread::reader::Reader;
use std::sync::{Arc, Mutex};
#[napi]
pub struct ThreadReader(Arc<Mutex<Reader>>);
pub struct Read {
    reader: Arc<Mutex<Reader>>,
    action: String,
    payload: String,
}
impl Task for Read {
    type Output = String;
    type JsValue = String;
    fn compute(&mut self) -> Result<String> {
        let p = super::decode(&self.payload)?;
        let mut reader = self
            .reader
            .lock()
            .map_err(|_| Error::from_reason("Conversation unavailable"))?;
        reader
            .call(&self.action, p)
            .map(|v| v.to_string())
            .map_err(Error::from_reason)
    }
    fn resolve(&mut self, _: Env, result: String) -> Result<String> {
        Ok(result)
    }
}
#[napi]
impl ThreadReader {
    #[napi(constructor)]
    pub fn new(init: String) -> Result<Self> {
        let reader = Reader::new(super::decode(&init)?).map_err(Error::from_reason)?;
        Ok(Self(Arc::new(Mutex::new(reader))))
    }
    #[napi]
    pub fn read(&self, action: String, payload: String) -> AsyncTask<Read> {
        AsyncTask::new(Read {
            reader: self.0.clone(),
            action,
            payload,
        })
    }
}
