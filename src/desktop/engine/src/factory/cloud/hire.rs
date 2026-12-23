use super::*;

fn images(raw: &Value) -> Value {
    Value::Array(
        list(raw)
            .iter()
            .filter(|v| {
                v.as_str().is_some_and(|s| {
                    s.len() == 16
                        && s.bytes()
                            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
                })
            })
            .take(10)
            .cloned()
            .collect(),
    )
}
fn directory(typed: &str, host: &Value) -> Value {
    let t = typed.trim();
    if matches!(t, "" | "~" | "~/") {
        return json!({});
    }
    if t.encode_utf16().count() > 4096 {
        return json!("That folder is too long");
    }
    if t.chars().any(char::is_control) {
        return json!("That folder has control characters in it");
    }
    let name = text(host, "name");
    if let Some(rel) = t.strip_prefix("~/") {
        let user = text(host, "remoteUser");
        if host["providerType"] == "byom"
            || user.is_empty()
            || !user
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return json!(format!(
                "Type the full path on {name}, or leave the folder empty for its home folder"
            ));
        }
        return json!({"cwd":format!("/home/{user}/{}",rel.trim_end_matches('/'))});
    }
    if !t.starts_with('/')
        && !matches!(
            t.as_bytes(),
            [b'a'..=b'z' | b'A'..=b'Z', b':', b'/' | b'\\', ..]
        )
    {
        return json!(format!(
            "Type the full path on {name} (or ~/…), or leave it empty for its home folder"
        ));
    }
    json!({"cwd":t})
}

fn hire(p: &Value) -> Value {
    let ssh = p["ssh"] == true;
    let body = &p["body"];
    let images = images(&body["images"]);
    if ssh && !list(&images).is_empty() {
        return json!({"error":"Pictures are not available to SSH workers yet"});
    }
    let mut host = &p["computer"];
    let template;
    if p["environment"] == true {
        let env = &p["env"];
        if !env.is_object() {
            return json!({"error":"That Environment isn't on Factory any more"});
        }
        if env["ready"] != true {
            return json!({"error":format!("{} is {}: a computer starts from an Environment once it has built",text(env,"name"),text(env,"phase").to_lowercase())});
        }
        template = json!({"name":env["name"],"providerType":"e2b","remoteUser":"factory-user"});
        host = &template;
    } else {
        if !host.is_object() {
            return json!({"error":"That computer isn't on Factory any more"});
        }
        if host["status"] != "active" {
            return json!({"error":format!("{} is {}: only an active computer can take a {}",text(host,"name"),text(host,"status"),if ssh{"worker"}else{"session"})});
        }
    }
    let model = text(body, "model").trim();
    if model.encode_utf16().count() > 256
        || model
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\u{feff}')
    {
        return json!({"error":"That model id is not valid"});
    }
    if model.starts_with("custom:") {
        return json!({"error":format!("Your own (BYOK) models only run on this machine: pick one of Factory's for {} worker",if ssh{"an SSH"}else{"a cloud"})});
    }
    let cwd = text(body, "cwd").trim();
    let place = directory(cwd, host);
    if place.is_string() {
        return json!({"error":place});
    }
    let mut result = json!({"deskId":trim(text(body,"deskId").trim(),32),"images":images,"typedCwd":cwd,"typedWhere":place,"prompt":trim(text(body,"prompt").trim(),20000),"settings":{"interactionMode":"auto","autonomyLevel":"high"}});
    if !model.is_empty() {
        result["model"] = json!(model);
        result["settings"]["model"] = json!(model);
    }
    if effort(text(body, "effort")) {
        result["effort"] = body["effort"].clone();
        result["settings"]["reasoningEffort"] = body["effort"].clone();
    }
    result
}
pub(super) fn policy(a: &str, p: &Value) -> Reply {
    Ok(match a {
        "policy.images" => images(p),
        "policy.hire" => hire(p),
        "policy.where" => directory(text(p, "cwd"), &p["host"]),
        "policy.suffix" => json!(random_hex::<4>()?),
        "policy.depart" => {
            let busy = matches!(text(p, "status"), "starting" | "working");
            let inst = p["instance"] == true;
            json!({"busy":busy,"instance":inst,"contact":busy||inst||p["deleteSession"]==true,"interrupt":busy&&!inst})
        }
        _ => return Err("Unknown cloud hire operation".into()),
    })
}
