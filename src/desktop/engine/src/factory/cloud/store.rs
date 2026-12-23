//! Durable identity and seating. Subscribers, frames, menus, questions and
//! transport counters belong to the current process only.
use super::*;
fn reserve_names(set: &mut HashSet<String>, s: &str) {
    set.insert(s.into());
    if let Some(base) = s.strip_suffix(" 🐚") {
        set.insert(base.into());
    }
}
fn choose(p: &Value, workers: &[Worker]) -> String {
    let mut taken = HashSet::new();
    for name in list(&p["here"])
        .iter()
        .chain(list(&p["live"]))
        .filter_map(Value::as_str)
        .chain(workers.iter().map(|w| text(&w.info, "name")))
    {
        reserve_names(&mut taken, name);
    }
    let mut avoid = taken.clone();
    for name in list(&p["elsewhere"]).iter().filter_map(Value::as_str) {
        reserve_names(&mut avoid, name);
    }
    for set in [&avoid, &taken] {
        if let Some(name) = list(&p["pool"]["names"])
            .iter()
            .filter_map(Value::as_str)
            .find(|n| !set.contains(*n))
        {
            return name.into();
        }
    }
    let mut n = 1;
    while avoid.contains(&format!("Worker {n}")) {
        n += 1;
    }
    format!("Worker {n}")
}
impl Cloud {
    pub(super) fn add(&mut self, p: &Value, wall: i64) -> Reply {
        if self.stopped {
            return Err("The floor closed during the hire".into());
        }
        let n = &p["worker"];
        let desk = text(n, "deskId");
        self.held.remove(desk);
        if !self.desks.contains_key(desk) || self.taken(desk) {
            return Err("That desk is unavailable".into());
        }
        let prompt = text(n, "prompt").trim();
        let mut id = random_hex::<6>()?;
        while self.workers.iter().any(|w| w.info["id"] == id) {
            id = random_hex::<6>()?;
        }
        let colors = list(&p["pool"]["colors"]);
        let index = getrandom::u32().map_err(|e| e.to_string())? as usize % colors.len().max(1);
        let color = colors
            .get(index)
            .and_then(Value::as_str)
            .unwrap_or("#5bc0eb");
        let mut info = json!({"id":id,"kind":"cloud","deskId":desk,"name":choose(p,&self.workers),"color":color,
        "status":if prompt.is_empty(){"idle"}else{"starting"},"acked":true,"createdBy":n["by"],"createdAt":wall,
        "sessionId":n["sessionId"],"cols":self.cols,"rows":self.rows,"open":false,"cloud":n["cloud"],
        "activity":"Ready for a first prompt"});
        for (k, active) in [("model", "activeModel"), ("effort", "activeEffort")] {
            if n[k].is_string() {
                info[k] = n[k].clone();
                info[active] = n[k].clone();
            }
        }
        if !prompt.is_empty() {
            info["prompt"] = json!(prompt);
            info["activity"] = json!(if prompt.encode_utf16().count() > 80 {
                format!("{}…", trim(prompt, 79))
            } else {
                prompt.into()
            });
            if n["task"].is_object() {
                info["task"] = n["task"].clone();
            }
        }
        self.workers.push(Worker {
            info: info.clone(),
            turn: json!({}),
            ..Default::default()
        });
        self.persist();
        Ok(info)
    }
    fn serialize(&self) -> Vec<u8> {
        let saved = self
            .workers
            .iter()
            .map(|w| {
                let mut info = w.info.clone();
                remove(&mut info, "open");
                remove(&mut info, "ask");
                remove(&mut info["cloud"], "menu");
                let mut entry = json!({"info":info});
                if w.turn["sentAt"].is_number() || w.turn["seenBusy"] == true {
                    entry["turn"] = w.turn.clone();
                }
                entry
            })
            .collect::<Vec<_>>();
        serde_json::to_vec_pretty(&saved).expect("cloud state consists of JSON values")
    }
    pub(super) fn persist(&mut self) {
        let Some(path) = &self.path else { return };
        if self.stopped {
            return;
        }
        let bytes = self.serialize();
        if bytes == self.saved {
            return;
        }
        let store = || -> std::io::Result<()> {
            use std::io::Write;
            let dir = path
                .parent()
                .ok_or_else(|| std::io::Error::other("Missing directory"))?;
            fs::create_dir_all(dir)?;
            let mut f = tempfile::NamedTempFile::new_in(dir)?;
            f.write_all(&bytes)?;
            f.persist(path)?;
            Ok(())
        };
        // Keep the last good digest if writing failed. The next state change
        // can then retry even if the durable fields have not changed again.
        if store().is_ok() {
            self.saved = bytes;
        }
    }
    pub(super) fn restore(&mut self) {
        let Some(rows) = self
            .path
            .as_ref()
            .and_then(|path| fs::read(path).ok())
            .and_then(|v| serde_json::from_slice::<Vec<Value>>(&v).ok())
        else {
            return;
        };
        for mut row in rows {
            if !row.is_object() {
                continue;
            }
            let mut info = row["info"].take();
            let id = text(&info, "id");
            let desk = text(&info, "deskId");
            let c = &info["cloud"];
            if info["kind"] != "cloud"
                || id.is_empty()
                || id.len() > 64
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                || !self.desks.contains_key(desk)
                || self.taken(desk)
                || self.workers.iter().any(|w| w.info["id"] == id)
                || !info["name"].is_string()
                || text(&info, "sessionId").is_empty()
                || !c["computerId"].is_string()
                || !c["computerName"].is_string()
            {
                continue;
            }
            let mut location = json!({"computerId":c["computerId"],"computerName":c["computerName"],"autonomy":c["autonomy"].as_str().unwrap_or("high")});
            for k in [
                "provider",
                "cwd",
                "environmentId",
                "environmentName",
                "error",
            ] {
                if !text(c, k).is_empty() {
                    location[k] = c[k].clone();
                }
            }
            for k in ["modelMismatchWarned", "instance", "intro", "catchUp"] {
                if c[k] == true {
                    location[k] = json!(true);
                }
            }
            info["cloud"] = location;
            info["cols"] = json!(self.cols);
            info["rows"] = json!(self.rows);
            remove(&mut info, "ask");
            info["open"] = json!(false);
            info["acked"] = json!(info["acked"] != false);
            if !effort(text(&info, "effort")) {
                remove(&mut info, "effort");
            }
            if !info["color"].is_string() {
                info["color"] = json!("#5bc0eb");
            }
            if !matches!(
                text(&info, "status"),
                "working" | "needs_input" | "done" | "exited" | "offline"
            ) {
                info["status"] = json!("idle");
            }
            let turn = if row["turn"].is_object() {
                row["turn"].take()
            } else {
                json!({})
            };
            self.workers.push(Worker {
                info,
                turn,
                ..Default::default()
            });
        }
        self.saved = self.serialize();
    }
}
