//! Request and response policy for the desktop transports. Credentials stay
//! in the existing stores. No body reads, live lookups or mutations happen
//! until their individual admission checks succeed.
use crate::{access::Access, building::Building, dispatch::Dispatch};
use serde_json::{Value, json};
mod floor;
mod guest;
mod owner;
pub struct Api {
    dispatch: Dispatch,
    building: Building,
}
type Reply = Result<Value, String>;
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn error(status: u16, message: &str) -> Value {
    json!({"status":status,"body":{"error":message}})
}
fn ok(body: Value) -> Value {
    json!({"status":200,"body":body})
}
impl Api {
    pub fn new(_: Value) -> Result<Self, String> {
        Ok(Self {
            dispatch: Dispatch::new(Value::Null)?,
            building: Building::new(Value::Null)?,
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        match action {
            "http" => {
                let mut plan = self.dispatch.call("http", p.clone())?;
                if plan["kind"] == "gate" {
                    match s(&p["path"]) {
                        "/api/remote-mcp" => plan["lookup"] = json!("remote"),
                        "/api/hire/sessions" => plan["lookup"] = json!("sessions"),
                        "/api/agents/droid/commands" => plan["lookup"] = json!("commands"),
                        _ => {}
                    }
                }
                Ok(plan)
            }
            "body" | "floorPath" => self.dispatch.call(action, p),
            "http.terminal" | "http.batch" | "http.gate" => self.building.call(action, p),
            "guest.route" | "guest.card" | "guest.authorize" | "guest.owner" => {
                guest::policy(action, p)
            }
            "floor.route" => floor::route(&mut self.dispatch, &p),
            "missing" => Ok(error(404, "Not found")),
            "bad" => Ok(error(400, "Bad request")),
            "modelsUnavailable" => Ok(error(502, "Could not load Droid models")),
            "workerMissing" => Ok(error(404, "No such worker")),
            "floorMissing" => Ok(error(404, "No such floor")),
            "floorClosed" => Ok(error(404, "The floor closed")),
            _ if action.starts_with("guest.") => guest::call(&action[6..], &p),
            _ if action.starts_with("floor.") => floor::call(&action[6..], &p),
            _ => owner::call(action, p),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pair_gate_and_bounded_body_precede_issuance() {
        let mut api = Api::new(Value::Null).unwrap();
        let mut request = json!({"path":"/api/mobile/pair","method":"POST","origin":true});
        assert_eq!(
            api.call("http", request.clone()).unwrap()["kind"],
            "pairGate"
        );
        request["gate"] = json!({"ok":false});
        assert_eq!(api.call("http", request.clone()).unwrap()["kind"], "refuse");
        request["allowed"] = json!(true);
        assert_eq!(api.call("http", request.clone()).unwrap()["status"], 403);
        request["sameOrigin"] = json!(true);
        assert_eq!(
            api.call("http", request).unwrap(),
            json!({"kind":"read","route":"pair","limit":4096})
        );
        let mut body =
            json!({"route":"pair","raw":r#"{"kind":"browser","device":"A"}"#,"sameOrigin":true});
        assert_eq!(
            api.call("body", body.clone()).unwrap()["body"]["companionOff"],
            true
        );
        body["companion"] = json!(true);
        assert_eq!(
            api.call("body", body).unwrap(),
            json!({"kind":"pair","device":"A","browser":true})
        );
        let hello = api
            .call(
                "hello",
                json!({"office":{"name":"X"},"deviceId":"a","token":"private"}),
            )
            .unwrap();
        assert_eq!(
            hello["body"],
            json!({"ok":true,"office":{"name":"X"},"deviceId":"a"})
        );
        assert_eq!(api.call("forgot", json!(false)).unwrap()["status"], 404);
    }
    #[test]
    fn guest_management_and_projection_are_allowlisted() {
        let mut api = Api::new(Value::Null).unwrap();
        let mut request = json!({"path":"/api/guest-links","method":"POST","manage":"limited","enabled":true,"origin":"https://example.test","body":{"label":"invite","token":"private"}});
        assert_eq!(
            api.call("guest.owner", request.clone()).unwrap()["status"],
            403
        );
        request["manage"] = json!("full");
        assert_eq!(
            api.call("guest.owner", request).unwrap()["input"],
            json!({"label":"invite","expiry":"never"})
        );
        let blocked = api
            .call(
                "guest.refuse",
                json!({"reason":"expired","message":"gone","retryAfterMs":1001}),
            )
            .unwrap();
        assert_eq!(
            blocked,
            json!({"status":429,"headers":{"retry-after":"2"},"body":{"ok":false,"reason":"expired","error":"gone"}})
        );
        let state=api.call("guest.state",json!({"floors":[{"id":"a","name":"A","workers":[{"kind":"shell","id":"s"},{"kind":"agent","id":"w","name":"W","cwd":"private"}]}]})).unwrap();
        assert_eq!(
            state["targets"][0]["workers"],
            json!([{"id":"w","name":"W"}])
        );
    }
    #[test]
    fn validate_github_number_before_floor_and_keep_download_sandbox() {
        let mut api = Api::new(Value::Null).unwrap();
        let mut p = json!({"path":"/api/gh/issue","method":"GET","number":2.5});
        assert_eq!(
            api.call("floor.route", p.clone()).unwrap()["reply"]["status"],
            400
        );
        p["number"] = json!(42);
        assert_eq!(
            api.call("floor.route", p.clone()).unwrap()["reply"]["status"],
            404
        );
        p["floor"] = json!(true);
        assert_eq!(api.call("floor.route", p).unwrap()["command"], "issue");
        let h = api
            .call(
                "floor.attachment",
                json!({"name":"file","image":false,"type":"text/html","length":100}),
            )
            .unwrap();
        assert_eq!(h["content-security-policy"], "default-src 'none'; sandbox");
        assert_eq!(h["content-disposition"], "attachment; filename=\"file\"");
        assert_eq!(h["cross-origin-resource-policy"], "same-origin");
    }
    #[test]
    fn aliases_and_provider_statuses() {
        let mut api = Api::new(Value::Null).unwrap();
        let p = json!({"library":true,"dir":"alias","paths":[["alias","real"],["other","other"]],"folders":["alias","other","real"],"sessions":["real","other","alias"]});
        assert_eq!(
            api.call("aliases", p).unwrap(),
            json!({"folders":[0,2],"sessions":[0],"aliases":{"real":"alias"}})
        );
        for (status, want) in [(400, 400), (403, 403), (404, 404), (401, 502), (500, 502)] {
            assert_eq!(
                api.call("floor.jira", json!({"status":status,"error":"x"}))
                    .unwrap()["status"],
                want
            );
        }
    }
}
