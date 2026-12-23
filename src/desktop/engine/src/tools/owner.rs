use super::*;
const TERMINAL: usize = 48_000;
const REPLY: usize = 60_000;
fn floor_index(floors: &[Value], reference: &str) -> Result<usize, String> {
    let want = reference.trim().to_lowercase();
    if let Some(at) = floors
        .iter()
        .position(|f| s(f, "id").to_lowercase() == want)
    {
        return Ok(at);
    }
    let numbered = want
        .bytes()
        .all(|c| c.is_ascii_digit())
        .then(|| want.parse::<usize>().ok())
        .flatten()
        .and_then(|n| n.checked_sub(1))
        .filter(|n| *n < floors.len());
    let names: Vec<_> = floors
        .iter()
        .enumerate()
        .filter_map(|(i, f)| (s(f, "name").to_lowercase() == want).then_some(i))
        .collect();
    if let Some(n) = numbered {
        if names.iter().any(|&i| i != n) {
            return Err(format!(
                "{reference} is both a floor number and a different floor's name. Use the floor id."
            ));
        }
        return Ok(n);
    }
    if names.len() > 1 {
        let matches = names
            .iter()
            .map(|&i| format!("{} ({})", i + 1, s(&floors[i], "id")))
            .collect::<Vec<_>>()
            .join(", ");
        return Err(format!(
            "Several floors are called {reference}. Use a floor id or number: {matches}."
        ));
    }
    if let Some(&i) = names.first() {
        return Ok(i);
    }
    let choices = if floors.is_empty() {
        "none open".into()
    } else {
        floors
            .iter()
            .enumerate()
            .map(|(i, f)| format!("{} {} ({})", i + 1, s(f, "name"), s(f, "id")))
            .collect::<Vec<_>>()
            .join(", ")
    };
    Err(format!("No floor {reference}. Floors: {choices}"))
}
fn worker(p: &Value) -> ResultValue {
    let floors = list(&p["floors"]);
    let floor = s(p, "floor");
    let only = if !floor.is_empty() {
        Some(floor_index(floors, floor)?)
    } else {
        None
    };
    let reference = s(p, "ref");
    let want = reference.trim().to_lowercase();
    let mut ids = vec![];
    let mut names = vec![];
    for (i, f) in floors.iter().enumerate() {
        if only.is_some_and(|n| n != i) {
            continue;
        }
        for (j, w) in list(&f["workers"]).iter().enumerate() {
            let name = s(w, "name").to_lowercase();
            if s(w, "id").to_lowercase() == want {
                ids.push((i, j))
            } else if name == want || name.strip_suffix(" 🐚") == Some(want.as_str()) {
                names.push((i, j))
            }
        }
    }
    let matches = if ids.is_empty() { names } else { ids };
    match matches.as_slice() {
        [(i, j)] => Ok(json!({"floor":i,"worker":j})),
        [] => Err(format!(
            "No worker called {reference} {}. office_roster lists everyone.",
            if only.is_some() {
                "on that floor"
            } else {
                "in the building"
            }
        )),
        _ => {
            let choices = matches
                .iter()
                .map(|&(i, j)| {
                    format!(
                        "{} {}: {}",
                        i + 1,
                        s(&floors[i], "name"),
                        s(&floors[i]["workers"][j], "id")
                    )
                })
                .collect::<Vec<_>>()
                .join(", ");
            Err(format!(
                "{reference} is on several floors ({choices}). Use the worker id or floor."
            ))
        }
    }
}
fn refusal(w: &Value, tool: &str) -> String {
    format!(
        "{} ({}) is a building agent in Mission Control, not a floor worker: {tool} is not available for building agents. Nothing was sent.",
        s(w, "name"),
        s(w, "id")
    )
}
fn outside(w: &Value, what: &str) -> String {
    format!(
        "{} runs outside this office, so it has no {what} to read. Use team_status or office_inbox.",
        s(w, "name")
    )
}
fn plan(p: &Value, orchestrator: &str) -> ResultValue {
    let mut msg = p["input"].clone();
    let action = s(p, "action");
    let fields = msg.as_object_mut().ok_or("Missing tool input")?;
    fields.shift_remove("floor");
    if p["scope"] == "worker" {
        fields.shift_remove("worker");
        fields.shift_remove("name");
        let w = &p["worker"];
        if yes(p, "mission") {
            if action != "thread.read" {
                return Err(refusal(w, s(p, "tool")));
            }
            if w["id"] != orchestrator {
                return Err(outside(w, "conversation"));
            }
        }
        if action == "worker.prompt" {
            if yes(w, "cloud") && fields.get("urgent") == Some(&Value::Bool(true)) {
                return Err(format!(
                    "{} is a cloud worker: call office_worker_interrupt first, then office_worker_prompt.",
                    s(w, "name")
                ));
            }
            let text = fields.shift_remove("text");
            if let Some(value) = text {
                fields.entry("prompt").or_insert(value);
            }
        }
        fields.insert("workerId".into(), w["id"].clone());
    }
    msg["t"] = json!(action);
    if action == "thread.read" {
        msg["request"] = p["request"].clone()
    }
    Ok(msg)
}
fn status(r: &Value) -> (&'static str, &'static str) {
    if yes(r, "pending") {
        (
            "pending",
            "started; no outcome yet. Read the office before repeating it.",
        )
    } else if yes(r, "unconfirmed") {
        (
            "unconfirmed",
            "sent. The office neither refused nor confirmed it; check the notes or the office before repeating it.",
        )
    } else {
        ("done", "done.")
    }
}
fn worktree(v: &Value) -> String {
    if let Some(err) = v["error"].as_str().filter(|x| !x.is_empty()) {
        return format!("The office could not read its worktree ({err}).");
    }
    if !yes(v, "exists") {
        return "Its worktree folder was already gone.".into();
    }
    let mut parts = vec![];
    for (key, label, suffix) in [
        ("dirty", "uncommitted file", ""),
        ("unpushed", "commit", " on no remote"),
    ] {
        let n = num(v, key);
        if n > 0 {
            parts.push(format!(
                "{n} {label}{}{suffix}",
                if n == 1 { "" } else { "s" }
            ))
        }
    }
    if parts.is_empty() {
        "Its worktree held no unsaved or unpushed work.".into()
    } else {
        format!("Its worktree had {}.", parts.join(" and "))
    }
}
fn outcome(p: &Value, home: bool) -> ResultValue {
    let r = &p["result"];
    let name = s(p, "name");
    let error = s(r, "error");
    let (status, detail) = status(r);
    let mut data = json!({"status":status,"notes":r["notes"]});
    for key in ["pending", "unconfirmed"] {
        if yes(r, key) {
            data[key] = json!(true)
        }
    }
    let notes = list(&r["notes"])
        .iter()
        .filter_map(Value::as_str)
        .map(str::to_owned);
    let mut lines = vec![];
    if home {
        if !error.is_empty() {
            return Err(format!("{name} was not sent home: {error}"));
        }
        let number = num(p, "floorNumber");
        let floor = s(p, "floorName");
        let cleanup = s(p, "cleanup");
        lines.push(if status=="done"{format!("Sent {name} home from floor {number} ({floor}), cleanup {cleanup}.")}else{format!("Dismissal requested for {name} on floor {number} ({floor}), cleanup {cleanup}: {detail}")});
        if p["worktree"].is_object() {
            lines.push(worktree(&p["worktree"]))
        }
        if yes(p, "cloud") {
            lines.push(format!(
                "Factory session deletion {}.",
                if yes(p, "deleteSession") {
                    "requested"
                } else {
                    "not requested (keep)"
                }
            ))
        }
        lines.extend(notes);
        copy(
            &mut data,
            p,
            &[
                "worker",
                "name",
                "floor",
                "floorNumber",
                "cleanup",
                "deleteSession",
                "worktree",
            ],
        );
    } else {
        if !error.is_empty() {
            return Err(std::iter::once(format!("{name} refused: {error}"))
                .chain(notes)
                .collect::<Vec<_>>()
                .join("\n"));
        }
        lines.push(format!("{name}: {detail}"));
        lines.extend(notes);
        if !s(r, "workerId").is_empty() {
            lines.push(format!("Worker: {}", s(r, "workerId")));
            copy(&mut data, r, &["workerId"]);
            copy(&mut data, p, &["deepLink"])
        }
        if has(p, "replyJson") {
            let text = s(p, "replyJson");
            let t = s(p, "replyType");
            let len = units(text);
            let shown = if len > REPLY {
                data["replyType"] = json!(t);
                data["replyTruncated"] = json!(true);
                format!(
                    "{}\n[Truncated: {} more characters]",
                    first(text, REPLY),
                    len - REPLY
                )
            } else {
                text.to_owned()
            };
            lines.push(format!("Reply ({t}):\n{shown}"))
        }
    }
    Ok(explain(lines.join("\n"), data))
}
fn look(p: &Value) -> ResultValue {
    let name = s(p, "name");
    let mission = yes(p, "mission");
    let title = if mission {
        format!("{name} in Mission Control")
    } else {
        format!(
            "{name} on floor {} ({})",
            num(p, "number"),
            s(p, "floorName")
        )
    };
    let mut data = json!({"worker":p["worker"],"floor":p["floor"]});
    if mission {
        data["missionControl"] = json!(true)
    }
    copy(&mut data, p, &["deepLink"]);
    let state = s(p, "state");
    if num(p, "lines") == 0 {
        data["lines"] = json!(0);
        return Ok(explain(format!("{title}:\n\n{state}"), data));
    }
    let Some(raw) = p["terminal"].as_str() else {
        let status = s(p, "status");
        return Err(if mission {
            format!("{name} has no terminal yet ({status}).")
        } else {
            format!(
                "{name} has no terminal to read ({}).",
                if yes(p, "cloud") {
                    "a cloud worker: use office_worker_thread"
                } else {
                    status
                }
            )
        });
    };
    let truncated = units(raw) > TERMINAL;
    let shown = suffix(raw, TERMINAL);
    data["tail"] = p["lines"].clone();
    data["truncated"] = json!(truncated);
    data["terminalBytes"] = json!(shown.len());
    let mut prefix = format!("{title}:\n\n");
    if has(p, "state") {
        prefix.push_str(&format!("{state}\n\nTerminal:\n"))
    }
    if truncated {
        prefix.push_str("[Truncated: latest 48,000 characters]\n")
    }
    let body = if shown.is_empty() {
        "(its terminal is empty)"
    } else {
        &shown
    };
    let output = format!("{prefix}{body}");
    Ok(explain(
        if has(p, "state") {
            suffix(&output, TERMINAL)
        } else {
            output
        },
        data,
    ))
}
pub(super) fn call(op: &str, p: &Value, orchestrator: &str) -> ResultValue {
    match op {
        "floor" => floor_index(list(&p["floors"]), s(p, "ref")).map(|v| json!(v)),
        "worker" => worker(p),
        "mission" => {
            let want = s(p, "ref").trim().to_lowercase();
            let matches = ["id", "name"].iter().find_map(|k| {
                list(&p["agents"])
                    .iter()
                    .position(|w| s(w, k).to_lowercase() == want)
            });
            Ok(json!(matches))
        }
        "refusal" => Err(refusal(p, s(p, "tool"))),
        "outside" => Err(outside(p, s(p, "what"))),
        "plan" => plan(p, orchestrator),
        "result" | "home" => outcome(p, op == "home"),
        "look" => look(p),
        _ => Err("Unknown owner action".into()),
    }
}
