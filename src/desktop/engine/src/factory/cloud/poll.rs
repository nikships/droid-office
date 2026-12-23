//! REST may observe the previous idle turn after send, or report idle
//! while the SDK still has background work. Reconcile against the revision
//! captured before each await and the latest visible assistant timestamp.
use super::*;
impl Worker {
    fn broken(&mut self, why: &str, now: i64, wall: i64) {
        self.info["cloud"]["error"] = json!(why);
        self.info["activity"] = json!(format!("☁ I{}", &why[1..]));
        self.polled = now;
        self.turn = json!({});
        self.status("exited", wall);
    }
    fn mapped(&self, status: &str, at: i64) -> Option<&'static str> {
        match status {
            "running" | "pending" => Some("working"),
            "idle" if self.turn["seenBusy"] == true => Some("done"),
            "idle" => self.turn["sentAt"].as_i64().map(|t| {
                if at.saturating_sub(t) >= SETTLE {
                    "done"
                } else {
                    "working"
                }
            }),
            _ => None,
        }
    }
    pub(super) fn poll_command(&mut self, a: &str, p: &Value, now: i64, wall: i64) -> Reply {
        let rev = p["revision"].as_u64();
        let current = rev == Some(self.revision);
        let live = self.live(p["healthy"] == true, now);
        let at = p["at"].as_i64().unwrap_or(now);
        match a {
            "poll.begin" => {
                let delay = if self.busy(now) && !live {
                    0
                } else {
                    60_000 - FAST
                };
                if !std::mem::take(&mut self.due) && now.saturating_sub(self.polled) < delay {
                    return Ok(Value::Null);
                }
                if p["missing"] == true {
                    let why = format!(
                        "its computer {} is no longer on Factory",
                        text(&self.info["cloud"], "computerName")
                    )
                    .replacen("  ", " ", 1);
                    self.broken(&why, now, wall);
                    return Ok(json!({"broken":true}));
                }
                if let Some(name) = p["errorName"].as_str() {
                    self.broken(
                        &format!("its computer {name} has a problem on Factory"),
                        now,
                        wall,
                    );
                    return Ok(json!({"broken":true}));
                }
                return Ok(json!({"revision":self.revision}));
            }
            "poll.gone" => {
                let gone = current
                    && (!self.seen.is_null()
                        || at.saturating_sub(self.info["createdAt"].as_i64().unwrap_or_default())
                            > 180_000);
                if gone {
                    self.broken("its session is gone from Factory", at, wall);
                }
                return Ok(json!(gone));
            }
            "poll.sample" => {
                return Ok(json!(
                    current
                        && (self.turn["backgroundSince"].is_number()
                            || self.turn["completedAt"].is_number())
                ));
            }
            "poll.state" => {
                if current
                    && !self.waiting()
                    && let Some(state) = p["state"].as_str()
                {
                    self.stream_state(state, p["background"] == true, now, wall);
                    return Ok(json!(true));
                }
                return Ok(json!(false));
            }
            "poll.inspect" | "poll.apply" => {}
            _ => return Err("Unknown cloud poll operation".into()),
        }
        if !current || live {
            self.polled = at;
            self.seen = p["seen"].clone();
            return Ok(json!({"skip":true}));
        }
        let session = &p["session"];
        let status = text(session, "status");
        let mut mapped = self.mapped(status, at);
        let watching =
            mapped == Some("working") && self.turn["sentAt"].is_number() && status == "idle";
        let awaiting = mapped.is_none() && self.turn["replyBy"].as_i64().is_some_and(|t| at < t);
        if a == "poll.inspect" {
            let moved = self.seen != p["seen"];
            return Ok(
                json!({"read":p["seen"]["count"].as_f64().is_some_and(|n|n>0.)&&(moved||watching||awaiting||mapped==Some("done")&&self.info["status"]!="done")}),
            );
        }
        let messages = list(&p["messages"]);
        let first = messages.iter().find(|m| m.is_object());
        let after = self.turn["sentAt"]
            .as_i64()
            .map(|s| s.saturating_sub(SKEW))
            .or_else(|| self.turn["replyAfter"].as_i64());
        let replied = first.is_some_and(|m| {
            m["role"] == "assistant"
                && after.is_none_or(|t| m["createdAt"].as_i64().is_none_or(|stamp| stamp >= t))
        });
        if let Some(since) = self.turn["backgroundSince"].as_i64()
            && status == "idle"
            && !first.is_some_and(|m| {
                m["role"] == "assistant"
                    && m["createdAt"]
                        .as_i64()
                        .is_some_and(|t| t > since.saturating_add(SKEW))
            })
        {
            mapped = Some("working");
        }
        if watching && replied {
            mapped = Some("done");
        }
        if matches!(status, "running" | "pending") {
            self.turn["seenBusy"] = json!(true);
        }
        let next = mapped.or_else(|| {
            matches!(text(&self.info, "status"), "exited" | "offline").then_some("idle")
        });
        if next == Some("done") && !replied {
            self.turn = json!({"replyBy":at.saturating_add(SETTLE)});
            if let Some(t) = after {
                self.turn["replyAfter"] = json!(t);
            }
        } else if next == Some("done") || awaiting && replied {
            self.turn = json!({});
        }
        let settings = &session["sessionSettings"];
        let warn = self.metadata(
            &settings["model"],
            &settings["reasoningEffort"],
            &session["title"],
        );
        if !text(&self.info["cloud"], "error").is_empty() {
            remove(&mut self.info["cloud"], "error");
            if text(&self.info, "activity").starts_with("☁ ") {
                self.info["activity"] = json!(
                    self.info["task"]["summary"]
                        .as_str()
                        .unwrap_or("Waiting for a prompt")
                );
            }
        }
        if p["computer"].is_string() {
            self.info["cloud"]["computerName"] = p["computer"].clone();
        }
        if next == Some("working") || next.is_none() && self.info["status"] == "working" {
            if let Some(tool) = messages
                .iter()
                .find(|m| m["role"] == "assistant" && m["content"].is_array())
                .and_then(|m| {
                    list(&m["content"])
                        .iter()
                        .rev()
                        .find(|b| b["type"] == "tool_use" && b["name"].is_string())
                })
            {
                self.activity(tool);
            }
        } else if (next == Some("done") || awaiting) && replied {
            for m in messages.iter().filter(|m| m["role"] == "assistant") {
                let t = list(&m["content"])
                    .iter()
                    .filter(|b| b["type"] == "text")
                    .filter_map(|b| b["text"].as_str())
                    .collect::<Vec<_>>()
                    .join(" ");
                if !t.trim().is_empty() {
                    self.reply(&t);
                    break;
                }
            }
        }
        self.polled = at;
        self.seen = p["seen"].clone();
        if let Some(status) = next
            && !self.waiting()
        {
            self.status(status, wall);
        }
        Ok(json!({"warn":warn,"changed":p["messages"].is_array()||next.is_some()}))
    }
}
