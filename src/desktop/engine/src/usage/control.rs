//! DroidProxy's control credential is valid only on the local control API.
//! No environment proxy, redirect, Origin, or token on the usage route.
use super::*;
use std::time::Duration;

pub(super) fn file(home: &str) -> Value {
    let v = read(&Path::new(home).join(".droidproxy/control.json"));
    if v["port"].as_u64().is_some_and(|n| (1..65536).contains(&n))
        && !text(&v, "token").is_empty()
        && !text(&v, "token").chars().any(char::is_control)
    {
        v
    } else {
        Value::Null
    }
}
fn fail(kind: &str, message: &str, status: Option<u16>) -> Value {
    let mut e = json!({"kind":kind,"message":message});
    if let Some(status) = status {
        e["status"] = json!(status);
    }
    json!({"error":e})
}
fn request(plan: &Value) -> Result<(u16, String), ureq::Error> {
    let config = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_millis(
            plan["timeout"].as_u64().unwrap_or(5000),
        )))
        .build();
    let agent = ureq::Agent::new_with_config(config);
    let url = text(plan, "url");
    let auth = text(&plan["headers"], "authorization");
    let mut res = if plan["method"] == "POST" {
        agent
            .post(url)
            .header("authorization", auth)
            .header("accept", "application/json")
            .header("content-type", "application/json")
            .send(text(plan, "body"))?
    } else {
        let mut r = agent.get(url).header("accept", "application/json");
        if !auth.is_empty() {
            r = r.header("authorization", auth);
        }
        r.call()?
    };
    let status = res.status().as_u16();
    let body = res
        .body_mut()
        .with_config()
        .limit(16 * 1024 * 1024)
        .read_to_vec()?;
    Ok((status, String::from_utf8_lossy(&body).into_owned()))
}
fn response(usage: bool, status: u16, body: &str, token: &str) -> Value {
    let err = |k: &str, m: &str| fail(k, m, Some(status));
    if status == 404 {
        return err(
            "no-api",
            if usage {
                "This DroidProxy has no usage endpoint"
            } else {
                "This DroidProxy has no control API: update it"
            },
        );
    }
    if !usage && status == 401 {
        return err(
            "unauthorized",
            "DroidProxy didn't accept the office's token: restart DroidProxy",
        );
    }
    let ok = (200..300).contains(&status);
    let parsed = if body.is_empty() && !usage {
        Ok(json!({}))
    } else {
        serde_json::from_str::<Value>(body)
    };
    if usage {
        if !ok {
            return err("http", &format!("DroidProxy answered {status}"));
        }
        if !parsed.as_ref().is_ok_and(|v| v.is_object() || v.is_array()) {
            return err("bad", "DroidProxy's usage wasn't JSON");
        }
    }
    let Ok(data) = parsed else {
        return err(
            if ok { "bad" } else { "http" },
            &format!("DroidProxy answered {status} with something that isn't JSON"),
        );
    };
    if !ok {
        let said = text(&data, "error");
        let message = if said.is_empty() {
            format!("DroidProxy answered {status}")
        } else {
            said.replace(token, "…").chars().take(300).collect()
        };
        return err("http", &message);
    }
    if !data.is_object() && !data.is_array() {
        return err("bad", "DroidProxy's answer wasn't what the office expected");
    }
    json!({"data":data})
}
pub(super) fn run(p: &Value) -> Value {
    let home = text(p, "home");
    let route = text(p, "route");
    let usage = route == "/usage";
    let post = match route {
        "/usage" | "/status" | "/models" => false,
        "/connect" | "/connect/cancel" | "/accounts/remove" | "/providers" | "/factory-models"
        | "/open" => true,
        _ => return fail("bad", "Invalid DroidProxy operation", None),
    };
    let timeout = if post { 15000 } else { 5000 };
    let mut cf = file(home);
    let mut retry = false;
    if let Some(status) = p["response"]["status"].as_u64() {
        let prev = text(&p["response"], "token");
        if status != 401
            || usage
            || cf.is_null()
            || cf["token"] == prev
            || p["response"]["retry"] == true
        {
            return response(usage, status as u16, text(&p["response"], "body"), prev);
        }
        retry = true;
    }
    loop {
        if !usage && cf.is_null() {
            return fail(
                "no-file",
                "DroidProxy hasn't written its control file: it isn't running, or it's too old for the office to drive",
                None,
            );
        }
        let port = cf["port"].as_u64().unwrap_or(8317);
        let prefix = if usage { "" } else { "/control" };
        let token = if usage { "" } else { text(&cf, "token") };
        let mut plan = json!({"url":format!("http://127.0.0.1:{port}/droidproxy{prefix}{route}"),"method":if post{"POST"}else{"GET"},"headers":{"accept":"application/json"},"timeout":timeout,"retry":retry});
        if !usage {
            plan["headers"]["authorization"] = json!(format!("Bearer {token}"));
        }
        if post {
            plan["headers"]["content-type"] = json!("application/json");
            plan["body"] = json!(p["body"].to_string());
        }
        if p["injected"] == true {
            return json!({"plan":plan});
        }
        let (status, body) = match request(&plan) {
            Ok(result) => result,
            Err(ureq::Error::Timeout(_)) => {
                return fail(
                    "timeout",
                    &format!("DroidProxy didn't answer in {} s", timeout / 1000),
                    None,
                );
            }
            Err(_) => return fail("refused", "DroidProxy isn't running", None),
        };
        if !usage && status == 401 && !retry {
            let next = file(home);
            if !next.is_null() && next["token"] != token {
                cf = next;
                retry = true;
                continue;
            }
        }
        return response(usage, status, &body, token);
    }
}
