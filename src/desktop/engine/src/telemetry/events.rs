//! Event classification, context propagation and shell-only input batching.
//! No fallback to raw input for an agent that has not started or disappeared.
use super::*;
pub(super) struct Burst {
    key: String,
    at: f64,
    shell: bool,
    input: Value,
}
pub(super) fn control(p: &Value, on: bool, locked: bool) -> Reply {
    let kind = text(p, "t");
    if kind == "telemetry.open" {
        return Ok(json!("open"));
    }
    if locked && (kind == "telemetry.set" || on) {
        return Err("DROID_OFFICE_TELEMETRY controls recording.".into());
    }
    if kind == "telemetry.delete" {
        return Ok(json!("delete"));
    }
    let requested = p["on"].as_bool().ok_or("Choose on or off.")?;
    Ok(json!(if requested == on {
        "noop"
    } else if requested {
        "on"
    } else {
        "off"
    }))
}
fn len(v: &Value) -> usize {
    v.as_str().unwrap_or_default().encode_utf16().count()
}
fn id(v: &Value) -> Value {
    let Some(s) = v.as_str().filter(|s| !s.is_empty()) else {
        return Value::Null;
    };
    let mut n = 0;
    json!(
        s.chars()
            .take_while(|c| {
                n += c.len_utf16();
                n <= 64
            })
            .collect::<String>()
    )
}
fn pick(v: &Value, keys: &[&str]) -> Value {
    let mut result = json!({});
    for k in keys {
        if let Some(field) = v.get(*k) {
            result[*k] = field.clone();
        }
    }
    result
}
fn source(client: &Value) -> Value {
    pick(client, &["cid", "floor", "surface"])
}
fn action_details(msg: &Value, shell: bool) -> Value {
    let length = |k: &str| json!({"length":len(&msg[k])});
    match text(msg, "t") {
        "worker.spawn" if !shell => {
            let mut d = pick(
                msg,
                &["deskId", "kind", "worktree", "issue", "forkSessionId"],
            );
            d["length"] = json!(len(&msg["prompt"]));
            d
        }
        "worker.fork" => json!({"sourceWorker":msg["workerId"],"length":len(&msg["prompt"])}),
        "worker.prompt" if !shell => length("prompt"),
        "orchestrator.prompt" => length("prompt"),
        "worker.answer" => length("text"),
        "worker.queue" => {
            let mut d = pick(msg, &["action", "group", "index"]);
            d["length"] = json!(len(&msg["text"]));
            d
        }
        "worker.setting" => pick(msg, &["setting"]),
        "prompts.set" => json!({"id":msg["id"],"length":len(&msg["text"])}),
        "prompts.agent" => json!({}),
        "orchestrator.set" => pick(&msg["settings"], &["on"]),
        _ => json!({"message":msg}),
    }
}
fn event(mut keys: Value, src: &str, kind: &str, d: Value) -> Value {
    keys["src"] = json!(src);
    keys["type"] = json!(kind);
    keys["d"] = d;
    keys
}
impl Telemetry {
    fn session_id(&self, worker: &Value) -> Value {
        self.workers
            .get(worker.as_str().unwrap_or_default())
            .map(|w| w["sessionId"].clone())
            .unwrap_or_default()
    }
    fn begin(&mut self, p: &Value) -> Value {
        let msg = &p["msg"];
        let kind = text(msg, "t");
        let key = match kind {
            "ping" | "telemetry.batch" | "telemetry.delete" | "telemetry.set"
            | "telemetry.open" => return Value::Null,
            "factory.connect" | "gemini.connect" | "benchmarks.connect" => text(msg, "key"),
            "jira.connect" => text(msg, "token"),
            "workerLabels.set" | "workerLabels.test" => text(&msg["settings"], "apiKey"),
            _ => "",
        };
        self.secrets.remember(key);
        let mut keys = source(&p["client"]);
        keys["aid"] = id(&msg["aid"]);
        keys["rid"] = id(&msg["requestId"]);
        keys["worker"] = if kind == "orchestrator.prompt" {
            json!("orchestrator")
        } else {
            id(&msg["workerId"])
        };
        let before = self.workers.get(text(&keys, "worker"));
        keys["sessionId"] = self.session_id(&keys["worker"]);
        keys.as_object_mut().unwrap().retain(|_, v| !v.is_null());
        json!({"keys":keys,"before":before})
    }
    fn finish(&mut self, p: &Value) -> Value {
        let msg = &p["msg"];
        let mut keys = p["action"]["keys"].clone();
        let before = &p["action"]["before"];
        let target = p.get("worker").unwrap_or(&keys["worker"]);
        let ok = text(p, "error").is_empty();
        if msg["t"] == "term.input" {
            let Some(data) = msg["data"].as_str() else {
                return Value::Null;
            };
            let key = json!([keys["cid"], keys["floor"], keys["worker"]]).to_string();
            let at = p["start"].as_f64().unwrap_or_default();
            let shell = before["kind"] == "shell";
            let position = self.bursts.iter().position(|b| b.key == key);
            let index = match position {
                Some(i)
                    if {
                        let b = &self.bursts[i];
                        let prior = &b.input;
                        at - b.at < 5000.
                            && b.shell == shell
                            && prior["d"]["error"] == p["error"]
                            && prior["d"]["length"].as_u64().unwrap_or_default() < 65536
                            && ["aid", "rid", "sessionId"]
                                .iter()
                                .all(|k| prior[*k] == keys[*k])
                    } =>
                {
                    i
                }
                _ => {
                    if let Some(i) = position {
                        let b = self.bursts.remove(i);
                        self.record(b.input);
                    }
                    let mut d = json!({"t":"term.input","ok":ok,"length":0,"count":0});
                    if let Some(e) = p.get("error") {
                        d["error"] = e.clone();
                    }
                    self.bursts.push(Burst {
                        key: key.clone(),
                        at,
                        shell,
                        input: event(keys, "ws", "ws.input", d),
                    });
                    self.bursts.len() - 1
                }
            };
            let b = &mut self.bursts[index];
            let d = &mut b.input["d"];
            d["count"] = json!(d["count"].as_u64().unwrap_or_default() + 1);
            d["length"] = json!(
                d["length"].as_u64().unwrap_or_default() + data.encode_utf16().count() as u64
            );
            if shell {
                d["data"] = json!(format!("{}{data}", text(d, "data")));
            }
            d["durationMs"] = json!(at - b.at);
            return json!(key);
        }
        let w = if *target == keys["worker"] && !before.is_null() {
            before
        } else {
            self.workers
                .get(target.as_str().unwrap_or_default())
                .unwrap_or(&Value::Null)
        };
        keys["worker"] = target.clone();
        keys["sessionId"] = w["sessionId"].clone();
        let mut d = action_details(msg, w["kind"] == "shell");
        d["t"] = msg["t"].clone();
        d["durationMs"] = p["durationMs"].clone();
        d["ok"] = json!(ok);
        if let Some(e) = p.get("error") {
            d["error"] = e.clone();
        }
        self.record(event(keys, "ws", "ws.action", d));
        Value::Null
    }
    fn lifecycle(&mut self, p: &Value) {
        let info = &p["info"];
        let worker = info.as_str().unwrap_or_else(|| text(info, "id"));
        let previous = self.workers.remove(worker);
        let before = previous.as_ref().unwrap_or(&Value::Null);
        let state = if info.is_string() { before } else { info };
        if state.is_null() {
            return;
        }
        let from = text(before, "status");
        let to = text(info, "status");
        if !to.is_empty() {
            self.workers.insert(worker.to_owned(), info.clone());
        }
        if from == to && before["sessionId"] == state["sessionId"] {
            return;
        }
        let kind = if to.is_empty() {
            "dismissed"
        } else if from == to {
            "session"
        } else if from.is_empty() {
            if text(state, "sessionId").is_empty() {
                "spawned"
            } else {
                "resumed"
            }
        } else if to == "starting" {
            "resumed"
        } else if to == "exited" {
            "exited"
        } else {
            "status"
        };
        let ctx = &p["ctx"];
        let mut keys = pick(ctx, &["cid", "aid", "rid"]);
        keys["worker"] = json!(worker);
        keys["floor"] = p["floor"].clone();
        keys["sessionId"] = state["sessionId"].clone();
        keys["surface"] = json!(ctx["surface"].as_str().unwrap_or("agent"));
        let mut d = pick(state, &["name", "kind", "lead", "exitCode"]);
        d["event"] = json!(kind);
        if !from.is_empty() {
            d["from"] = json!(from);
        }
        if !to.is_empty() {
            d["to"] = json!(to);
        }
        d["by"] = json!(ctx["by"].as_str().unwrap_or("agent"));
        self.record(event(keys, "server", "worker.lifecycle", d));
    }
    pub(super) fn event(&mut self, action: &str, p: Value) -> Reply {
        let client = &p["client"];
        match action {
            "enable" => {
                for w in list(&p) {
                    self.workers.insert(text(w, "id").into(), w.clone());
                }
            }
            "disable" => {
                for burst in std::mem::take(&mut self.bursts) {
                    self.record(burst.input);
                }
                self.workers.clear();
                self.record(self.meta(p.as_str().unwrap_or("off")));
                self.enabled = false;
            }
            "begin" => return Ok(self.begin(&p)),
            "finish" => return Ok(self.finish(&p)),
            "end" => {
                if let Some(i) = self.bursts.iter().position(|b| b.key == p) {
                    let b = self.bursts.remove(i);
                    self.record(b.input);
                }
            }
            "worker" => self.lifecycle(&p),
            "batch" if client["guest"] != true => {
                for item in list(&p["events"]).iter().take(128) {
                    if !item["d"].is_object()
                        || !matches!(
                            text(item, "type"),
                            "ui.click" | "ui.key" | "ui.view" | "ui.error" | "perf.sample"
                        )
                    {
                        continue;
                    }
                    let mut keys = source(client);
                    keys["worker"] = id(&item["worker"]);
                    keys["sessionId"] = self.session_id(&keys["worker"]);
                    keys["aid"] = id(&item["aid"]);
                    self.record(event(keys, "ui", text(item, "type"), item["d"].clone()));
                }
            }
            "batch" => (),
            "session" => {
                let mut d = pick(&p, &["event", "reason", "closeCode"]);
                for k in ["label", "linkId"] {
                    if let Some(v) = client.get(k) {
                        d[k] = v.clone();
                    }
                }
                d["device"] = json!(if client["phone"] == true {
                    "phone"
                } else {
                    "browser"
                });
                if p["event"] == "close"
                    && let Some(open) = client["openedAt"].as_i64()
                {
                    d["lifetimeMs"] = json!(now().saturating_sub(open));
                }
                self.record(event(source(client), "ws", "ws.session", d));
            }
            "out" => {
                let msg = &p["msg"];
                if msg["t"] != "action.result" && !(msg["t"] == "toast" && msg["level"] != "info") {
                    return Ok(Value::Null);
                }
                let ctx = &p["ctx"];
                let mut keys = source(client);
                keys["aid"] = ctx["aid"].clone();
                if msg["t"] == "action.result" {
                    keys["rid"] = msg["requestId"].clone();
                }
                keys["worker"] = msg.get("workerId").unwrap_or(&ctx["worker"]).clone();
                keys["sessionId"] = if keys["worker"] != ctx["worker"] {
                    self.session_id(&keys["worker"])
                } else {
                    ctx["sessionId"].clone()
                };
                self.record(event(keys, "ws", "ws.out", msg.clone()));
            }
            "desktop" => {
                if p["t"] == "desktop.error"
                    && p["surface"] == "mac-companion"
                    && p["kind"].is_string()
                    && p["reason"].is_string()
                {
                    self.record(event(
                        json!({"surface":"mac-companion"}),
                        "desktop",
                        "desktop.error",
                        pick(&p, &["kind", "reason", "stack"]),
                    ));
                }
            }
            "metrics" => {
                let active = list(&p["statuses"])
                    .iter()
                    .filter(|s| **s != "exited" && **s != "offline")
                    .count();
                self.record(json!({"src":"server","surface":"office","type":"perf.sample","d":{"clients":p["clients"],"workers":active,"eventLoopP99Ms":p["ns"].as_f64().unwrap_or_default()/1e6,"rssMB":p["rss"].as_f64().unwrap_or_default()/1048576.,"queueDepth":self.queue.len(),"dropped":self.dropped}}));
            }
            _ => return Err("unknown telemetry action".into()),
        }
        Ok(Value::Null)
    }
}
