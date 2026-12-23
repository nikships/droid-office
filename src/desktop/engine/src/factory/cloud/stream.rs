use super::*;
impl Worker {
    pub(super) fn waiting(&self) -> bool {
        self.ask.is_some() || self.wait
    }
    fn pending_prompt(&self) -> bool {
        self.turn["sentAt"]
            .as_i64()
            .is_some_and(|sent| self.accepted.is_none_or(|at| sent > at))
    }
    pub(super) fn live(&self, healthy: bool, now: i64) -> bool {
        if !healthy {
            return false;
        }
        if self.turn["backgroundSince"].is_number() {
            return true;
        }
        if let Some(completed) = self.turn["completedAt"].as_i64() {
            return now.saturating_sub(completed) < FAST;
        }
        self.turn["sentAt"].as_i64().is_none_or(|sent| {
            self.turn["seenBusy"] == true
                && (!self.pending_prompt() || now.saturating_sub(sent) < 30_000)
        })
    }
    pub(super) fn metadata(&mut self, model: &Value, level: &Value, title: &Value) -> bool {
        let mut warn = false;
        let i = &mut self.info;
        if let Some(m) = model.as_str().map(str::trim).filter(|s| !s.is_empty()) {
            i["activeModel"] = json!(trim(m, 256));
            if !text(i, "model").is_empty()
                && i["model"] != i["activeModel"]
                && i["cloud"]["modelMismatchWarned"] != true
            {
                i["cloud"]["modelMismatchWarned"] = json!(true);
                warn = true;
            }
        }
        if effort(level.as_str().unwrap_or_default()) {
            i["activeEffort"] = level.clone();
        }
        if let Some(t) = title.as_str().filter(|s| !s.trim().is_empty()) {
            i["title"] = json!(clip(t, 120));
        }
        warn
    }
    pub(super) fn activity(&mut self, tool: &Value) {
        if tool["type"] != "tool_use" || !tool["name"].is_string() {
            return;
        }
        let name = text(tool, "name");
        let detail = [
            "command",
            "file_path",
            "path",
            "pattern",
            "url",
            "query",
            "description",
            "summary",
        ]
        .into_iter()
        .map(|k| text(&tool["input"], k))
        .find(|s| !s.trim().is_empty());
        let activity = detail.map_or_else(|| name.to_owned(), |s| format!("{name}: {}", s.trim()));
        self.info["activity"] = json!(clip(&activity, 80));
        if tool["action"].is_string() {
            self.info["action"] = tool["action"].clone();
        } else {
            remove(&mut self.info, "action");
        }
    }
    pub(super) fn reply(&mut self, body: &str) {
        if body.is_empty() {
            return;
        }
        self.info["activity"] = json!(clip(body, 80));
        if self.info["task"].is_object() {
            self.info["task"]["summary"] = json!(clip(body, 140));
        }
    }
    pub(super) fn stream_state(&mut self, state: &str, background: bool, now: i64, wall: i64) {
        let background = state == "idle" && background;
        if !background && state != "waiting_for_tool_confirmation" {
            self.clear_ask();
        }
        if state == "idle" && !background {
            if (self.info["status"] == "needs_input"
                || self.turn["seenBusy"] == true && self.info["status"] == "working")
                && !self.pending_prompt()
            {
                self.turn = json!({});
                self.status("done", wall);
            } else {
                remove(&mut self.turn, "backgroundSince");
            }
        } else {
            self.turn["seenBusy"] = json!(true);
            remove(&mut self.turn, "completedAt");
            if background {
                if !self.turn["backgroundSince"].is_number() {
                    self.turn["backgroundSince"] = json!(now);
                }
            } else {
                remove(&mut self.turn, "backgroundSince");
            }
            remove(&mut self.info["cloud"], "error");
            self.status(
                if state == "waiting_for_tool_confirmation" || self.waiting() {
                    "needs_input"
                } else {
                    "working"
                },
                wall,
            );
        }
    }
    pub(super) fn stream_command(&mut self, a: &str, p: &Value, now: i64, wall: i64) -> Reply {
        let mut warn = false;
        let mut changed = false;
        match a {
            "stream.reset" => {
                self.revision += 1;
                self.paint = false;
                self.wait = false;
                self.accepted = None;
                self.clear_ask();
            }
            "stream.meta" => warn = self.metadata(&p["model"], &p["effort"], &p["title"]),
            "stream.snapshot" => {
                self.revision += 1;
                self.paint = true;
                if let Some(sent) = self.turn["sentAt"].as_i64()
                    && list(&p["users"])
                        .iter()
                        .any(|v| v.as_i64().is_some_and(|at| at >= sent.saturating_sub(SKEW)))
                {
                    self.accepted = Some(now);
                }
                warn = self.metadata(&p["model"], &p["effort"], &p["title"]);
                if let Some(state) = p["state"].as_str() {
                    if state == "idle" {
                        self.clear_ask();
                    }
                    self.stream_state(state, p["background"] == true, now, wall);
                }
                changed = true;
            }
            "stream.event" => {
                self.revision += 1;
                self.paint = true;
                let kind = text(p, "type");
                changed = matches!(
                    kind,
                    "tool_call"
                        | "tool_result"
                        | "create_message"
                        | "assistant_message_retracted"
                        | "droid_working_state_changed"
                        | "agent_turn_completed"
                );
                match kind {
                    "create_message" if p["role"] == "user" && p["visibility"] != "llm_only" => {
                        self.accepted = Some(now)
                    }
                    "settings_updated" | "session_title_updated" => {
                        warn = self.metadata(&p["model"], &p["effort"], &p["title"])
                    }
                    "droid_working_state_changed" => {
                        if let Some(state) = p["state"].as_str() {
                            self.stream_state(state, p["background"] == true, now, wall);
                        }
                    }
                    "ask_user_resolved" | "tool_result" => {
                        if self.ask.as_ref().is_some_and(|e| {
                            if kind == "ask_user_resolved" {
                                list(&p["requestIds"]).contains(&e.ask["requestId"])
                            } else {
                                !text(p, "toolUseId").is_empty()
                                    && p["toolUseId"] == e.ask["toolCallId"]
                            }
                        }) {
                            self.finish_ask(wall);
                            changed = true;
                        }
                    }
                    "session_closed" | "session_process_exited" | "session_inactivity" => {
                        if kind == "session_closed"
                            || self.info["status"] == "working"
                                && self.turn["backgroundSince"].is_number()
                        {
                            self.stream_state("idle", false, now, wall);
                            changed = true;
                        }
                    }
                    "tool_call" => self.activity(&p["tool"]),
                    "agent_turn_completed" => {
                        let reason = text(p, "reason");
                        if reason != "completed" {
                            self.clear_ask();
                        }
                        if !self.pending_prompt() {
                            // Completion precedes idle. The next idle can still announce background work.
                            if reason != "completed" {
                                self.turn = json!({});
                            } else if self.info["status"] == "working"
                                && !self.turn["backgroundSince"].is_number()
                            {
                                self.turn["seenBusy"] = json!(true);
                                self.turn["completedAt"] = json!(now);
                            }
                            self.reply(text(p, "reply"));
                            if !matches!(reason, "completed" | "cancelled") {
                                self.info["activity"] =
                                    json!(format!("Factory session ended: {}", trim(reason, 80)));
                            }
                            if reason != "completed" {
                                self.status("done", wall);
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => return Err("Unknown cloud stream operation".into()),
        }
        Ok(json!({"warn":warn,"changed":changed}))
    }
}
