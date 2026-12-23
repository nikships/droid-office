//! Validate exported content before publishing it, then recheck the pinned
//! card revision before a checkout may replace the live link.
use super::*;
use std::path::Path;

pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    Ok(match action {
        "existing" => {
            let link = &p["link"];
            let mine = link["author"]["kind"] == "worker"
                && p["actor"]["kind"] == "worker"
                && p["actor"]["id"] == link["author"]["id"];
            if link["status"] == "ok" && (mine || p["inside"] == true) {
                json!({"ok":true,"path":link["path"],"noop":true,"notes":[]})
            } else {
                Value::Null
            }
        }
        "validate" => {
            let kept = list(&p["kept"]).iter().map(s).collect::<HashSet<_>>();
            let dropped = list(&p["files"])
                .iter()
                .map(s)
                .filter(|rel| !kept.contains(rel))
                .collect::<Vec<_>>();
            if dropped.is_empty() {
                return Ok(Value::Null);
            }
            let names = dropped[..dropped.len().min(20)].join(", ");
            let omitted = if dropped.len() > 20 { ", …" } else { "" };
            json!(format!(
                "Checkout would drop files a folder card can't follow ({names}{omitted}). The card is unchanged."
            ))
        }
        "link" => {
            let id = s(&p["card"]);
            if p["current"] != p["pinned"] {
                return Ok(
                    json!({"error":format!("Card \"{id}\" changed while it was being exported. Read it and check it out again.")}),
                );
            }
            let dest = Path::new(s(&p["dest"]));
            let target = s(&p["target"]);
            let path = if target.is_empty() {
                dest.to_owned()
            } else {
                dest.join(target)
            };
            let mut op = json!({"op":"card.linkTo","card":id,"path":path});
            if p["dir"] == true {
                op["dir"] = json!(true);
                op["entry"] = p["entry"].clone();
            }
            let render = &p["render"];
            for name in ["caption", "theme"] {
                if render[name].is_string() {
                    op[name] = render[name].clone();
                }
            }
            if let Some(poster) = render["poster"].as_str() {
                op["poster"] = json!(dest.join(poster));
            }
            json!({"op":op,"target":path})
        }
        _ => return Err(format!("Unknown checkout action {action}")),
    })
}
