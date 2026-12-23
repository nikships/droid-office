use napi::{Error, Result, Status, threadsafe_function::ThreadsafeFunction};
use napi_derive::napi;
use office_engine::ingress::{AgentListener, Hook};
use std::sync::Arc;

#[napi]
pub struct WorkerIngress(AgentListener);

#[napi]
impl WorkerIngress {
    #[napi(constructor)]
    pub fn new(
        data: String,
        tools: String,
        callback: ThreadsafeFunction<String, Option<String>, String, Status, false, false, 128>,
    ) -> Result<Self> {
        let callback = Arc::new(callback);
        let hook: Hook = Arc::new(move |message| {
            let callback = callback.clone();
            Box::pin(async move { callback.call_async_catch(message).await.map_err(|_| ()) })
        });
        AgentListener::bind(data.as_ref(), tools.into(), hook)
            .map(Self)
            .map_err(|e| Error::from_reason(e.to_string()))
    }
    #[napi(getter)]
    pub fn port(&self) -> u32 {
        self.0.port() as u32
    }
    #[napi]
    pub fn close(&mut self) {
        self.0.close();
    }
}

#[napi]
pub struct GatewayIngress(AgentListener);

#[napi]
impl GatewayIngress {
    #[napi(constructor)]
    pub fn new(path: String, service: String, ports: Vec<u32>) -> Result<Self> {
        let ports = ports
            .into_iter()
            .map(|n| u16::try_from(n).map_err(|_| Error::from_reason("Invalid backend port")))
            .collect::<Result<Vec<_>>>()?;
        AgentListener::gateway(path.into(), &service, &ports)
            .map(Self)
            .map_err(|e| Error::from_reason(e.to_string()))
    }
    #[napi(getter)]
    pub fn port(&self) -> u32 {
        self.0.port() as u32
    }
    #[napi]
    pub fn close(&mut self) {
        self.0.close();
    }
}
