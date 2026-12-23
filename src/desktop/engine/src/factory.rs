//! Server-side Factory policy. The transport retains SDK handles and in-flight
//! promises. This service owns scheduling, account state and billing decisions.
mod cloud;
mod connection;
mod limits;
mod registry;
use serde_json::{Value, json};
fn text<'a>(p: &'a Value, key: &str) -> &'a str {
    p[key].as_str().unwrap_or_default()
}
fn list(p: &Value) -> &[Value] {
    p.as_array().map(Vec::as_slice).unwrap_or_default()
}
type Reply = Result<Value, String>;
pub struct Factory {
    registry: registry::Registry,
    cloud: cloud::Cloud,
    connection: connection::Connection,
}
impl Factory {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            registry: registry::Registry::default(),
            cloud: cloud::Cloud::new(&init),
            connection: connection::Connection::new(&init),
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        match action.split_once('.') {
            Some(("cloud", a)) => self.cloud.call(a, &p),
            Some(("limits", a)) => limits::call(a, &p),
            Some(("registry", a)) => self.registry.call(a, &p),
            Some(("connection", a)) => self.connection.call(a, &p),
            _ => Err("Unknown Factory operation".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn superseded_credentials_and_late_session_capabilities_are_ignored() -> Result<(), String> {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("factory.json");
        let mut f = Factory::new(json!({"file":file,"groups":["ci","sessions"]}))?;
        let old = "fk-old-fixture";
        let key = "fk-new-fixture";
        let first = f.call("connection.begin", json!({"key":old}))?;
        let current = f.call("connection.begin", json!({"key":key}))?;
        let caps = json!([{"group":"ci","status":"ok","httpStatus":200}]);
        let stale = f.call(
            "connection.connect",
            json!({"attempt":first["attempt"],"key":old,"capabilities":caps}),
        )?;
        assert!(stale["error"].is_string());
        assert!(!file.exists());
        let saved = f.call(
            "connection.connect",
            json!({"attempt":current["attempt"],"key":key,"by":"owner","at":1,"capabilities":caps}),
        )?;
        f.call(
            "connection.reject",
            json!({"reason":format!("Rejected {key}")}),
        )?;
        let state = f.call("connection.state", Value::Null)?;
        assert!(!state.to_string().contains(key));
        assert!(f.call("connection.key", Value::Null)?.is_null());
        f.call("connection.disconnect", Value::Null)?;
        let late = f.call(
            "connection.land",
            json!({"generation":saved["generation"],"cap":{"group":"sessions","status":"ok"}}),
        )?;
        assert_eq!(late, false);
        assert!(!file.exists());
        Ok(())
    }
    #[test]
    fn late_polls_never_apply_to_replacement_keys() -> Result<(), String> {
        let mut f = Factory::new(Value::Null)?;
        f.call(
            "registry.register",
            json!({"key":"limits","interval":60000,"fast":20000}),
        )?;
        let start = json!({"active":true,"connected":true,"now":100});
        f.call("registry.connect", start)?;
        f.call("registry.start", json!({"key":"limits"}))?;
        f.call(
            "registry.connect",
            json!({"active":true,"connected":true,"now":200,"replaced":true}),
        )?;
        let result = f.call(
            "registry.finish",
            json!({"key":"limits","connected":true,"now":300,"failed":true,"status":401}),
        )?;
        assert_eq!(result, "reset");
        assert_eq!(
            f.call("registry.due", json!({"key":"limits","now":300}))?,
            true
        );
        Ok(())
    }
}
