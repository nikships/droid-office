use super::*;
fn id(prefix: &str) -> Result<String, String> {
    let mut bytes = [0; 5];
    getrandom::fill(&mut bytes).map_err(|_| "Cannot allocate a new board id.")?;
    Ok(format!(
        "{prefix}-{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]
    ))
}
fn state(p: &Value) -> ResultValue {
    let op = s(p, "op");
    if op != "del" && !has(p, "value") {
        return Err("Give a JSON value for set or merge.".into());
    }
    let path = match s(p, "path") {
        "" | "." => vec![],
        raw => raw.split('.').collect(),
    };
    let mut effect = json!({"op":format!("state.{op}"),"card":p["card"],"path":path});
    if op != "del" {
        effect["value"] = p["value"].clone()
    }
    Ok(json!({"ops":[effect],"extra":{"card":p["card"]}}))
}
fn anchor(v: &Value) -> ResultValue {
    let point = v
        .get("at")
        .cloned()
        .unwrap_or_else(|| json!({"x":40,"y":40}));
    if has(v, "on") && has(v, "selector") {
        return Err("An anchor takes on or selector, not both.".into());
    }
    if !has(v, "on") && !has(v, "selector") && !v.is_null() {
        if !has(v, "at") {
            return Err("An anchor needs on (a data-wb-id), selector or at {x,y}.".into());
        }
        if has(v, "offset") {
            return Err(
                "offset goes with on or selector; use at alone for a page position.".into(),
            );
        }
    }
    if has(v, "quote") && !has(v, "selector") {
        return Err("quote goes with selector.".into());
    }
    if !has(v, "on") && !has(v, "selector") {
        return Ok(json!({"kind":"point","point":point}));
    }
    let mut a = json!({"kind":"element","point":point,"offset":v.get("offset").cloned().unwrap_or_else(||json!({"x":0,"y":0}))});
    if has(v, "on") {
        a["wbId"] = v["on"].clone()
    } else {
        copy(&mut a, v, &["selector", "quote"])
    }
    Ok(a)
}
fn mark(p: &Value) -> ResultValue {
    let kind = s(p, "kind");
    let op = s(p, "op");
    let (prefix, allowed): (&str, &[&str]) = match kind {
        "comment" => (
            "t",
            &[
                "add", "reply", "edit", "resolve", "reopen", "reattach", "remove",
            ],
        ),
        "sticky" => ("s", &["add", "edit", "move", "reattach", "remove"]),
        "picture" => ("p", &["add", "file", "move", "reattach", "remove"]),
        _ => return Err("Unknown mark kind.".into()),
    };
    if !allowed.contains(&op) {
        return Err(format!("{kind} supports {}.", allowed.join(", ")));
    }
    if op != "add" && s(p, "id").is_empty() {
        return Err("Give the existing mark id. Read the card to find it.".into());
    }
    if op == "reattach" && !has(p, "anchor") {
        return Err("Reattach needs an anchor: on, selector or at.".into());
    }
    let pos = anchor(&p["anchor"])?;
    if op == "move" && p["box"].as_object().is_none_or(|b| b.is_empty()) && !has(&p["anchor"], "at")
    {
        return Err("Move needs a box position/size or anchor.at.".into());
    }
    if kind == "comment" {
        if matches!(op, "add" | "reply" | "edit") && s(p, "text").trim().is_empty() {
            return Err("Give nonempty text for the comment.".into());
        }
        if op == "edit" && s(p, "message").is_empty() {
            return Err("Editing a comment needs its message id.".into());
        }
    }
    let images = kind == "picture" && matches!(op, "add" | "file");
    if images && s(p, "file").is_empty() {
        return Err("Give the local picture file path.".into());
    }
    let key = if op == "add" {
        id(prefix)?
    } else {
        s(p, "id").to_string()
    };
    let action = if op == "remove" { "rm" } else { op };
    let mut effect = json!({"op":format!("{kind}.{action}"),"card":p["card"]});
    effect[if kind == "comment" { "thread" } else { "id" }] = json!(key);
    copy(&mut effect, p, &["text", "color", "box"]);
    if matches!(op, "add" | "reattach") {
        effect["anchor"] = pos
    }
    if op == "move" {
        copy(&mut effect["box"], &p["anchor"]["at"], &["x", "y"])
    }
    if kind == "picture" && has(p, "file") {
        effect["file"] = json!({"load":p["file"]})
    }
    if kind == "comment" {
        if matches!(op, "add" | "reply") {
            effect["message"] = json!(id("m")?)
        } else {
            copy(&mut effect, p, &["message"])
        }
    }
    let mut extra = json!({"card":p["card"],"id":key});
    copy(&mut extra, &effect, &["message"]);
    Ok(json!({"ops":[effect],"extra":extra,"images":images}))
}
fn uses_disk(op: &Value) -> bool {
    op["op"] == "card.linkTo"
        || op["file"]["load"].is_string()
        || op["content"]["load"].as_object().is_some_and(|m| {
            m.keys().any(|k| {
                !matches!(
                    k.as_str(),
                    "html" | "markdown" | "theme" | "actions" | "caption" | "title"
                )
            })
        })
}
fn validate(p: &Value) -> ResultValue {
    let ops = list(&p["ops"]);
    if yes(p, "ssh") {
        if ops.iter().any(uses_disk) {
            return Err("SSH workers can use inline Whiteboard content, but the office cannot read files from the remote checkout.".into());
        }
        return Ok(json!([]));
    }
    let mut checks = vec![];
    for (i, op) in ops.iter().enumerate() {
        let name = s(op, "op");
        let at = format!("Operation {i} ({name})");
        let issue=match name{
 "card.create" if op["kind"]=="canvas"=>has(op,"content").then(||"a canvas has no content.".to_string()),
 "card.create"=>{
 let content=&op["content"];
 if !content["load"].is_object()||content.as_object().is_none_or(|m|m.len()!=1){Some(format!("{} In a batch that is content: {{load: {{path}}}}.",s(p,"inline")))}
 else{checks.push(json!({"at":at,"index":i,"fields":content["load"]}));None}
 }
 "card.content"=>Some("a card's content comes from its file. Edit the file it follows, relink it with card.linkTo, or use whiteboard_card action \"checkout\" to get an editable copy.".to_string()),
 "card.unlink"=>Some("agent cards always follow a file. Relink it with card.linkTo instead.".into()),
 "card.linkTo"=>{
 let mut fields=op.clone();
 if let Some(m)=fields.as_object_mut(){for key in ["op","card","takeover"]{m.shift_remove(key);}}
 checks.push(json!({"at":at,"index":i,"fields":fields,"link":true}));None
 }
 _=>None
 };
        if let Some(problem) = issue {
            checks.push(json!({"error":format!("{at}: {problem}")}));
            break;
        }
    }
    Ok(Value::Array(checks))
}
fn takeover(p: &Value) -> Value {
    let link = &p["link"];
    let author = &link["author"];
    if !yes(p, "active")
        || yes(p, "takeover")
        || link["status"] != "ok"
        || author["kind"] != "worker"
        || p["worker"] == author["id"]
    {
        return Value::Null;
    }
    json!(format!(
        "Card \"{}\" follows {}, which {} linked and still edits. Pass takeover: true to take it over (its buttons then tell you).",
        s(p, "card"),
        s(link, "path"),
        s(author, "name")
    ))
}
fn request(p: &Value) -> ResultValue {
    let args = &p["args"];
    let action = s(args, "action");
    let create = matches!(action, "init" | "create");
    if has(args, "present") && !create {
        return Err("present is only valid on create or init. Use action: \"present\" to present an existing card.".into());
    }
    let card = if create && !has(args, "card") {
        id("c")?
    } else {
        s(args, "card").to_owned()
    };
    if action == "show" {
        if yes(args, "grid") && !card.is_empty() {
            return Err("Choose a card or grid:true, not both.".into());
        }
        return Ok(if card.is_empty() {
            json!({"ops":[{"op":"show","selection":{"kind":"grid"}}],"extra":{"deepLink":p["floorLink"]}})
        } else {
            json!({"ops":[show(&card)],"extra":{"card":card,"shown":true}})
        });
    }
    if card.is_empty() {
        return Err("Give the card id. whiteboard_read lists cards.".into());
    }
    if action == "remove" {
        return Ok(json!({"ops":[{"op":"card.rm","card":card}],"extra":{"card":card}}));
    }
    if action == "checkout" && yes(p, "ssh") {
        return Err(
            "Checkout writes files on this machine; SSH workers edit cards with inline content."
                .into(),
        );
    }
    if action == "preview" && (yes(p, "ssh") || !yes(p, "local")) {
        return Err("App previews require a local worker or the local Orchestrator.".into());
    }
    Ok(json!({"card":card}))
}
fn show(card: &str) -> Value {
    json!({"op":"show","selection":{"kind":"card","id":card}})
}
fn create(p: &Value) -> ResultValue {
    let args = &p["args"];
    let card = s(p, "card");
    let source = &args["source"];
    let mut ops = vec![];
    let mut extra = json!({"card":card});
    let mut title = s(args, "title").trim();
    let new = args["action"] == "create";
    let ssh = yes(p, "ssh");
    let mut kind = "html";
    let mut load = Value::Null;
    if ssh {
        if source.is_object() {
            if ["path", "entry", "caption", "poster"]
                .iter()
                .any(|key| has(source, key))
            {
                return Err("SSH workers can use inline HTML, Markdown or canvas Whiteboard content; the office cannot read remote files.".into());
            }
            let given: Vec<_> = ["html", "markdown", "canvas"]
                .into_iter()
                .filter(|k| has(source, k))
                .collect();
            if given.is_empty() {
                return Err("source needs one of html, markdown or canvas, for example {\"markdown\": \"# Plan\\n...\"}.".into());
            }
            if given.len() > 1 {
                return Err(format!(
                    "source takes exactly one of html, markdown or canvas, not {}.",
                    given.join(" and ")
                ));
            }
            let key = given[0];
            for field in ["theme", "actions"] {
                if has(source, field) && key != "markdown" {
                    return Err(format!("{field} goes with markdown, not {key}."));
                }
            }
            if key == "canvas" {
                kind = "canvas"
            } else {
                load = source.clone()
            }
            if !has(args, "title") && key == "markdown" {
                title = s(p, "inferred")
            }
        }
        if new && (title.is_empty() || !source.is_object()) {
            return Err(
                "Create needs a nonempty title and a source: html, markdown or canvas.".into(),
            );
        }
        if !new && kind == "canvas" {
            return Err("Update takes html or markdown; canvas is only for create.".into());
        }
    } else if !new {
        if source.is_object() {
            return Err(if let Some(path) = p["linked"].as_str() {
                format!("Update changes the title only. Edit {path} to change the card's content.")
            } else {
                "Update changes the title only. Use action \"checkout\" to get an editable file for this card.".into()
            });
        }
        if !has(args, "title") {
            return Err(
                "Update needs a title. To change the content, edit the file the card follows."
                    .into(),
            );
        }
    } else if has(p, "file") {
        load = p["file"].clone();
        extra["path"] = load["path"].clone();
        if title.is_empty() {
            title = s(p, "inferred")
        }
        if title.is_empty() {
            return Err("Create needs a nonempty title.".into());
        }
    } else {
        if !source.is_object() {
            return Err(format!(
                "Create needs source: {{path}} for a file you wrote, or {{canvas: true}}. {}",
                s(p, "inline")
            ));
        }
        if ["html", "markdown", "actions"]
            .iter()
            .any(|key| has(source, key))
        {
            return Err(s(p, "inline").into());
        }
        let mut fields = source.clone();
        if let Some(m) = fields.as_object_mut() {
            m.shift_remove("canvas");
        }
        if !yes(source, "canvas") {
            return Ok(json!({"check":fields}));
        }
        if fields.as_object().is_some_and(|m| !m.is_empty()) {
            return Err("A canvas takes no path or render options.".into());
        }
        if title.is_empty() {
            return Err("A canvas needs a nonempty title.".into());
        }
        kind = "canvas"
    }
    if new {
        let mut op = json!({"op":"card.create","card":card,"title":title,"kind":kind});
        if load.is_object() {
            op["content"] = json!({"load":load})
        }
        ops.push(op)
    } else {
        if has(args, "title") {
            ops.push(json!({"op":"card.title","card":card,"title":title}))
        }
        if load.is_object() {
            ops.push(json!({"op":"card.content","card":card,"content":{"load":load}}))
        }
        if ops.is_empty() {
            return Err("Update needs a title or source.".into());
        }
    }
    if yes(args, "show") {
        ops.push(show(card));
        extra["shown"] = json!(true)
    }
    Ok(json!({"ops":ops,"extra":extra,"images":ssh||kind!="canvas"}))
}
fn present(p: &Value) -> ResultValue {
    let result = &p["result"];
    let name = s(p, "floorName");
    let text=match s(result,"status"){
 "sent"=>format!("Present: sent — placement: {}. This does not confirm app readiness or that the owner looked.",s(result,"placement")),
 "off"=>"Present: off — presenting is turned off in Settings → Subagents & visits (Workers can open cards beside you).".into(),
 "no_companion"=>format!("Present: no_companion — no owner web companion is open on floor \"{name}\"."),
 "suppressed" if result["scope"]=="card"=>"Present: suppressed — cooldown applied (this card was presented within the last 30 s).".into(),
 "suppressed"=>format!("Present: suppressed — cooldown applied (a card on \"{name}\" was presented within the last 10 s)."),
 "pending"=>"Present: pending — will present after the first good build completes.".into(),
 _=>return Err("Invalid presentation response".into())
 };
    Ok(json!(text))
}
fn init(p: &Value, orchestrator: &str) -> ResultValue {
    if yes(p, "ssh") {
        return Err("SSH workers can’t start template cards: the office writes and builds them on this machine. Send inline html or markdown instead.".into());
    }
    if yes(p, "building") && (p["worker"] != orchestrator || yes(p, "remote")) {
        return Err("External bots can’t start template cards.".into());
    }
    let args = &p["args"];
    let title = s(args, "title").trim();
    if title.is_empty() {
        return Err("Init needs a nonempty title.".into());
    }
    let show_ops = if yes(args, "show") {
        vec![show(s(args, "card"))]
    } else {
        vec![]
    };
    Ok(
        json!({"title":title,"markdown":args["template"]=="markdown","show":show_ops,"queue":yes(args,"present")&&yes(p,"canQueue")}),
    )
}
fn app(p: &Value) -> Value {
    let card = s(p, "card");
    let mut lines=vec![
 format!("Card: {card}. App folder: {}",s(p,"dir")),
 format!("Edit: {}",words(&p["files"],", ")),
 "Build: installing. Read AGENTS.md first. Saves rebuild the card. Run npm run check in the app folder and confirm App build: ok with whiteboard_read.".into(),
 format!("Playtest the private previewUrl from whiteboard_card {{ action: \"preview\", card: \"{card}\" }} at 1280, 640 and 360 px. Click inside for keyboard focus.")
 ];
    let mut data =
        json!({"ok":true,"card":card,"dir":p["dir"],"files":p["files"],"build":"installing"});
    if yes(p, "queue") {
        lines.push("Present: pending. The office will request presentation after the first good build. This does not confirm the card opened.".into());
        data["present"] = json!("pending")
    }
    if yes(p, "show") {
        data["shown"] = json!(true)
    }
    copy(&mut data, p, &["deepLink"]);
    explain(printable(&lines.join("\n")), data)
}
fn floor(p: &Value) -> ResultValue {
    if yes(p, "building") {
        return match num(p,"count"){
 0=>Err("No floor is open.".into()),
 1 if !has(p,"reference")=>Ok(json!("single")),
 _ if !has(p,"reference")=>Err("Name the floor whose Whiteboard to read or write: pass floor with an open floor’s id, name or path from office_floors.".into()),
 _=>Ok(json!("named"))
 };
    }
    if let Some(reference) = p["reference"].as_str() {
        let want = reference.trim();
        if want != s(p, "id")
            && want.to_lowercase() != s(p, "name").to_lowercase()
            && !yes(p, "samePath")
        {
            return Err("Floor workers can access only their own floor’s Whiteboard".into());
        }
    }
    Ok(json!("own"))
}
fn checkout(p: &Value) -> Value {
    let card = s(p, "card");
    let out = &p["out"];
    let path = s(out, "path");
    let rev = num(out, "rev");
    let mut data = json!({"ok":true,"card":card,"path":path});
    let line = if yes(out, "noop") {
        data["noop"] = json!(true);
        format!("Card {card} already follows {path}.")
    } else {
        format!("Done at revision {rev}. Card {card} now follows {path}.")
    };
    let mut lines = vec![line, "Edit that file to update the card.".into()];
    if rev != 0 {
        data["rev"] = json!(rev)
    }
    if !list(&out["notes"]).is_empty() {
        data["notes"] = out["notes"].clone();
        lines.push(words(&out["notes"], "\n"))
    }
    copy(&mut data, p, &["deepLink"]);
    explain(printable(&lines.join("\n")), data)
}
fn snapshot(p: &Value) -> Value {
    let tiles = num(p, "tiles");
    let meta = &p["metadata"];
    let current = if yes(meta, "current") {
        "current"
    } else {
        "card changed since snapshot"
    };
    let mut label = format!(
        "{tiles} image tile(s), {}×{}, revision {}, {}ms old; {current}",
        meta["width"], meta["height"], meta["rev"], meta["ageMs"]
    );
    if let Some(cap) = meta["capped"].get("capPx") {
        label.push_str(&format!("; cut off at {cap}px"))
    }
    json!(label)
}
fn acknowledge(p: &Value) -> Value {
    let extra = &p["extra"];
    let mut data = json!({"ok":true,"rev":p["rev"]});
    let mut text = format!("Done at revision {}.", p["rev"]);
    if !s(extra, "card").is_empty() {
        text.push_str(&format!(" Card: {}.", s(extra, "card")))
    }
    if !s(extra, "id").is_empty() {
        text.push_str(&format!(" Mark: {}.", s(extra, "id")))
    }
    if !yes(p, "removed") {
        copy(&mut data, p, &["deepLink"])
    }
    if let Some(m) = extra.as_object() {
        for (key, value) in m {
            data[key] = value.clone()
        }
    }
    explain(text, data)
}
fn file_note(p: &Value) -> Value {
    let mut lines = vec![format!(
        "File: {}. Edit it to update the card; the owner's views update in place.",
        s(p, "file")
    )];
    for m in list(&p["missing"]) {
        lines.push(format!(
            "Not collected: {} ({})",
            s(m, "ref"),
            s(m, "reason")
        ))
    }
    if p["status"] == "broken" {
        lines.push(format!("The link is broken: {}", s(p, "reason")))
    }
    json!(printable(&lines.join("\n")))
}
pub(super) fn call(op: &str, p: &Value, orchestrator: &str) -> ResultValue {
    match op {
        "floor" => floor(p),
        "checkout" => Ok(checkout(p)),
        "snapshot" => Ok(snapshot(p)),
        "ack" => Ok(acknowledge(p)),
        "fileNote" => Ok(file_note(p)),
        "state" => state(p),
        "mark" => mark(p),
        "request" => request(p),
        "validate" => validate(p),
        "takeover" => Ok(takeover(p)),
        "create" => create(p),
        "present" => present(p),
        "init" => init(p, orchestrator),
        "app" => Ok(app(p)),
        "html" => Ok(if yes(p, "enabled") && p["kind"] == "html" {
            json!(format!(
                "Standalone HTML files ({}) are refused while app cards are enabled. Use whiteboard_card with action \"init\" (template defaults to \"app\") to create a Vite + React + TypeScript app card instead, or link Markdown, image or video files.",
                s(p, "name")
            ))
        } else {
            Value::Null
        }),
        "read" => Ok(list(&p["returned"])
            .iter()
            .filter(|id| !yes(p, "png") || !list(&p["failed"]).contains(id))
            .cloned()
            .collect()),
        _ => Err("Unknown board tool".into()),
    }
}
