//! Floor request policies independent of socket ownership and HTTP transport.
//! Only the caller knows which connection owns the host and which floor is live.
use super::*;

fn reject(status: u16, error: &str) -> Value {
    json!({"status":status,"error":error})
}

fn gate(p: &Value) -> Value {
    let method = p["method"].as_str().unwrap_or_default();
    let route = p["route"].as_str().unwrap_or_default();
    let denied = || reject(403, "Forbidden");
    let wrong = || reject(405, "Method not allowed");
    match route {
        "/api/chat/attachment" => {
            if p["floor"] != true {
                return reject(404, "No such floor");
            }
            if method == "GET" {
                return Value::Null;
            }
            if method != "POST" {
                return reject(405, "Use GET or POST");
            }
            if p["trusted"] != true {
                return denied();
            }
            let multipart = p["contentType"]
                .as_str()
                .is_some_and(|s| s.to_ascii_lowercase().starts_with("multipart/form-data;"));
            let limit = if multipart {
                p["batch"].as_u64().unwrap_or_default() + 16384
            } else {
                p["single"].as_u64().unwrap_or_default()
            };
            if p["size"].as_u64().is_some_and(|len| len > limit) {
                return reject(413, p["limitsText"].as_str().unwrap_or_default());
            }
            return json!({"limit":limit,"multipart":multipart});
        }
        "/api/term/file" => {
            if method != "GET" {
                return reject(405, "Use GET");
            }
            if !matches!(p["site"].as_str(), None | Some("" | "same-origin" | "none")) {
                return denied();
            }
        }
        "/api/term/paths" | "/api/term/path/open" => {
            if method != "POST" {
                return reject(405, "Use POST");
            }
            if p["trusted"] != true {
                return denied();
            }
        }
        "/api/term/drop" | "/api/prompt/image" => {
            if !(method == "POST" || route == "/api/prompt/image" && method == "DELETE") {
                return wrong();
            }
            if p["trusted"] != true {
                return denied();
            }
        }
        "/api/changes/file" => {
            if method != "GET" {
                return wrong();
            }
            if p["worker"] == ""
                || p["path"] == ""
                || !matches!(p["side"].as_str(), Some("old" | "new"))
            {
                return reject(400, "Bad request");
            }
            if p["floor"] != true {
                return reject(404, "No such floor");
            }
        }
        _ => return reject(404, "Not found"),
    }
    Value::Null
}
fn terminal(p: &Value) -> Value {
    let invalid = || reject(400, "Send 1 to 64 file paths.");
    let Some(paths) = p["paths"].as_array() else {
        return invalid();
    };
    if !(1..=64).contains(&paths.len())
        || paths
            .iter()
            .any(|s| !s.as_str().is_some_and(|s| s.encode_utf16().count() <= 4096))
    {
        return invalid();
    }
    let local = p["ownerPage"] == true && cfg!(target_os = "macos");
    if p["open"] == true {
        if paths.len() != 1 {
            return reject(400, "Send exactly one file path to open.");
        }
        if !local {
            return reject(
                403,
                "Host applications can be opened only from the office on its own Mac.",
            );
        }
    }
    json!({"local":local,"allowOutside":p["ownerPage"]==true,"cwdHint":if p["owner"]==true{p["cwdHint"].as_str()}else{None}})
}
pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    Ok(match action {
        "http.gate" => gate(p),
        "http.terminal" => terminal(p),
        "http.batch" => {
            let sizes = p["sizes"].as_array().ok_or("Missing file sizes")?;
            let max = p["max"].as_u64().ok_or("Missing count")?;
            let single = p["single"].as_u64().ok_or("Missing limit")?;
            let batch = p["batch"].as_u64().ok_or("Missing limit")?;
            let total = sizes.iter().try_fold(0u64, |sum, n| {
                sum.checked_add(n.as_u64().filter(|&n| n <= single)?)
            });
            json!((sizes.len() as u64) <= max && total.is_some_and(|n| n <= batch))
        }
        _ => return Err("Unknown floor HTTP policy".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_preview_is_same_origin_and_host_open_requires_owner_page() {
        for site in ["cross-site", "same-site"] {
            assert_eq!(
                gate(&json!({"route":"/api/term/file","method":"GET","site":site}))["status"],
                403
            );
        }
        assert_eq!(
            terminal(&json!({"open":true,"paths":["a"],"owner":true}))["status"],
            403
        );
        assert_eq!(
            terminal(&json!({"paths":["a"],"cwdHint":"file:///tmp"}))["cwdHint"],
            Value::Null
        );
        assert_eq!(
            terminal(&json!({"paths":["😀".repeat(2049)]}))["status"],
            400
        );
        assert_eq!(
            gate(&json!({"route":"/api/prompt/image","method":"DELETE"}))["status"],
            403
        );
    }
}
