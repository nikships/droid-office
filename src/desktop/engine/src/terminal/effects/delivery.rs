//! Apply completion effects to the latest pending-message snapshot. A queue
//! operation may yield while driving Droid, so never mutate by a stale index.
use super::{Reply, Value, json, number, rows, text};

fn delete(p: &Value) -> Value {
    let item = &p["item"];
    if let Some(index) = item["outboxIndex"].as_u64() {
        let out = rows(&p["outbox"]);
        let i = index as usize;
        let position = if out.get(i) == Some(&item["text"]) {
            Some(i)
        } else {
            out.iter().position(|s| s == &item["text"])
        };
        return json!({"action":"outbox","index":position});
    }
    if let Some(index) = item["inFlightIndex"].as_u64() {
        return json!({"action":"flight","index":index});
    }
    if item["droidIndex"].is_number() && p["attached"] == true {
        return json!({"action":"drive","index":item["droidIndex"],"group":if item["delivery"]=="after_turn"{"queued"}else{"steering"}});
    }
    json!({"action":"discard"})
}
fn edit(p: Value) -> Reply {
    let mut queued = number(&p["queued"]);
    let mut seq = number(&p["seq"]);
    let mut sent = rows(&p["sent"]).to_vec();
    let item = &p["item"];
    let id = &item["sentId"];
    let mut effects = json!({});
    match text(&p["op"]) {
        "cancel" | "submit" => {
            let n = number(&p["count"]);
            queued = queued.saturating_sub(n);
            if n > 0 {
                effects["keys"] = json!(if p["op"] == "cancel" { "\x15" } else { "\r" })
            }
        }
        "discard" | "notice" => {
            if item["delivery"] == "after_turn" {
                queued = queued.saturating_sub(1)
            }
            if id.is_number() {
                sent.retain(|s| s["id"] != *id);
                effects["clear"] = json!(
                    item["droidIndex"].is_null()
                        && sent.is_empty()
                        && p["droidTotal"] == 0
                        && p["attached"] == true
                )
            }
        }
        "promote" => {
            queued = queued.saturating_sub(1);
            if let Some(entry) = sent.iter_mut().find(|s| s["id"] == *id) {
                entry["group"] = json!("steering")
            }
        }
        "recover" => {
            let mut after = p["after"].clone();
            after["queued"] = json!(queued);
            after["sent"] = json!(id.is_number());
            after["preview"] = item["preview"].clone();
            let plan = super::call("recover", after)?;
            if plan["delivered"] == true {
                if plan["decrement"] == true {
                    queued = queued.saturating_sub(1)
                }
                sent.retain(|s| s["id"] != *id);
                effects["delivered"] = json!(true)
            } else if plan["refresh"] == true {
                if let Some(entry) = sent.iter_mut().find(|s| s["id"] == *id) {
                    if let Some(record) = entry.as_object_mut() {
                        record.remove("seen");
                    }
                    entry["at"] = p["now"].clone()
                }
            } else if plan["restore"] == true {
                seq += 1;
                sent.push(json!({"id":seq,"text":item["text"],"group":"queued","at":p["now"]}))
            }
        }
        "restore" | "take" => {
            let mut outbox = rows(&p["outbox"]).to_vec();
            let index = p["index"]
                .as_u64()
                .map(|v| v as usize)
                .unwrap_or(outbox.len())
                .min(outbox.len());
            if p["op"] == "take" {
                if index < outbox.len() {
                    outbox.remove(index);
                }
                effects["disarm"] = json!(outbox.is_empty())
            } else {
                let mut texts = rows(&p["texts"]).to_vec();
                if p["reverse"] == true {
                    texts.reverse()
                }
                outbox.splice(index..index, texts);
            }
            effects["outbox"] = Value::Array(outbox)
        }
        "clear" => {
            sent.clear();
            queued = 0
        }
        _ => return Err("Unknown queue edit".into()),
    }
    effects["queued"] = json!(queued);
    effects["sentQueue"] = Value::Array(sent);
    effects["sentQueueSeq"] = json!(seq);
    Ok(effects)
}
pub(super) fn call(action: &str, p: Value) -> Reply {
    let name = text(&p["name"]);
    Ok(match action {
        "edit" => return edit(p),
        "delete" => delete(&p),
        "clear" => {
            let len = number(&p["count"]);
            let index = &p["index"];
            if index.is_null() {
                json!({"all":true})
            } else if len == 0 {
                json!({"error":format!("{name} has no queued messages to clear")})
            } else if let Some(i) = index.as_u64()
                && i <= len
                && i > 0
            {
                json!({"index":i-1})
            } else {
                json!({"error":format!("No queued message #{index} on {name} (queue has {len})")})
            }
        }
        "compose" | "hold" => {
            let body = text(&p["text"]).replace("\r\n", "\n").replace('\r', "\n");
            if action == "hold" && p["attached"] != true {
                json!({"error":"Worker is not running"})
            } else if action == "hold" && body.trim().is_empty() {
                json!({"error":"Empty prompt"})
            } else {
                json!({"text":body.trim()})
            }
        }
        _ => return Err("Unknown queue operation".into()),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recovery_is_id_based_and_never_replays_an_already_sent_prompt() {
        let p = json!({"op":"recover","queued":0,"sent":[{"id":2},{"id":3}],"item":{"sentId":3},"after":{"before":1,"present":true,"more":0}});
        let result = edit(p).unwrap();
        assert_eq!(result["delivered"], true);
        assert_eq!(result["sentQueue"], json!([{"id":2}]));
        assert_eq!(result["queued"], 0)
    }
    #[test]
    fn rollback_uses_original_order_and_ignores_changed_index() {
        let p = json!({"op":"restore","texts":["B","A"],"reverse":true,"outbox":["C"]});
        assert_eq!(edit(p).unwrap()["outbox"], json!(["C", "A", "B"]));
        let p = json!({"item":{"outboxIndex":0,"text":"B"},"outbox":["C","B"]});
        assert_eq!(delete(&p)["index"], 1);
    }
}
