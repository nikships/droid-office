use super::*;
use std::{fs, io::ErrorKind};
const MAIN_ERR: &str = "Cannot read remote-workers.json; remote identities were not reset";
const SIDE_ERR: &str = "Cannot read remote-grok-bots.json; Grok Bot webhooks were not reset";

fn read(file: &Path) -> Result<Option<V>, ()> {
    match fs::symlink_metadata(file) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Ok(st) if st.is_file() => {}
        _ => return Err(()),
    }
    let file = fs::File::open(file).map_err(|_| ())?;
    serde_json::from_reader(file).map(Some).map_err(|_| ())
}
fn string(v: &V, min: usize, max: usize) -> bool {
    v.as_str()
        .is_some_and(|s| (min..=max).contains(&s.encode_utf16().count()))
}
fn positive(v: &V) -> bool {
    v.as_u64()
        .is_some_and(|n| n > 0 && n <= 9_007_199_254_740_991)
}
fn hex(v: &V, len: usize) -> bool {
    let s = text(v);
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn image(v: &V) -> Option<V> {
    if !hex(&v["id"], 16)
        || !string(&v["name"], 1, 256)
        || !matches!(
            field(v, "mimeType"),
            "image/png" | "image/jpeg" | "image/gif" | "image/webp"
        )
        || !positive(&v["bytes"])
        || ["width", "height"]
            .iter()
            .any(|k| v.get(k).is_some_and(|n| !positive(n)))
        || v.get("cardId").is_some_and(|s| !string(s, 0, 64))
        || v.get("ref").is_some_and(|s| !string(s, 0, 256))
        || v.get("kind").is_some_and(|s| {
            !matches!(
                text(s),
                "attachment" | "content" | "picture" | "render" | "thread"
            )
        })
    {
        return None;
    }
    Some(select(
        v,
        &[
            "id", "name", "mimeType", "bytes", "width", "height", "cardId", "ref", "kind",
        ],
    ))
}
fn array(v: &V, max: usize, parse: fn(&V) -> Option<V>) -> Option<V> {
    let rows = v.as_array()?;
    if rows.len() > max {
        return None;
    }
    Some(V::Array(
        rows.iter().map(parse).collect::<Option<Vec<_>>>()?,
    ))
}
fn message(v: &V) -> Option<V> {
    if !v["id"].is_string()
        || !v["at"].is_number()
        || !string(&v["text"], 0, 24000)
        || v.get("floor").is_some_and(|f| !f.is_string())
    {
        return None;
    }
    let mut msg = select(v, &["id", "at", "text", "floor"]);
    if let Some(photos) = v.get("images") {
        msg["images"] = array(photos, 10, image)?
    }
    Some(msg)
}
fn key(v: &V) -> Option<V> {
    if !v["id"].is_string()
        || !string(&v["name"], 1, 60)
        || !hex(&v["token"], 64)
        || !v["createdAt"].is_number()
        || v.get("lastUsedAt").is_some_and(|t| !t.is_number())
    {
        return None;
    }
    Some(select(
        v,
        &["id", "name", "token", "createdAt", "lastUsedAt"],
    ))
}
fn bot(v: &V) -> Option<V> {
    if !string(&v["webhookUrl"], 1, 2000) || !string(&v["webhookToken"], 1, 1000) {
        return None;
    }
    Some(select(v, &["webhookUrl", "webhookToken"]))
}
fn record(v: &V) -> Option<V> {
    let mut worker = key(v)?;
    worker["inbox"] = array(&v["inbox"], 500, message)?;
    if let Some(keys) = v.get("keys") {
        worker["keys"] = array(keys, 10, key)?
    }
    if let Some(data) = v.get("grokBot") {
        worker["grokBot"] = bot(data)?
    }
    Some(worker)
}
pub(super) fn load(dir: &Path) -> Res<V> {
    let raw = read(&dir.join("remote-workers.json"))
        .map_err(|_| MAIN_ERR)?
        .unwrap_or_else(|| json!([]));
    let mut records = array(&raw, usize::MAX, record).ok_or(MAIN_ERR)?;
    let mut seen = HashSet::new();
    if rows(&records).iter().any(|w| !seen.insert(field(w, "id"))) {
        return Err(MAIN_ERR.into());
    }
    if let Some(side) = read(&dir.join("remote-grok-bots.json")).map_err(|_| SIDE_ERR)? {
        let side = side.as_object().ok_or(SIDE_ERR)?;
        if side.values().any(|v| bot(v).is_none()) {
            return Err(SIDE_ERR.into());
        }
        for w in records.as_array_mut().ok_or(MAIN_ERR)? {
            if w.get("grokBot").is_none()
                && let Some(v) = side.get(field(w, "id"))
            {
                w["grokBot"] = bot(v).ok_or(SIDE_ERR)?
            }
        }
    }
    Ok(records)
}
fn credentials(v: &V, existing: &V) -> Res<V> {
    let raw = field(v, "webhookUrl").trim();
    if raw.is_empty() {
        return Err("Enter the Grok Bot webhook URL".into());
    }
    if raw.encode_utf16().count() > 2000 {
        return Err("Webhook URL must be 2000 characters or fewer".into());
    }
    let url = url::Url::parse(raw).map_err(|_| "Enter a valid webhook URL (https://…)")?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(
            "Keep credentials out of the webhook URL; enter the bearer token below instead".into(),
        );
    }
    if url.scheme() != "https"
        && !(url.scheme() == "http"
            && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
    {
        return Err("Webhook URL must use https:// (http:// is allowed only on localhost)".into());
    }
    if url.as_str().len() > 2000 {
        return Err("Webhook URL must be 2000 characters or fewer".into());
    }
    let token = field(v, "webhookToken").trim();
    let token = if token.is_empty() {
        field(existing, "webhookToken")
    } else {
        token
    };
    if token.contains(['\r', '\n']) || token.encode_utf16().count() > 1000 {
        return Err("Invalid webhook bearer token".into());
    }
    if token.is_empty() {
        return Err("Enter the Grok Bot webhook bearer token".into());
    }
    Ok(json!({"webhookUrl":url.as_str(),"webhookToken":token}))
}
pub(super) fn call(workers: &mut Workers, action: &str, mut p: V) -> Res<V> {
    if matches!(action, "add" | "setGrokBot") && !p["grokBot"].is_null() {
        let mut existing = V::Null;
        if action == "setGrokBot" {
            let query = json!({"id":p["id"]});
            if workers.call("identity", query.clone())?["value"].is_null() {
                return Err("Remote worker was revoked".into());
            }
            existing = workers.call("webhook", query)?["value"].take();
        }
        p["grokBot"] = credentials(&p["grokBot"], &existing)?;
    }
    workers.call(action, p)
}
