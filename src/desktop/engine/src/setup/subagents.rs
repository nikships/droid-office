use super::*;

fn settings(c: &Value, raw: &Value, base: &Value) -> Value {
    let mut next = json!({});
    for key in [
        "officeMcp",
        "on",
        "worktree",
        "wakeLead",
        "visits",
        "denyTask",
        "appCardBuilds",
        "presentCards",
    ] {
        next[key] = if raw[key].is_boolean() {
            &raw[key]
        } else {
            &base[key]
        }
        .clone();
    }
    next["memoryChecks"] = if matches!(text(&raw["memoryChecks"]), "off" | "messages" | "thoughts")
    {
        &raw["memoryChecks"]
    } else {
        &base["memoryChecks"]
    }
    .clone();
    next["maxPerLead"] = raw["maxPerLead"]
        .as_i64()
        .map(|n| json!(n.clamp(1, c["max"].as_i64().unwrap_or(1).max(1))))
        .unwrap_or_else(|| base["maxPerLead"].clone());
    if let Some(a) = raw.get("agent").filter(|a| a.is_object() || a.is_array()) {
        if !text(&a["model"]).is_empty() {
            next["agent"]["model"] = a["model"].clone()
        }
        if list(&c["efforts"]).contains(&a["effort"]) {
            next["agent"]["effort"] = a["effort"].clone()
        }
    } else if raw.get("agent") != Some(&Value::Null) && base["agent"].is_object() {
        next["agent"] = base["agent"].clone()
    }
    if let Some(models) = raw["models"].as_array() {
        let mut choices: Vec<Value> = vec![];
        for item in models {
            let id = if item.is_string() { item } else { &item["id"] };
            if !valid_model(id) || choices.iter().any(|e| e["id"] == *id) {
                continue;
            }
            let mut m = json!({"id":id});
            let note = SPACE.replace_all(text(&item["note"]), " ");
            let max = c["noteMax"].as_u64().unwrap_or_default() as usize;
            let mut len = 0;
            let note: String = note
                .trim()
                .chars()
                .take_while(|ch| {
                    len += ch.len_utf16();
                    len <= max
                })
                .collect();
            if !note.is_empty() {
                m["note"] = json!(note);
            }
            choices.push(m);
            if choices.len() >= c["modelsMax"].as_u64().unwrap_or_default() as usize {
                break;
            }
        }
        if !choices.is_empty() {
            next["models"] = json!(choices)
        }
    } else if raw.get("models") != Some(&Value::Null) && !list(&base["models"]).is_empty() {
        next["models"] = base["models"].clone()
    }
    next
}
fn invalid(state: &Value) -> bool {
    state["agent"].get("model").is_some_and(|m| !valid_model(m))
}
impl Setup {
    pub(super) fn restore_subagents(&mut self) {
        let raw = load(&self.data("subagents.json"));
        self.state = settings(&self.config, &raw, &self.config["defaults"]);
        if invalid(&self.state) {
            remove(&mut self.state, "agent")
        }
        metadata(&mut self.state, &raw);
    }
    pub(super) fn subagents(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match action {
            "subagents.clean" => Ok(settings(&self.config, &p["raw"], &p["base"])),
            "subagents.state" => Ok(self.state.clone()),
            "subagents.settings" | "subagents.set" if self.config["mode"] == "subagents" => {
                let mut base = self.state.clone();
                remove(&mut base, "by");
                remove(&mut base, "at");
                if action == "subagents.settings" {
                    return Ok(base);
                }
                let raw = &p["raw"];
                remove(&mut base, "agent");
                if raw["models"].is_null() || raw["models"].is_array() {
                    remove(&mut base, "models")
                }
                let mut next = settings(&self.config, raw, &base);
                if invalid(&next) {
                    return Ok(json!(
                        "Invalid Droid model (expected a model id without whitespace)"
                    ));
                }
                metadata(&mut next, &p);
                self.state = next;
                let _ = save(&self.data("subagents.json"), &self.state);
                Ok(Value::Null)
            }
            _ => Err("Unknown subagent action".into()),
        }
    }
}
