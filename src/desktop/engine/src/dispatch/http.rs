//! Route the request in two phases. Public paths don't touch any credentials.
//! For mutations, authorize before asking the transport to buffer a bounded body.
use super::{clip, list, state, text};
use serde_json::{Value, json};
const PAIR: &str = "/api/mobile/pair";
const COMPANION_OFF: &str = "The web companion is turned off for other computers. Turn it on in ⚙️ Settings → Phone & web → Web companion on the office’s own machine.";
fn action(kind: &str) -> Value {
    json!({"kind":kind})
}
fn read(route: &str, limit: usize) -> Value {
    json!({"kind":"read","route":route,"limit":limit})
}
fn error(code: u16, reason: &str) -> Value {
    json!({"kind":"send","status":code,"body":{"error":reason}})
}
fn forbidden() -> Value {
    error(403, "Forbidden")
}
fn disabled() -> Value {
    json!({"kind":"send","status":403,"body":{"error":COMPANION_OFF,"companionOff":true}})
}
fn allow(allowed: &str, message: &str) -> Value {
    let mut reply = error(405, message);
    reply["headers"] = json!({"allow":allowed});
    reply
}

pub(super) fn floor_path(path: &str, method: &str) -> bool {
    matches!(
        path,
        "/api/chat/attachment"
            | "/api/term/drop"
            | "/api/term/paths"
            | "/api/term/path/open"
            | "/api/term/file"
            | "/api/prompt/image"
            | "/api/changes/file"
    ) || path.starts_with("/api/factory/")
        || path.starts_with("/api/whiteboard/")
        || (method == "GET"
            && (matches!(
                path,
                "/api/thread/image" | "/api/thread/files" | "/api/thread/file" | "/api/jira/ticket"
            ) || path.starts_with("/api/gh/")))
}

pub(super) fn route(p: &Value) -> Value {
    let path = text(&p["path"]);
    let method = text(&p["method"]);
    if p["guest"] == true {
        return error(404, "Not found");
    }
    if p.get("gate").is_none() {
        return match path {
            "/" | "/index.html" => json!({"kind":"redirect","location":"/dashboard"}),
            s if s.starts_with("/assets/") => json!({"kind":"static","cache":true}),
            s if s.starts_with("/themes/")
                || s.starts_with("/fonts/")
                || s == "/terminal/ghostty-vt.wasm" =>
            {
                json!({"kind":"static","cache":"revalidate"})
            }
            s if s.starts_with("/icons/")
                || matches!(
                    s,
                    "/favicon.svg" | "/factory-glyph.svg" | "/dashboard.webmanifest"
                ) =>
            {
                json!({"kind":"static","cache":false})
            }
            _ if text(&p["rawPath"]).starts_with("/whiteboard/c/") => {
                json!({"kind":"card","rest":&text(&p["rawPath"])["/whiteboard/c/".len()..]})
            }
            s if s == "/open" || s.starts_with("/open/") => {
                json!({"kind":"open","scheme":if p["tls"]==true||p["local"]!=true{"https"}else{"http"}})
            }
            "/dashboard" | "/dashboard/" | "/dashboard.html" => {
                json!({"kind":"dashboard","index":p["local"]==true && p["rebound"]!=true})
            }
            PAIR if method == "POST" => action("pairGate"),
            _ => action("gate"),
        };
    }
    let same = p["sameOrigin"] == true;
    if path == PAIR && method == "POST" {
        if p["rebound"] == true && p["tokenOk"] != true {
            return forbidden();
        }
        if p["allowed"] != true {
            return json!({"kind":"refuse","api":true});
        }
        if p["origin"] == true && !same {
            return forbidden();
        }
        return read("pair", 4096);
    }
    let gate = &p["gate"];
    if gate["rebound"] == true {
        return forbidden();
    }
    if gate["ok"] != true {
        return json!({"kind":"refuse","api":path.starts_with("/api/"),"unpaired":gate["unpaired"]==true});
    }
    if p["companion"] != true
        && p["ownPage"] != true
        && (gate["device"]["kind"] == "browser"
            || (path == "/api/mobile/hello" && p["client"] == "dashboard"))
    {
        return disabled();
    }
    if p["origin"] == true && !same {
        return forbidden();
    }
    let device = gate["device"].is_object();
    let own = same || (device && gate["header"] == true);
    let owner = !device && p["ownPage"] == true;
    let mut plan = match (path, method) {
        ("/api/health", _) => json!({"kind":"send","status":200,"body":{"ok":true}}),
        ("/api/host/update", "GET") => json!({"kind":"update","command":{"action":"status"}}),
        ("/api/host/update", "POST") => {
            if own {
                read("update", 1024)
            } else {
                forbidden()
            }
        }
        ("/api/host/update", _) => error(405, "Use GET or POST"),
        ("/api/mobile/hello", "GET") => action("hello"),
        ("/api/mobile/app-release", "GET") => action("release"),
        (PAIR, "DELETE") => {
            if !device {
                error(
                    400,
                    "Send the device token to unpair (Authorization: Bearer <token>)",
                )
            } else if !own {
                forbidden()
            } else {
                json!({"kind":"unpair","id":gate["device"]["id"]})
            }
        }
        (s, _)
            if matches!(
                s,
                "/api/mobile/pairing" | "/api/mobile/companion" | "/api/mobile/https"
            ) || s.starts_with("/api/mobile/devices/") =>
        {
            if !owner {
                error(
                    403,
                    "Pair devices from the office itself, on its own machine",
                )
            } else {
                match (s, method) {
                    ("/api/mobile/pairing", "GET") => action("pairing"),
                    ("/api/mobile/companion", "PUT") => read("companion", 1024),
                    ("/api/mobile/https", "PUT") => read("https", 1024),
                    (s, "DELETE") if s.starts_with("/api/mobile/devices/") => {
                        json!({"kind":"forget","id":&s["/api/mobile/devices/".len()..]})
                    }
                    _ => error(405, "Method not allowed"),
                }
            }
        }
        (s, _) if s == "/api/guest-links" || s.starts_with("/api/guest-links/") => {
            if !owner && method != "GET" && !own {
                forbidden()
            } else {
                json!({"kind":"guest","manage":if owner{"full"}else{"limited"}})
            }
        }
        ("/api/chat/profile", "GET") => action("profile"),
        ("/api/chat/profile", "PUT") => {
            if own {
                read("profile", 33 * 1024)
            } else {
                forbidden()
            }
        }
        ("/api/chat/profile", _) => error(405, "Use GET or PUT"),
        ("/api/remote-mcp", _) if !owner => error(
            403,
            "External workers are set up from the office itself, on its own computer",
        ),
        ("/api/remote-mcp", _) if p["remote"] != true => {
            json!({"kind":"send","status":200,"body":{"on":false,"status":"off","locked":"This office was started with DROID_OFFICE_REMOTE_MCP=off.","bots":[]}})
        }
        ("/api/remote-mcp", "GET") => action("remote"),
        ("/api/remote-mcp", "PUT") => read("switchRemote", 8192),
        ("/api/remote-mcp", "POST") => read("bot", 8192),
        ("/api/remote-mcp", _) => error(405, "Use GET, PUT or POST"),
        ("/api/status", "GET") => {
            if device || p["statusRequest"] != true {
                forbidden()
            } else {
                action("status")
            }
        }
        ("/api/voice/settings", "GET") => action("settings"),
        ("/api/voice/providers", "GET") => action("providers"),
        ("/api/voice/providers", _) => allow("GET", "Use GET"),
        (s, _)
            if matches!(
                s,
                "/api/voice/settings"
                    | "/api/voice/providers/add"
                    | "/api/voice/providers/test"
                    | "/api/voice/models/download"
            ) =>
        {
            let settings = s == "/api/voice/settings";
            if method != "POST" {
                allow(if settings { "GET, POST" } else { "POST" }, "Use POST")
            } else if !own {
                error(
                    403,
                    "Change voice settings from the companion or the office itself.",
                )
            } else {
                read(s, if settings { 768 * 1024 } else { 32 * 1024 })
            }
        }
        ("/api/hot-reload/client.js", "GET") => action("script"),
        ("/api/hot-reload", "GET") => action("reloadState"),
        ("/api/hot-reload", "POST") => {
            if same {
                read("reload", 4096)
            } else {
                error(403, "Use source hot reload from the office itself")
            }
        }
        ("/api/hot-reload", _) => allow("GET, POST", "GET or POST"),
        ("/api/hire/sessions", "GET") => sessions(p),
        ("/api/hire/sessions", _) => error(405, "Use GET"),
        ("/api/agents/droid/models", "GET") => action("models"),
        ("/api/agents/droid/commands", "GET") => {
            json!({"kind":"commands","hasWorker":p["query"]["worker"].is_string(),"worker":clip(text(&p["query"]["worker"]),32),"floor":clip(text(&p["query"]["floor"]),64)})
        }
        ("/api/image", "GET") => action("image"),
        _ if floor_path(path, method) => json!({"kind":"floor","own":own,"owner":owner}),
        _ => action("file"),
    };
    if device {
        plan["seen"] = gate["device"]["id"].clone();
    }
    plan
}

fn sessions(p: &Value) -> Value {
    let params = &p["query"];
    let Some(dir) = p["dir"].as_str() else {
        return error(404, "No such floor");
    };
    let scope = params["scope"].as_str().unwrap_or("floor");
    let number = |k: &str, d: u64| {
        params[k].as_str().map_or(Some(d), |s| {
            if s.trim().is_empty() {
                Some(0)
            } else {
                s.trim().parse::<u64>().ok()
            }
        })
    };
    let (Some(offset), Some(limit)) = (number("offset", 0), number("limit", 30)) else {
        return error(400, "Invalid scope or page");
    };
    if !matches!(scope, "floor" | "all")
        || offset > 9_007_199_254_740_991
        || !(1..=100).contains(&limit)
    {
        return error(400, "Invalid scope or page");
    }
    let cwd = if scope == "floor" {
        Some(dir)
    } else {
        params["cwd"].as_str().filter(|s| !s.is_empty())
    };
    let library = params["library"] == "1";
    let q = clip(text(&params["q"]), 200);
    json!({"kind":"sessions","dir":dir,"cwd":cwd,"library":library,"crew":library&&params["crew"]=="1","q":q,"limit":limit,"offset":offset,
        "recent":!library&&scope=="floor"&&q.is_empty()&&offset==0&&limit==2,"resolve":library||scope=="floor"})
}

pub(super) fn update(b: &Value) -> Value {
    match text(&b["action"]) {
        "check" => json!({"action":"check"}),
        "install" if (1..=100).contains(&text(&b["version"]).encode_utf16().count()) => {
            json!({"action":"install","version":b["version"]})
        }
        _ => Value::Null,
    }
}

pub(super) fn body(p: &Value) -> Value {
    let key = text(&p["route"]);
    let raw = p["raw"].as_str();
    let parsed = if key == "pair" && raw.is_some_and(|r| r.trim().is_empty()) {
        Some(json!({}))
    } else {
        raw.and_then(|r| serde_json::from_str::<Value>(r).ok())
    };
    let valid = parsed.is_some();
    let b = parsed.filter(Value::is_object).unwrap_or_else(|| json!({}));
    match key {
        "pair" if !valid => error(400, r#"Send JSON: {"device": "Pixel 10 Pro XL"}"#),
        "pair" if b["kind"] == "browser" && p["companion"] != true => disabled(),
        "pair" if b["kind"] == "browser" && p["sameOrigin"] != true => {
            error(403, "Pair this browser from the office’s own address.")
        }
        "pair" => json!({"kind":"pair","browser":b["kind"]=="browser","device":b["device"]}),
        "update" if !valid => error(400, "Send an update action as JSON."),
        "update" => {
            let command = update(&b);
            if command.is_null() {
                error(400, "Use check, or install with the offered version.")
            } else {
                json!({"kind":"update","command": command})
            }
        }
        "bot" | "switchRemote" if !valid => error(400, "Send JSON"),
        "bot" => bot(&b),
        "companion" | "https" | "switchRemote" if !b["on"].is_boolean() => {
            error(400, r#"Send JSON: {"on": true}"#)
        }
        "https" if p["httpsDisabled"] == true => error(
            403,
            "Tailscale HTTPS is disabled by DROID_OFFICE_TAILNET_HTTPS=off.",
        ),
        "companion" | "https" | "switchRemote" => json!({"kind":key,"on":b["on"]}),
        "profile" => state::profile(&b)
            .map(|data| json!({"kind":"saveProfile","data":data}))
            .unwrap_or_else(|| error(400, "Invalid chat profile. Check your name and picture.")),
        "reload" if !valid => error(400, "Send JSON with enabled or rebuild"),
        "reload" if b["enabled"].is_boolean() == (b["rebuild"] == true) => {
            error(400, "Choose enabled (boolean) or rebuild (true)")
        }
        "reload" => json!({"kind":"reload","enabled":b["enabled"].as_bool()}),
        s if s.starts_with("/api/voice/") && !valid => error(400, "Send a JSON object."),
        "/api/voice/settings" => json!({"kind":"voiceChange","data":b}),
        "/api/voice/providers/test" => json!({"kind":"voiceTest","data":b}),
        "/api/voice/providers/add" => {
            let description = text(&b["description"]).trim();
            if description.is_empty() || description.encode_utf16().count() > 1500 {
                error(
                    400,
                    "Describe the provider in up to 1,500 characters. Do not include credentials.",
                )
            } else {
                json!({"kind":"voiceSetup","description":description})
            }
        }
        "/api/voice/models/download" if list(&p["models"]).contains(&b["model"]) => {
            json!({"kind":"voiceSetup","model":b["model"],"description":""})
        }
        "/api/voice/models/download" => error(400, "Choose a supported local model."),
        _ => error(400, "Bad request"),
    }
}

fn bot(b: &Value) -> Value {
    let name = text(&b["name"]).trim();
    let id = text(&b["id"]);
    let valid = !name.is_empty() && name.encode_utf16().count() <= 60;
    let action = text(&b["action"]);
    let mut out = json!({"kind":"bot","action":action,"id":id,"name":name});
    match action {
        "test-webhook" | "rotate" | "revoke" if !id.is_empty() => return out,
        "add-key" if !id.is_empty() && valid => return out,
        "revoke-key" if !id.is_empty() && !text(&b["key"]).is_empty() => {
            out["key"] = b["key"].clone();
            return out;
        }
        "add" if valid => (),
        "set-grok-bot" if !id.is_empty() && b.get("grokBot").is_some() => (),
        _ => {
            return error(
                400,
                r#"Send {"action": "add", "name", "grokBot"?}, {"action": "set-grok-bot", "id", "grokBot"}, {"action": "test-webhook", "id"}, {"action": "rotate" | "revoke", "id"}, {"action": "add-key", "id", "name"} or {"action": "revoke-key", "id", "key"}"#,
            );
        }
    }
    if let Some(g) = b.get("grokBot") {
        if g.is_null() {
            if action == "add" {
                return error(
                    400,
                    "Omit grokBot or pass {webhookUrl, webhookToken} when adding a bot",
                );
            }
            out["grokBot"] = Value::Null;
        } else if g.is_object() {
            out["grokBot"] = json!({"webhookUrl":text(&g["webhookUrl"])});
            if g["webhookToken"].is_string() {
                out["grokBot"]["webhookToken"] = g["webhookToken"].clone();
            }
        } else {
            return error(409, "grokBot takes null or {webhookUrl, webhookToken}");
        }
    }
    out
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paired_device_cannot_manage_pairing_even_when_same_origin() {
        let mut p = json!({"path":"/api/mobile/pairing","gate":{"ok":true,"device":{"id":"p"},"header":true},"method":"GET","sameOrigin":true,"ownPage":true});
        assert_eq!(route(&p)["status"], 403);
        p["path"] = "/api/status".into();
        p["statusRequest"] = true.into();
        assert_eq!(route(&p)["status"], 403);
        p["path"] = "/api/host/update".into();
        p["method"] = "POST".into();
        assert_eq!(route(&p)["route"], "update");
        p["sameOrigin"] = false.into();
        p["origin"] = true.into();
        assert_eq!(route(&p)["status"], 403);
    }
    #[test]
    fn browser_pairing_rechecks_companion_and_origin_after_upload() {
        let mut p = json!({"route":"pair","raw":"{\"kind\":\"browser\"}"});
        assert_eq!(body(&p)["body"]["companionOff"], true);
        p["companion"] = true.into();
        assert_eq!(body(&p)["status"], 403);
        p["sameOrigin"] = true.into();
        assert_eq!(body(&p)["browser"], true);
    }
    #[test]
    fn update_actions_and_grok_fields_are_allowlisted() {
        assert_eq!(
            update(&json!({"action":"install","version":"x","url":"ignored"})),
            json!({"action":"install","version":"x"})
        );
        assert!(update(&json!({"action":"status"})).is_null());
        assert_eq!(
            bot(&json!({"action":"add","name":"Bob","grokBot":null}))["status"],
            400
        );
    }
}
