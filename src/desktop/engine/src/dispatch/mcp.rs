//! Stateless transport policy and local MCP configuration. The host holds
//! live request streams and callbacks, and performs any required peer probe.
use super::text;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Write},
    path::Path,
};
use url::Url;

const TOKEN: &str = "Bearer ${DROID_OFFICE_HOOK_TOKEN}";
const WORKER: &str = "x-droid-office-worker-id";
const WORKER_VAR: &str = "${DROID_OFFICE_WORKER_ID}";
const OFFICE: &str = "x-droid-office-url";
const OFFICE_VAR: &str = "${DROID_OFFICE_HOOK_URL}";

pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    Ok(match action {
        "config" => config(p),
        "origin" => origin(p).into(),
        "local" => json!(local(text(p)).map(|u| u.origin().ascii_serialization())),
        "tailnet" => {
            let owner = text(&p["owner"]);
            let login = text(&p["login"]).trim();
            json!(
                p["funnel"] != true
                    && (login.is_empty()
                        || owner.is_empty()
                        || login.to_lowercase() == owner.to_lowercase())
            )
        }
        "json" => json!(json_only(p)),
        "unauthorized" => unauthorized(p),
        "identity" => identity(p),
        "telemetry" => telemetry(p),
        "load" => load(Path::new(text(p))),
        "save" => {
            let _ = write_file(Path::new(text(&p["file"])), &p["state"]);
            Value::Null
        }
        "removeRoutes" => remove_routes(p),
        _ => return Err("Unknown MCP operation".into()),
    })
}

fn local(value: &str) -> Option<Url> {
    Url::parse(value).ok().filter(|u| {
        u.scheme() == "http"
            && u.host_str() == Some("127.0.0.1")
            && u.port().is_some()
            && u.username().is_empty()
            && u.password().is_none()
    })
}

fn json_only(p: &Value) -> bool {
    if p["method"] != "POST" {
        return false;
    }
    let mut any = false;
    let mut json = false;
    for entry in text(&p["accept"]).split(',') {
        let ty = entry
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        match ty.as_str() {
            "" => continue,
            "text/event-stream" => return false,
            "application/json" | "application/*" | "*/*" => json = true,
            _ => (),
        }
        any = true;
    }
    !any || json
}

fn origin(p: &Value) -> String {
    let hostname = text(&p["hostname"]);
    let host = text(&p["host"]).trim().to_ascii_lowercase();
    let port = p["port"].as_u64().or_else(|| {
        host.strip_prefix(&format!("{}:", hostname.to_ascii_lowercase()))?
            .parse()
            .ok()
    });
    match port.filter(|v| *v != 443 && (1..=65535).contains(v)) {
        Some(n) => format!("https://{hostname}:{n}"),
        None => format!("https://{hostname}"),
    }
}
fn unauthorized(p: &Value) -> Value {
    let id = !text(&p["id"]).is_empty();
    let code = if p["bearer"] != true {
        "missing_token"
    } else if !id && p["local"] == true {
        "missing_worker_id"
    } else if p["on"] != true {
        "office_mcp_off"
    } else if id && p["known"] != true {
        "unknown_worker_id"
    } else {
        "bad_token"
    };
    let hint = match code {
        "missing_token" | "bad_token" => {
            "Send this worker’s active credential as Authorization: Bearer <token>."
        }
        "office_mcp_off" => "Ask the owner to enable Office MCP in Settings.",
        _ => {
            "Send an active worker id in x-droid-office-worker-id; ask the owner to check the worker credential."
        }
    };
    json!({"error":p["error"],"code":code,"hint":hint})
}
fn identity(p: &Value) -> Value {
    if p["on"] != true || p["bearer"] != true {
        return Value::Null;
    }
    let sent = text(&p["sent"]);
    let remote = p["remote"] == true;
    let id = if remote { text(&p["resolved"]) } else { sent };
    if id.is_empty() || (!sent.is_empty() && sent != id) {
        return Value::Null;
    }
    let role = if remote {
        "bot"
    } else if id == "orchestrator" && p["orchestrator"] == true {
        "orchestrator"
    } else {
        "floor"
    };
    json!({"id":id,"role":role})
}
fn telemetry(p: &Value) -> Value {
    let mut out = json!({"method":p["method"],"remote":p["remote"]==true,"status":p["status"],"durationMs":p["durationMs"]});
    let body = &p["body"];
    if body["method"].is_string() {
        out["method"] = body["method"].clone();
    }
    if out["method"] == "tools/call" && body["params"]["name"].is_string() {
        out["tool"] = body["params"]["name"].clone();
    }
    if let Some(code) = p["error"]
        .get("code")
        .filter(|v| !v.is_null())
        .or_else(|| p["error"]["error"].get("code"))
    {
        out["code"] = code.clone();
    }
    // Local agent traffic may include prompt text even before authentication.
    if p["session"] != true
        && (p["caller"] == true || p["remote"] == true)
        && p.get("body").is_some()
    {
        out["body"] = body.clone();
    }
    out
}
fn load(file: &Path) -> Value {
    let raw: Value = fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let mut out = json!({"on":raw["on"]!=false});
    for key in ["backendPort", "httpsPort"] {
        if raw[key].as_u64().is_some_and(|n| (1..=65535).contains(&n)) {
            out[key] = raw[key].clone();
        }
    }
    out
}
fn remove_routes(p: &Value) -> Value {
    let ports = [&p["livePort"], &p["saved"]["httpsPort"]];
    let targets = [&p["backend"], &p["saved"]["backendPort"]];
    json!(
        super::list(&p["routes"])
            .iter()
            .filter(|r| r["port"].is_number()
                && ports.contains(&&r["port"])
                && targets
                    .iter()
                    .filter_map(|v| v.as_u64())
                    .any(|n| r["proxy"] == format!("http://127.0.0.1:{n}")))
            .map(|r| &r["port"])
            .collect::<Vec<_>>()
    )
}

fn write_file(path: &Path, value: &Value) -> io::Result<()> {
    let dir = path
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer_pretty(&mut tmp, value)?;
    tmp.write_all(b"\n")?;
    tmp.persist(path)?;
    Ok(())
}

// Re-read the profile after probing. A different office or the user may have
// changed it during the await. Never replace their connection or other servers.
fn config(p: &Value) -> Value {
    let name = text(&p["file"]);
    let file = Path::new(name);
    let on = p["on"] == true;
    let mut current = match fs::read(file) {
        Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
            Ok(v) if v.is_object() && v.get("mcpServers").is_none_or(Value::is_object) => v,
            Ok(_) => {
                return json!({"error":format!("Office MCP left {name} unchanged: expected an MCP configuration object.")});
            }
            Err(_) => {
                return json!({"error":format!("Office MCP could not read {name}; it was left unchanged.")});
            }
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if on {
                json!({})
            } else {
                return json!({});
            }
        }
        Err(_) => {
            return json!({"error":format!("Office MCP could not read {name}; it was left unchanged.")});
        }
    };
    let Some(mut hook) = local(text(&p["hookUrl"])) else {
        return json!({"error":"Office MCP requires a loopback hook URL."});
    };
    hook.set_path("/office/mcp");
    hook.set_query(None);
    hook.set_fragment(None);
    let next = json!({"type":"http","url":hook.as_str(),"oauth":false,"headers":{"Authorization":TOKEN,(WORKER):WORKER_VAR,(OFFICE):OFFICE_VAR}});
    if let Some(existing) = current["mcpServers"].get("droid-office") {
        if existing["type"] != "http"
            || existing["headers"]["Authorization"] != TOKEN
            || existing["headers"][WORKER] != WORKER_VAR
        {
            return json!({"error":format!("Office MCP left the existing droid-office entry in {name} unchanged because it was not written by the office.")});
        }
        if on && *existing == next {
            return json!({});
        }
        if let Some(peer) = existing["url"].as_str().filter(|u| *u != hook.as_str()) {
            if !on {
                return json!({});
            }
            if existing["headers"][OFFICE] == OFFICE_VAR && local(peer).is_some() {
                if p.get("probed").is_none() {
                    return json!({"peer":peer});
                }
                if p["probed"] != peer || p["alive"] == true {
                    return json!({});
                }
            }
        }
    } else if !on {
        return json!({});
    }
    if on {
        current["mcpServers"]["droid-office"] = next;
    } else if let Some(map) = current["mcpServers"].as_object_mut() {
        map.shift_remove("droid-office");
    }
    if write_file(file, &current).is_err() {
        return json!({"error":format!("Office MCP could not update {name}. Check that its folder is writable.")});
    }
    json!({})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn negotiated_transport_and_identity_are_independent() {
        assert!(!json_only(
            &json!({"method":"POST","accept":"application/json, TEXT/event-stream; q=1"})
        ));
        assert!(json_only(
            &json!({"method":"POST","accept":"Application/*"})
        ));
        assert!(
            identity(&json!({"on":true,"bearer":true,"remote":true,"resolved":"a","sent":"b"}))
                .is_null()
        );
        assert!(local("http://127.0.0.1:4611@outside:4611/").is_none());
    }
    #[test]
    fn probe_never_clobbers_a_new_server() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = json!({"file":dir.path().join("mcp.json"),"on":true,"hookUrl":"http://127.0.0.1:11000"});
        assert_eq!(config(&p), json!({}));
        p["hookUrl"] = "http://127.0.0.1:22000".into();
        let peer = config(&p)["peer"].clone();
        let mut other = p.clone();
        other["hookUrl"] = "http://127.0.0.1:33000".into();
        other["probed"] = peer.clone();
        config(&other);
        p["probed"] = peer;
        config(&p);
        p.as_object_mut().unwrap().shift_remove("probed");
        assert_eq!(config(&p)["peer"], "http://127.0.0.1:33000/office/mcp");
    }
    #[test]
    fn session_and_unattributed_local_bodies_are_omitted() {
        let mut p = json!({"body":{"method":"tools/call","params":{"name":"test","arguments":"sensitive"}}});
        assert!(telemetry(&p).get("body").is_none());
        p["caller"] = true.into();
        p["session"] = true.into();
        assert!(telemetry(&p).get("body").is_none());
        assert_eq!(telemetry(&p)["tool"], "test");
    }
}
