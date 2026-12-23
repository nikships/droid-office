use super::*;

fn name(p: &V) -> String {
    let mut avoid = HashSet::new();
    for n in values(&p["here"]).chain(values(&p["live"])) {
        avoid.insert(n);
        avoid.insert(n.trim_end_matches(" 🐚"));
    }
    let mut prefer = avoid.clone();
    for n in values(&p["all"]) {
        prefer.insert(n);
        prefer.insert(n.trim_end_matches(" 🐚"));
    }
    for used in [&prefer, &avoid] {
        if let Some(n) = values(&p["names"]).find(|n| !used.contains(n)) {
            return n.into();
        }
    }
    let mut index = 1;
    loop {
        let candidate = format!("Worker {index}");
        if !prefer.contains(candidate.as_str()) {
            return candidate;
        }
        index += 1
    }
}
fn activity(text: &str) -> String {
    let one = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.encode_utf16().count() <= 80 {
        return one;
    }
    let mut units = 0;
    let mut result = one
        .chars()
        .take_while(|ch| {
            units += ch.len_utf16();
            units <= 79
        })
        .collect::<String>();
    result.push('…');
    result
}
fn worker(p: &V) -> Res<V> {
    let shell = p["kind"] == "shell";
    let mut info = json!({"id":p["id"],"kind":p["kind"],"deskId":p["deskId"],"name":p["name"],"status":"starting","acked":true,"createdBy":p["by"],"createdAt":p["now"],"cols":p["cols"],"rows":p["rows"],"open":false});
    for k in [
        "model",
        "effort",
        "sessionId",
        "repos",
        "ssh",
        "lead",
        "team",
        "worktree",
    ] {
        if !p[k].is_null() {
            info[k] = p[k].clone()
        }
    }
    let colors = rows(&p["colors"]);
    info["color"] = if shell {
        info["name"] = json!(format!("{} 🐚", field(p, "name")));
        json!("#8d99ae")
    } else if !p["color"].is_null() {
        p["color"].clone()
    } else if !colors.is_empty() {
        colors[getrandom::u32().map_err(|e| e.to_string())? as usize % colors.len()].clone()
    } else {
        return Err("Missing worker colors".into());
    };
    let prompt = field(p, "prompt");
    let shown = if prompt.trim().is_empty() && !field(p, "text").is_empty() {
        "See the attached images"
    } else {
        prompt.trim()
    };
    if !shell && !shown.is_empty() {
        info["prompt"] = json!(shown);
        info["activity"] = json!(activity(shown));
    } else if !prompt.is_empty() {
        info["activity"] = json!(activity(prompt))
    }
    let mut result = json!({"info":info,"shown":shown});
    if !shell && !field(p, "text").is_empty() {
        result["text"] = p["text"].clone()
    }
    if p["sessionId"].is_string() || p["fork"].is_string() {
        result["hired"] = json!(true)
    }
    if let Some(id) = p["fork"].as_str() {
        let mut fork = json!({"sessionId":id});
        if !field(p, "text").is_empty() {
            fork["prompt"] = p["text"].clone()
        }
        result["pendingFork"] = fork;
    }
    Ok(result)
}
fn location(p: &V) -> String {
    let wt = &p["wt"];
    if wt.is_object() {
        let path = Path::new(field(p, "dir")).join(field(wt, "path"));
        let base = wt["from"]
            .as_str()
            .unwrap_or_else(|| field(wt, "base").get(..7).unwrap_or(field(wt, "base")));
        format!(
            "Your session starts in your own git worktree, {}, on the branch {} made for this task from {base}.",
            path.display(),
            field(wt, "branch")
        )
    } else if p["plain"] == true {
        "Your session starts in the floor's folder, which isn't a git checkout and which other people and workers use too: don't undo or overwrite anyone else's files.".into()
    } else {
        "Your session starts in the project's main checkout, which other people and workers use too: don't switch branches, stash, reset or commit in it unless your task says to.".into()
    }
}
pub(super) fn call(op: &str, p: &V) -> Res<V> {
    Ok(match op {
        "plan" => {
            let id = random::<6>()?;
            let name = name(p);
            let fresh = p["fresh"] == true && p["plain"] != true;
            let freshen = fresh
                && p["worktree"] != true
                && p["kind"] == "agent"
                && p["lead"] != true
                && p["ssh"] != true;
            json!({"id":id,"name":name,"slug":format!("{}-{}",name.to_lowercase(),&id[..4]),"freshen":freshen,"start":if fresh{"main"}else{"checkout"}})
        }
        "worker" => worker(p)?,
        "deskless" => {
            if p["closing"] == true {
                json!("The office is closing")
            } else if p["exists"] == true {
                json!("Already started")
            } else {
                V::Null
            }
        }
        "location" => json!(location(p)),
        "brief" => {
            let mut brief = field(p, "brief").to_owned();
            if p["hasTask"] != true {
                brief += &format!("\n\n{}", field(p, "prompt"))
            }
            if !field(p, "context").is_empty() {
                brief += &format!("\n\n{}", field(p, "context"))
            }
            json!(brief)
        }
        _ => return Err("Unknown worker seating action".into()),
    })
}
