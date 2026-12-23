use napi::{
    Error, Result, bindgen_prelude::Function, threadsafe_function::ThreadsafeFunctionCallMode,
};
use napi_derive::napi;
use office_engine::setup::Download;
use serde_json::json;
use std::sync::Arc;

#[napi]
pub struct SetupDownload(Arc<Download>);
#[napi]
impl SetupDownload {
    #[napi(constructor)]
    pub fn new(payload: String, done: Function<'_, String, ()>) -> Result<Self> {
        let p = super::decode(&payload)?;
        let job = Arc::new(Download::default());
        let worker = job.clone();
        let cb = done
            .build_threadsafe_function::<String>()
            .max_queue_size::<64>()
            .build()?;
        std::thread::Builder::new()
            .name("setup-download".into())
            .spawn(move || {
                let result = match worker.run(&p, |fraction| {
                    cb.call(
                        json!({"progress":fraction}).to_string(),
                        ThreadsafeFunctionCallMode::NonBlocking,
                    );
                }) {
                    Ok(data) => json!({"result":data}),
                    Err(error) => json!({"error":error}),
                };
                cb.call(result.to_string(), ThreadsafeFunctionCallMode::NonBlocking);
            })
            .map_err(|_| Error::from_reason("Setup download unavailable."))?;
        Ok(Self(job))
    }
    #[napi]
    pub fn cancel(&self) {
        self.0.cancel();
    }
}
impl Drop for SetupDownload {
    fn drop(&mut self) {
        self.cancel()
    }
}
