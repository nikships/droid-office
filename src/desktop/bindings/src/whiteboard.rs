//! Builds can outlive a short request. Run them off libuv's limited pool and
//! keep a cancellation handle on the event loop until the group is reaped.
use napi::{
    Error, Result,
    threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode},
};
use napi_derive::napi;
use office_engine::whiteboard::process::Cancellation;

#[napi]
pub struct WhiteboardProcess(Cancellation);

#[napi]
impl WhiteboardProcess {
    #[napi]
    pub fn cancel(&self) {
        self.0.cancel();
    }
}

#[napi]
pub fn run_whiteboard(
    payload: String,
    done: ThreadsafeFunction<String>,
) -> Result<WhiteboardProcess> {
    let request = super::decode(&payload)?;
    let token = Cancellation::default();
    let worker = token.clone();
    std::thread::Builder::new()
        .name("whiteboard-build".into())
        .spawn(move || {
            let result = worker.run(&request);
            done.call(
                Ok(result.to_string()),
                ThreadsafeFunctionCallMode::NonBlocking,
            );
        })
        .map_err(|e| Error::from_reason(e.to_string()))?;
    Ok(WhiteboardProcess(token))
}

#[napi]
pub fn install_chromium(
    payload: String,
    notify: ThreadsafeFunction<String>,
) -> Result<WhiteboardProcess> {
    let request = super::decode(&payload)?;
    let token = Cancellation::default();
    let worker = token.clone();
    std::thread::Builder::new()
        .name("whiteboard-install".into())
        .spawn(move || {
            let result = office_engine::whiteboard::install::run(&worker, &request, |event| {
                notify.call(
                    Ok(event.to_string()),
                    ThreadsafeFunctionCallMode::NonBlocking,
                );
            });
            notify.call(
                result
                    .map(|()| "null".to_string())
                    .map_err(Error::from_reason),
                ThreadsafeFunctionCallMode::NonBlocking,
            );
        })
        .map_err(|e| Error::from_reason(e.to_string()))?;
    Ok(WhiteboardProcess(token))
}
