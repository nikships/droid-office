//! Office MCP domain decisions. The adapter validates schemas, supplies a
//! fresh snapshot for each call and executes the returned effect once.
use serde_json::{Value, json};
mod board;
mod format;
mod owner;
mod roster;
pub struct Tools {
    orchestrator: String,
}
type ResultValue = Result<Value, String>;
fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn num(v: &Value, k: &str) -> u64 {
    v[k].as_u64().unwrap_or_default()
}
fn yes(v: &Value, k: &str) -> bool {
    v[k] == true
}
fn has(v: &Value, k: &str) -> bool {
    v.get(k).is_some()
}
fn words(v: &Value, sep: &str) -> String {
    list(v)
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(sep)
}
fn copy(out: &mut Value, v: &Value, fields: &[&str]) {
    for &field in fields {
        if let Some(value) = v.get(field) {
            out[field] = value.clone()
        }
    }
}
fn printable(text: &str) -> String {
    text.chars()
        .filter(|&c| c == '\t' || c == '\n' || !c.is_control())
        .collect()
}
fn units(text: &str) -> usize {
    text.encode_utf16().count()
}
fn first(text: &str, count: usize) -> String {
    String::from_utf16_lossy(&text.encode_utf16().take(count).collect::<Vec<_>>())
}
fn suffix(text: &str, count: usize) -> String {
    let len = units(text);
    String::from_utf16_lossy(
        &text
            .encode_utf16()
            .skip(len.saturating_sub(count))
            .collect::<Vec<_>>(),
    )
}
fn explain(text: String, data: Value) -> Value {
    json!({"text":text,"data":data})
}
impl Tools {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            orchestrator: s(&init, "orchestrator").into(),
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> ResultValue {
        let result = match action.split_once('.') {
            Some(("owner", op)) => owner::call(op, &p, &self.orchestrator),
            Some(("roster", op)) => roster::call(op, &p, &self.orchestrator),
            Some(("board", op)) => board::call(op, &p, &self.orchestrator),
            Some(("format", "read")) => Ok(json!(format::read(&p))),
            Some(("format", "printable")) => Ok(json!(printable(p.as_str().unwrap_or_default()))),
            _ => return Err("Unknown tool operation".into()),
        };
        // A domain refusal is a normal SDK tool result, not a transport error.
        Ok(result.unwrap_or_else(Value::String))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn invoke(action: &str, payload: Value) -> Value {
        Tools::new(json!({"orchestrator":"lead"}))
            .unwrap()
            .call(action, payload)
            .unwrap()
    }
    #[test]
    fn owner_targets_preserve_scope_and_identifier_precedence() {
        let floors = json!([{"id":"app","name":"1","workers":[{"id":"ann","name":"Bob"}]},{"id":"lib","name":"1","workers":[{"id":"bob","name":"Ann 🐚"}]}]);
        assert!(
            invoke("owner.floor", json!({"floors":floors,"ref":"1"}))
                .as_str()
                .unwrap()
                .contains("both a floor number")
        );
        assert_eq!(
            invoke("owner.worker", json!({"floors":floors,"ref":"ann"})),
            json!({"floor":0,"worker":0})
        );
        assert_eq!(
            invoke(
                "owner.worker",
                json!({"floors":floors,"ref":"ANN","floor":"lib"})
            ),
            json!({"floor":1,"worker":0})
        );
    }
    #[test]
    fn mission_agent_is_not_a_floor_worker() {
        let mut p = json!({"scope":"worker","action":"worker.kill","mission":true,"worker":{"id":"lead"},"input":{"name":"lead","floor":"f"}});
        assert!(invoke("owner.plan", p.clone()).is_string());
        p["action"] = json!("thread.read");
        p["request"] = json!("r");
        assert_eq!(
            invoke("owner.plan", p.clone()),
            json!({"t":"thread.read","request":"r","workerId":"lead"})
        );
        p["worker"]["id"] = json!("bot");
        assert!(invoke("owner.plan", p).is_string());
    }
    #[test]
    fn urgent_cloud_prompt_is_rejected_and_aliases_are_removed() {
        let mut p = json!({"scope":"worker","action":"worker.prompt","worker":{"id":"x","cloud":true},"input":{"name":"X","text":"build","urgent":true,"floor":"test"}});
        assert!(invoke("owner.plan", p.clone()).is_string());
        p["input"]["urgent"] = json!(false);
        assert_eq!(
            invoke("owner.plan", p),
            json!({"t":"worker.prompt","workerId":"x","prompt":"build","urgent":false})
        );
    }
    #[test]
    fn display_limits_count_utf16_without_touching_the_original_reply() {
        let reply = invoke(
            "owner.result",
            json!({"name":"office_worker_thread","result":{"notes":[],"pending":true},"replyType":"thread.snapshot","replyJson":"🦀".repeat(30_001)}),
        );
        assert_eq!(reply["data"]["replyTruncated"], true);
        assert_eq!(reply["data"]["status"], "pending");
        assert!(s(&reply, "text").contains("2 more characters"));
        let look = invoke(
            "owner.look",
            json!({"lines":2,"terminal":"a🦀".repeat(20_000),"state":"current"}),
        );
        assert_eq!(units(s(&look, "text")), 48_000);
        assert_eq!(look["data"]["terminalBytes"], 80_000);
    }
    #[test]
    fn remote_disk_effects_never_pass_a_mixed_batch() {
        for op in [
            json!({"op":"card.linkTo","path":"/tmp/index"}),
            json!({"op":"card.create","content":{"load":{"path":"secret","html":"ignored"}}}),
            json!({"op":"picture.add","file":{"load":"secret"}}),
        ] {
            assert!(
                invoke(
                    "board.validate",
                    json!({"ssh":true,"ops":[{"op":"card.title"},op]})
                )
                .is_string()
            );
        }
        assert_eq!(
            invoke(
                "board.validate",
                json!({"ssh":true,"ops":[{"op":"card.create","content":{"load":{"markdown":"# Hi"}}}]})
            ),
            json!([])
        );
    }
    #[test]
    fn mark_and_state_effects_preserve_null_and_message_identity() {
        let comment = invoke(
            "board.mark",
            json!({"kind":"comment","op":"add","card":"c","text":"ok","anchor":{"on":"first"}}),
        );
        assert_eq!(comment["ops"][0]["anchor"]["wbId"], "first");
        assert_eq!(comment["ops"][0]["thread"], comment["extra"]["id"]);
        assert!(s(&comment["extra"], "message").starts_with("m-"));
        assert!(invoke("board.state", json!({"card":"c","op":"merge"})).is_string());
        assert_eq!(
            invoke(
                "board.state",
                json!({"card":"c","op":"set","path":".","value":null})
            )["ops"][0],
            json!({"card":"c","op":"state.set","path":[],"value":null})
        );
    }
    #[test]
    fn private_previews_and_template_initialization_have_separate_gates() {
        assert!(
            invoke(
                "board.request",
                json!({"args":{"action":"preview","card":"c"},"local":false})
            )
            .is_string()
        );
        assert!(
            invoke(
                "board.init",
                json!({"building":true,"worker":"bot","args":{"title":"demo"}})
            )
            .is_string()
        );
        let plan = invoke(
            "board.init",
            json!({"worker":"lead","building":true,"canQueue":true,"args":{"title":" demo ","present":true,"card":"c","show":true}}),
        );
        assert_eq!(plan["queue"], true);
        assert_eq!(plan["show"][0]["selection"]["id"], "c");
    }
    #[test]
    fn read_points_skip_failed_tiles_and_keep_request_order() {
        assert_eq!(
            invoke(
                "board.read",
                json!({"returned":["z","a","j"],"png":true,"failed":["a"]})
            ),
            json!(["z", "j"])
        );
        assert_eq!(
            invoke("format.printable", json!("Title\u{9b}\u{0007}\n\ttext")),
            "Title\n\ttext"
        );
    }
}
