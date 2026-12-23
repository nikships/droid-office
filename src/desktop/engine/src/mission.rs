//! Coordination across floors. The caller owns live terminals, provider clients,
//! clocks and callbacks. This service returns decisions and validates completion
//! tickets after asynchronous work.
mod limits;
mod remote;
mod wake;
use serde_json::{Value, json};
pub enum Mission {
    Remote(remote::Remote),
    Wake(wake::Wake),
    Limits(limits::Limits),
    Preferences(limits::Preferences),
}
impl Mission {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(match text(&init["kind"]) {
            "remote" => Self::Remote(remote::Remote::default()),
            "wake" => Self::Wake(wake::Wake::new(init)),
            "limits" => Self::Limits(limits::Limits::default()),
            "preferences" => Self::Preferences(limits::Preferences::new(init)),
            _ => return Err("Unknown mission service".into()),
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match self {
            Self::Remote(state) => state.call(action, p),
            Self::Wake(state) => state.call(action, p),
            Self::Limits(state) => state.call(action, p),
            Self::Preferences(state) => state.call(action, p),
        }
    }
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn number(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn remove(v: &mut Value, key: &str) {
    if let Some(map) = v.as_object_mut() {
        map.remove(key);
    }
}
fn first<'a>(values: &[&'a Value]) -> &'a Value {
    values
        .iter()
        .copied()
        .find(|v| !v.is_null())
        .unwrap_or(&Value::Null)
}
