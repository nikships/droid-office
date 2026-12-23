use napi::{
    Error, Result, bindgen_prelude::Function, threadsafe_function::ThreadsafeFunctionCallMode,
};
use napi_derive::napi;
use office_engine::label_runner;
use serde_json::json;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

#[napi]
pub fn label(action: String, payload: String) -> Result<String> {
    label_runner::label(&action, super::decode(&payload)?)
        .map(|v| v.to_string())
        .map_err(Error::from_reason)
}

#[napi]
pub struct LabelJob(Arc<AtomicBool>);
#[napi]
impl LabelJob {
    #[napi(constructor)]
    pub fn new(payload: String, done: Function<'_, String, ()>) -> Result<Self> {
        let config = super::decode(&payload)?;
        let cancel = Arc::new(AtomicBool::new(false));
        let signal = cancel.clone();
        let callback = done
            .build_threadsafe_function::<String>()
            .max_queue_size::<1>()
            .build()?;
        std::thread::Builder::new()
            .name("label-runner".into())
            .spawn(move || {
                let out = match label_runner::run(config, &signal) {
                    Ok(task) => json!({"task":task}),
                    Err(error) => json!({"error":error}),
                };
                callback.call(out.to_string(), ThreadsafeFunctionCallMode::NonBlocking);
            })
            .map_err(|_| Error::from_reason("Cannot start worker label job."))?;
        Ok(Self(cancel))
    }
    #[napi]
    pub fn cancel(&self) {
        self.0.store(true, Ordering::Release);
    }
}
impl Drop for LabelJob {
    fn drop(&mut self) {
        self.cancel();
    }
}
