//! The browser receives only public card fields, a single-use channel and
//! URLs scoped to the pinned card. Never expose the containing directory.
use super::*;
use std::collections::HashMap;

fn page(p: &Value) -> Result<Value, String> {
    let nonce = preview::key()?;
    let plan = &p["plan"];
    let width = p["width"].as_u64().ok_or("Missing width")?;
    let height = p["height"].as_u64().ok_or("Missing height")?;
    let init = json!({"nonce":nonce,"width":width,"card":p["public"],"state":p["state"]})
        .to_string()
        .replace('<', "\\u003c");
    let (background, frame, stage) = if plan.is_object() {
        (
            "#141414",
            String::new(),
            format!(
                "width:{}px;height:{}px;transform:scale({});transform-origin:0 0;background-color:#141414;background-image:radial-gradient(rgba(255,255,255,.12) 1px,transparent 1.5px);background-size:24px 24px",
                plan["w"], plan["h"], plan["scale"]
            ),
        )
    } else {
        let entry = http::encode(text(p, "entry")?);
        let sandbox = text(p, "sandbox")?;
        (
            "#fff",
            format!(
                r#"<iframe id="wb-card" title="card" sandbox="{sandbox}" allow="" referrerpolicy="no-referrer" src="/c/{entry}#wb={nonce}"></iframe>"#
            ),
            format!("width:{width}px"),
        )
    };
    let html = include_str!("harness.html")
        .replace("{{BACKGROUND}}", background)
        .replace("{{STAGE}}", &stage)
        .replace("{{WIDTH}}", &width.to_string())
        .replace("{{HEIGHT}}", &height.to_string())
        .replace("{{CHANNEL}}", &p["channel"].to_string())
        .replace("{{FRAME}}", &frame)
        .replace("{{INIT}}", &init);
    Ok(json!({"nonce":nonce,"html":html}))
}
fn media(p: &Value) -> Value {
    let raw = &p["range"];
    if !pattern!(r"(?i)^(video|audio)/").is_match(p["mime"].as_str().unwrap_or_default()) {
        return raw.clone();
    }
    let start = match raw.as_str() {
        None | Some("") => 0,
        Some(line) => {
            let Some(n) = pattern!(r"(?i)^\s*bytes\s*=\s*(\d+)\s*-\s*$")
                .captures(line)
                .and_then(|m| m[1].parse::<u64>().ok())
                .filter(|n| *n < 1 << 53)
            else {
                return raw.clone();
            };
            n
        }
    };
    let length = p["chunkBytes"].as_u64().unwrap_or(1);
    json!(format!(
        "bytes={start}-{}",
        start.saturating_add(length).saturating_sub(1)
    ))
}
fn num(v: &Value, k: &str) -> f64 {
    v[k].as_f64().unwrap_or(0.)
}
fn list(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}
fn layout(p: &Value) -> Result<Value, String> {
    let canvas = p["canvas"] == true;
    let mut marks = vec![];
    let mut verdicts = vec![];
    let mut locations = HashMap::new();
    for pos in list(&p["positions"]) {
        locations.entry(text(pos, "id")?).or_insert(pos);
    }
    let pin = num(p, "pin");
    let (mut left, mut top, mut right, mut bottom) = (
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    );
    for kind in ["picture", "sticky", "thread"] {
        for (index, item) in list(&p[kind]).enumerate() {
            let id = text(item, "id")?;
            let anchor = &item["anchor"];
            let element = anchor["kind"] == "element";
            let mut point = &anchor["point"];
            let mut detached = !canvas && element && item["detached"] == true;
            if let Some(pos) = locations.get(id) {
                let found = &pos["point"];
                let missing = pos["detached"] == true || found.is_null();
                if element {
                    verdicts.push(json!({"id":id,"detached":missing}))
                }
                detached = missing || num(found, "x").abs() >= 1e7 || num(found, "y").abs() >= 1e7;
                if !detached {
                    point = found
                }
            }
            let b = &item["box"];
            let (dx, dy, w, h) = if kind == "thread" {
                (-pin / 2., -pin / 2., pin, pin)
            } else {
                (num(b, "x"), num(b, "y"), num(b, "w"), num(b, "h"))
            };
            let (x, y) = (num(point, "x") + dx, num(point, "y") + dy);
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + w);
            bottom = bottom.max(y + h);
            let mut m = json!({"id":id,"kind":kind,"x":x,"y":y,"w":w,"h":h,"detached":detached});
            match kind {
                "thread" => {
                    m["n"] = json!(index + 1);
                    m["resolved"] = item["resolved"].clone()
                }
                "picture" => m["src"] = json!(format!("/pic/{}", text(&item["file"], "hash")?)),
                _ => {
                    m["text"] = item["text"].clone();
                    let colors = &p["colors"];
                    let color = &colors[item["color"].as_str().unwrap_or_default()];
                    m["color"] = if color.is_null() {
                        colors["yellow"].clone()
                    } else {
                        color.clone()
                    };
                }
            }
            marks.push(m)
        }
    }
    if !canvas {
        return Ok(json!({"marks":marks,"verdicts":verdicts}));
    }
    if marks.is_empty() {
        return Ok(json!({"marks":[],"x":0,"y":0,"w":p["width"],"h":p["height"],"scale":1}));
    }
    let margin = num(p, "margin");
    let (x, y) = ((left - margin).floor(), (top - margin).floor());
    let (w, h) = ((right + margin - x).ceil(), (bottom + margin - y).ceil());
    for m in &mut marks {
        m["x"] = json!(num(m, "x") - x);
        m["y"] = json!(num(m, "y") - y)
    }
    Ok(json!({"marks":marks,"x":x,"y":y,"w":w,"h":h,"scale":(num(p,"maxWidth")/w).min(1.)}))
}
fn image(p: &Value) -> Result<Value, String> {
    let cap = &p["capture"];
    let mut meta = json!({"key":p["key"],"rev":p["rev"],"at":p["at"],"width":cap["width"],"height":cap["height"],"tileHeight":cap["tileHeight"],"marks":cap["marks"]});
    if cap["capped"].is_object() {
        meta["capped"] = cap["capped"].clone()
    }
    if cap["scale"].as_f64().is_some_and(|n| n != 1.) {
        meta["scale"] = cap["scale"].clone()
    }
    if num(&cap["origin"], "x") != 0. || num(&cap["origin"], "y") != 0. {
        meta["origin"] = cap["origin"].clone()
    }
    let mut live = HashMap::new();
    for item in list(&p["live"]) {
        live.entry(text(item, "id")?)
            .or_insert(item["detached"] == true);
    }
    let differ: Vec<_> = list(&cap["verdicts"])
        .filter(|v| {
            live.get(v["id"].as_str().unwrap_or_default())
                .is_some_and(|d| v["detached"] != *d)
        })
        .collect();
    Ok(json!({"meta":meta,"differ":differ}))
}
pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    Ok(match action {
        "page" => return page(p),
        "media" => media(p),
        "layout" => return layout(p),
        "image" => return image(p),
        "route" => {
            let path = text(p, "path")?;
            if path == "/" && p["top"] == true {
                json!({"page":true})
            } else if let Some(raw) = path.strip_prefix("/c/") {
                json!({"rel":preview::decode(raw).unwrap_or_else(||"\0".into())})
            } else if let Some(m) = pattern!("^/pic/([0-9a-f]{64})$").captures(path) {
                json!({"picture":&m[1]})
            } else {
                json!({})
            }
        }
        _ => return Err("Unknown render operation".into()),
    })
}
