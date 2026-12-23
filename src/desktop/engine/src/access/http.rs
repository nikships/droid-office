//! HTTP transport supplies decoded paths, method and current floor/worker
//! facts. Only an explicit route and a matching capability can reach a handler.
use super::{policy::Policy, *};

const OWNER_ONLY: &str = "Share links are created, and sharing is turned on, only from the office itself on its own computer.";
const NOT_FOUND: &str = "Not found";
fn refuse(status: u16, message: &str) -> Value {
    json!({"route":"error","status":status,"error":message})
}
fn missing() -> Value {
    refuse(404, NOT_FOUND)
}
fn no_worker() -> Value {
    refuse(404, "No such worker")
}
fn no_floor() -> Value {
    refuse(404, "No such floor")
}

#[derive(Clone, Copy, PartialEq)]
enum Target {
    Worker,
    Optional,
    Floor,
    Chat,
    Hello,
    Models,
    Commands,
}
struct Route {
    target: Target,
    read: &'static [&'static str],
    write: &'static [&'static str],
}
fn route(path: &str) -> Option<Route> {
    use Target::*;
    let route = match path {
        "/api/guest/hello" => Route {
            target: Hello,
            read: &["GET"],
            write: &[],
        },
        "/api/chat/attachment" => Route {
            target: Chat,
            read: &["GET", "POST"],
            write: &[],
        },
        "/api/agents/droid/models" => Route {
            target: Models,
            read: &[],
            write: &["GET"],
        },
        "/api/agents/droid/commands" => Route {
            target: Commands,
            read: &[],
            write: &["GET"],
        },
        "/api/thread/image" | "/api/changes/file" => Route {
            target: Worker,
            read: &["GET"],
            write: &[],
        },
        "/api/thread/file" | "/api/thread/files" => Route {
            target: Worker,
            read: &[],
            write: &["GET"],
        },
        "/api/prompt/image" => Route {
            target: Optional,
            read: &[],
            write: &["POST", "DELETE"],
        },
        "/api/whiteboard/file"
        | "/api/whiteboard/render"
        | "/api/whiteboard/render/status"
        | "/api/gh/pull"
        | "/api/gh/issue"
        | "/api/gh/pull/diff" => Route {
            target: Floor,
            read: &["GET"],
            write: &[],
        },
        "/api/whiteboard/blob" => Route {
            target: Floor,
            read: &[],
            write: &["POST"],
        },
        "/api/gh/labels" => Route {
            target: Floor,
            read: &[],
            write: &["GET"],
        },
        _ => return None,
    };
    Some(route)
}
fn classify(p: &Value) -> Value {
    let path = text(p, "path");
    let method = text(p, "method");
    if text(p, "raw").starts_with("/whiteboard/c/") {
        return json!({"route":"card"});
    }
    if matches!(path, "/dashboard" | "/dashboard/" | "/dashboard.html") {
        return json!({"route":"dashboard"});
    }
    if ["/assets/", "/themes/", "/icons/", "/fonts/"]
        .iter()
        .any(|prefix| path.starts_with(prefix))
        || matches!(
            path,
            "/favicon.svg" | "/factory-glyph.svg" | "/dashboard.webmanifest"
        )
    {
        if !matches!(method, "GET" | "HEAD") {
            return refuse(405, "Use GET");
        }
        let cache = if path.starts_with("/themes/") {
            json!("revalidate")
        } else {
            json!(path.starts_with("/assets/"))
        };
        return json!({"route":"asset","cache":cache});
    }
    if route(path).is_some() {
        json!({"route":"authenticate","query":method=="GET"})
    } else {
        missing()
    }
}
fn card(p: &Value) -> bool {
    let id = text(p, "floor");
    if let Some(grant) = p.get("grant") {
        return p["open"] == true && Policy::new(grant, &Value::Null).floor(id);
    }
    p["links"].as_array().is_some_and(|links| {
        links
            .iter()
            .any(|l| l["status"] == "active" && Policy::new(l, &Value::Null).floor(id))
    })
}
fn authorize(p: &Value) -> Value {
    use Target::*;
    let path = text(p, "path");
    let method = text(p, "method");
    let Some(rule) = route(path) else {
        return missing();
    };
    let g = Policy::new(&p["grant"], &p["world"]);
    if !(rule.read.contains(&method) || g.write && rule.write.contains(&method)) {
        return if rule.target == Hello {
            refuse(405, "Use GET")
        } else {
            missing()
        };
    }
    let floor = text(p, "floor");
    let worker = text(p, "worker");
    let repo = text(p, "repo");
    let has_worker = p["worker"].is_string();
    let has_floor = p["floor"].is_string();
    let mission = worker == "orchestrator";
    let worker_ok = || {
        if mission {
            g.office()
        } else {
            g.floor_of(worker)
                .is_some_and(|id| g.open(id) && g.sees(worker, Some(id), &Value::Null))
        }
    };
    let floor_ok = |id: &str| g.open(id) && g.lists(id);
    match rule.target {
        Hello => return json!({"route":"hello"}),
        Chat => {
            return if g.chat(floor) {
                json!({"route":"chat","mutation":method=="POST"})
            } else {
                missing()
            };
        }
        Models => return json!({"route":"models"}),
        Commands if has_worker => {
            return if worker_ok() {
                json!({"route":"workerCommands"})
            } else {
                no_worker()
            };
        }
        Commands => {
            return if g.floor(floor) && g.open(floor) {
                json!({"route":"floorCommands"})
            } else {
                no_floor()
            };
        }
        _ => (),
    }
    let floor_only = path == "/api/thread/files" && !has_worker;
    if (rule.target == Worker && !floor_only || rule.target == Optional && has_worker)
        && !worker_ok()
    {
        return no_worker();
    }
    if (rule.target == Floor || floor_only) && g.single() {
        return missing();
    }
    if has_floor && !floor_ok(floor) {
        return no_floor();
    }
    if !repo.is_empty() && !floor_ok(repo) {
        return no_worker();
    }
    if rule.target != Floor
        && !mission
        && !worker.is_empty()
        && has_floor
        && g.floor_of(worker) != Some(floor)
    {
        return no_worker();
    }
    if (rule.target == Floor || floor_only || rule.target == Optional && !mission) && !has_floor {
        return no_floor();
    }
    let mut result = json!({"route":"floor","mutation":method!="GET"});
    if method != "GET" {
        let (action, detail) = match path {
            "/api/prompt/image" if method == "DELETE" => {
                ("upload", "Removed a picture from a prompt".into())
            }
            "/api/prompt/image" => (
                "upload",
                format!(
                    "Picture for a prompt: {}",
                    p["name"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or("untitled")
                ),
            ),
            "/api/whiteboard/blob" => ("whiteboard", "File added to the Whiteboard".into()),
            _ => return missing(),
        };
        result["audit"] = json!({"action":action,"detail":detail});
    }
    result
}

fn owner(p: &Value) -> Value {
    let path = text(p, "path");
    let method = text(p, "method");
    let full = p["manage"] == "full";
    if path == "/api/guest-links/audit" {
        return if method == "GET" {
            json!({"route":"audit"})
        } else {
            refuse(405, "Use GET")
        };
    }
    if let Some(id) = path.strip_prefix("/api/guest-links/") {
        return match method {
            "DELETE" => json!({"route":"revoke","id":id}),
            "PATCH" if full => json!({"route":"update","id":id}),
            "PATCH" => refuse(403, OWNER_ONLY),
            _ => refuse(405, "Use PATCH or DELETE"),
        };
    }
    if path != "/api/guest-links" {
        return missing();
    }
    match method {
        "GET" => json!({"route":"state"}),
        "POST" if !full => refuse(403, OWNER_ONLY),
        "POST" | "PUT" if p.get("body").is_none() => json!({"route":"body"}),
        "PUT" => {
            let Some(on) = p["body"]["on"].as_bool() else {
                return refuse(400, "Send JSON: {\"on\": true}");
            };
            if on && !full {
                return refuse(403, OWNER_ONLY);
            }
            if on && !text(p, "locked").is_empty() {
                return refuse(403, text(p, "locked"));
            }
            json!({"route":"toggle","enabled":on})
        }
        "POST" if p["enabled"] != true => refuse(409, "Turn on external sharing first."),
        "POST" if text(p, "origin").is_empty() => {
            if text(p, "reason").is_empty() {
                refuse(
                    409,
                    "Sharing isn’t reachable yet. Wait for Tailscale Funnel to start.",
                )
            } else {
                refuse(
                    409,
                    &format!("Sharing isn’t reachable yet: {}", text(p, "reason")),
                )
            }
        }
        "POST" => json!({"route":"create"}),
        _ => refuse(405, "Use GET, PUT or POST"),
    }
}
pub(super) fn call(action: &str, p: &Value) -> Reply {
    Ok(match action {
        "route" => classify(p),
        "authorize" => authorize(p),
        "owner" => owner(p),
        "card" => json!(card(p)),
        _ => return Err("unknown guest HTTP action".into()),
    })
}
