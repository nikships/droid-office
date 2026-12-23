use super::*;
use std::sync::LazyLock;
static ASK: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"^ask:([a-z0-9-]+):(.+):([0-9a-f]{12}|permission|terminal)$").unwrap()
});
const MISSING: &str =
    "No question with that id is waiting on you. questions_list shows the open ones.";
const CHANGED: &str = "The question changed or was already answered, so nothing was sent.";
fn route(p: &Value) -> Value {
    let args = &p["args"];
    if has(args, "optionId") && has(args, "optionIds") {
        return json!("Give optionId for one option or optionIds for a multi-select, not both.");
    }
    if !has(args, "optionId") && !has(args, "optionIds") && !has(args, "text") {
        return json!("Give optionId, optionIds or text.");
    }
    let id = s(args, "questionId");
    if id.starts_with("team:")
        && !id.contains(',')
        && let Some(cursor) = waits::parse_cursor(&json!({"value":id}))
    {
        return json!({"floor":cursor[0][0],"seq":cursor[0][1]});
    }
    let Some(m) = ASK.captures(id) else {
        return json!(MISSING);
    };
    json!({"floor":&m[1],"worker":&m[2]})
}
fn unknown(id: &str) -> Value {
    json!(format!("{id} is not one of this question's options."))
}
fn team_answer(p: &Value) -> Value {
    let args = &p["args"];
    let asked = &p["asked"];
    if !asked.is_object() {
        return json!(
            "That question is no longer open: it was answered, or the subagent moved on. questions_list shows what is."
        );
    }
    if has(args, "optionIds") {
        return json!("A team question takes one optionId or text.");
    }
    let mut lines = vec![];
    if let Some(id) = args["optionId"].as_str() {
        let option = id
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|n| n.is_finite() && n.fract() == 0.0 && *n >= 1.)
            .and_then(|n| rows(&asked["options"]).get(n as usize - 1))
            .map(text)
            .filter(|s| !s.is_empty());
        let Some(option) = option else {
            return unknown(id);
        };
        lines.push(option)
    }
    if !s(args, "text").is_empty() {
        lines.push(s(args, "text"))
    }
    json!({"action":"send","worker":asked["worker"],"text":lines.join("\n\n")})
}
fn terminal_answer(p: &Value) -> Value {
    let args = &p["args"];
    let now = &p["now"];
    if !yes(p, "authorized") {
        return json!(MISSING);
    }
    if now["kind"] == "permission" {
        return json!(
            now["why"]
                .as_str()
                .unwrap_or("Only the person at its desk can answer a permission prompt.")
        );
    }
    if !yes(now, "answerable") || now["id"] != args["questionId"] {
        return json!(format!("{CHANGED} questions_list shows the current one."));
    }
    if has(args, "optionId") && has(args, "text") {
        return json!(
            "A terminal question takes optionId or text, not both: text alone types your own answer, and a multi-select takes optionIds with text."
        );
    }
    let shown = &p["shown"];
    if !shown.is_object()
        || waits::menu_hash(shown) != s(args, "questionId").rsplit(':').next().unwrap_or_default()
    {
        return json!(CHANGED);
    }
    let option = |id: &str| {
        let n = id.parse::<u64>().ok()?;
        (id.bytes().all(|b| b.is_ascii_digit())
            && rows(&shown["choices"]).iter().any(|c| c["number"] == n))
        .then_some(n)
    };
    if let Some(id) = args["optionId"].as_str() {
        return option(id)
            .map(|n| json!({"choice":n}))
            .unwrap_or_else(|| unknown(id));
    }
    let mut reply = json!({});
    if has(args, "optionIds") {
        let mut choices = vec![];
        for id in rows(&args["optionIds"]).iter().map(text) {
            let Some(n) = option(id) else {
                return unknown(id);
            };
            choices.push(n)
        }
        reply["choices"] = json!(choices)
    }
    copy(&mut reply, args, &["text"]);
    reply
}
fn terminal(p: &Value) -> Value {
    let worker = s(p, "worker");
    let floor = s(p, "floor");
    let who = s(p, "name");
    let desk = format!("Someone has to answer it at {who}'s desk: tell whoever asked you.");
    let mut out = json!({"worker":worker,"name":who,"floor":floor,"kind":"terminal","options":[],"multiSelect":false,"takesText":false,"answerable":false});
    copy(&mut out, p, &["desk", "at"]);
    let menu = &p["menu"];
    if p["ask"] == "permission" {
        out["kind"] = json!("permission");
        out["id"] = json!(format!("ask:{floor}:{worker}:permission"));
        out["question"] = p["permission"].clone();
        out["why"] = json!(format!("A permission prompt. {desk}"));
    } else if !menu.is_object() {
        out["id"] = json!(format!("ask:{floor}:{worker}:terminal"));
        out["question"] = json!(
            p["activity"]
                .as_str()
                .unwrap_or("Waiting for input in its terminal")
        );
        out["why"] = json!(if p["ask"] == "question" {
            format!("Its menu is not on screen yet: list questions again in a moment. {desk}")
        } else {
            desk
        });
    } else {
        let shown = &p["shown"];
        let hash = waits::menu_hash(menu);
        out["id"] = json!(format!("ask:{floor}:{worker}:{}", text(&hash)));
        let mut question = s(shown, "question").to_owned();
        if menu["review"].is_array() {
            question.push('\n');
            question.push_str(&join(&menu["review"], "\n"))
        }
        out["question"] = json!(question);
        out["options"] = rows(&shown["choices"])
            .iter()
            .map(|c| {
                let mut result = json!({"id":c["number"].to_string(),"label":c["label"]});
                if !s(c, "description").is_empty() {
                    copy(&mut result, c, &["description"])
                }
                copy(&mut result, c, &["selected"]);
                result
            })
            .collect();
        out["multiSelect"] = json!(yes(menu, "multiSelect"));
        out["takesText"] = json!(yes(p, "takesText"));
        out["answerable"] = json!(true);
    }
    out
}
fn team(p: &Value) -> Value {
    let mut q = json!({"id":format!("team:{}:{}",s(p,"floor"),p["seq"]),"kind":"team","question":s(p,"text"),"multiSelect":false,"takesText":true,"answerable":true});
    copy(&mut q, p, &["worker", "name", "floor", "desk", "at"]);
    q["options"] = rows(&p["options"])
        .iter()
        .enumerate()
        .map(|(i, o)| json!({"id":(i+1).to_string(),"label":o}))
        .collect();
    q
}
fn describe(q: &Value) -> Value {
    let at = if has(q, "at") {
        format!(", {}", s(q, "at"))
    } else {
        String::new()
    };
    let mut lines = vec![format!(
        "[{}] {} ({}{at}): {}",
        s(q, "id"),
        s(q, "name"),
        s(q, "kind"),
        s(q, "question")
    )];
    for o in rows(&q["options"]) {
        let mut line = format!("  {}. {}", s(o, "id"), s(o, "label"));
        if has(o, "description") {
            line.push_str(&format!(" ({})", s(o, "description")))
        }
        if yes(o, "selected") {
            line.push_str(" [selected]")
        }
        lines.push(line)
    }
    if !yes(q, "answerable") {
        lines.push(format!("  Not answerable here: {}", s(q, "why")))
    }
    json!(lines.join("\n"))
}
pub(super) fn call(op: &str, p: &Value) -> Result<Value, String> {
    Ok(match op {
        "route" => route(p),
        "teamAnswer" => team_answer(p),
        "terminalAnswer" => terminal_answer(p),
        "terminal" => terminal(p),
        "team" => team(p),
        "text" => describe(p),
        _ => return Err("Unknown question action".into()),
    })
}
