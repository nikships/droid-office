use napi::bindgen_prelude::{Buffer, BufferSlice};
use napi_derive::napi;
use office_engine::channel::{Channel, SWITCH};

#[napi]
pub struct EventChannel(Channel);
#[napi]
impl EventChannel {
    #[napi(constructor)]
    pub fn new(limit: u32) -> Self {
        Self(Channel::new(limit as usize))
    }
    #[napi]
    pub fn handshake(&self) -> Buffer {
        SWITCH.to_vec().into()
    }
    #[napi]
    pub fn receive(&mut self, data: BufferSlice<'_>) -> Vec<Buffer> {
        self.0
            .receive(&data)
            .into_iter()
            .map(Buffer::from)
            .collect()
    }
    #[napi]
    pub fn send(&mut self, text: String) -> Option<Buffer> {
        self.0.text(&text).map(Buffer::from)
    }
    #[napi]
    pub fn ping(&self) -> Buffer {
        self.0.ping().into()
    }
    #[napi]
    pub fn close(&mut self, code: Option<u32>, reason: String) -> Option<Buffer> {
        let code = code.map(u16::try_from).transpose().ok()?;
        self.0.close(code, &reason).map(Buffer::from)
    }
    #[napi(getter)]
    pub fn closing(&self) -> bool {
        self.0.closing
    }
    #[napi(getter)]
    pub fn code(&self) -> u32 {
        self.0.code.into()
    }
    #[napi(getter)]
    pub fn reason(&self) -> Buffer {
        self.0.reason.clone().into()
    }
}
