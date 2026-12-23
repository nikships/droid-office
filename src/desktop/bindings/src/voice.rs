use napi::{
    Error, Result, bindgen_prelude::Function, threadsafe_function::ThreadsafeFunctionCallMode,
};
use napi_derive::napi;
use office_engine::voice::Job;
use serde_json::json;
use std::sync::Arc;

#[napi]
pub struct VoiceJob(Arc<Job>);
#[napi]
impl VoiceJob {
    #[napi(constructor)]
    pub fn new(action: String, payload: String, done: Function<'_, String, ()>) -> Result<Self> {
        let p = super::decode(&payload)?;
        let job = Arc::new(Job::default());
        let worker = job.clone();
        let cb = done
            .build_threadsafe_function::<String>()
            .max_queue_size::<1>()
            .build()?;
        std::thread::Builder::new()
            .name("voice-job".into())
            .spawn(move || {
                let result = match worker.run(&action, p) {
                    Ok(data) => json!({"result":data}),
                    Err(error) => json!({"error":error}),
                };
                cb.call(result.to_string(), ThreadsafeFunctionCallMode::NonBlocking);
            })
            .map_err(|_| Error::from_reason("Voice operation unavailable."))?;
        Ok(Self(job))
    }
    #[napi]
    pub fn cancel(&self) {
        self.0.cancel();
    }
}
impl Drop for VoiceJob {
    fn drop(&mut self) {
        self.cancel();
    }
}

use napi::{
    Env, Task,
    bindgen_prelude::{AsyncTask, Buffer},
};
use office_engine::voice::Media;
use serde_json::Value;
#[napi]
#[derive(Default)]
pub struct VoiceMedia(Media);
#[napi]
impl VoiceMedia {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self(Media::default())
    }
    #[napi]
    pub fn call(&self, action: String, payload: String) -> Result<String> {
        self.0
            .call(&action, super::decode(&payload)?)
            .map(|v| v.to_string())
            .map_err(Error::from_reason)
    }
    #[napi]
    pub fn frame(&self, payload: String, bytes: Option<Buffer>) -> Result<AsyncTask<AudioFrame>> {
        Ok(AsyncTask::new(AudioFrame {
            media: self.0.clone(),
            input: super::decode(&payload)?,
            bytes: bytes.map(|b| b.to_vec()),
        }))
    }
}
pub struct AudioFrame {
    media: Media,
    input: Value,
    bytes: Option<Vec<u8>>,
}
impl Task for AudioFrame {
    type Output = String;
    type JsValue = String;
    fn compute(&mut self) -> Result<String> {
        self.media
            .frame(&self.input, self.bytes.take())
            .map(|v| v.to_string())
            .map_err(Error::from_reason)
    }
    fn resolve(&mut self, _: Env, value: String) -> Result<String> {
        Ok(value)
    }
}
