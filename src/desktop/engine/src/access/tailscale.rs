use super::*;
use std::collections::BTreeSet;
fn status(p: &Value) -> Value {
    if p.get("BackendState").is_some_and(|v| v != "Running") {
        return Value::Null;
    }
    let this = &p["Self"];
    let ips = this["TailscaleIPs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|ip| network::tailnet(ip))
        .collect::<Vec<_>>();
    let dns = text(this, "DNSName")
        .trim_matches(whitespace)
        .to_lowercase();
    let name = dns.strip_suffix('.').unwrap_or(&dns);
    let mut out = json!({"ips":ips});
    if p["CurrentTailnet"]["MagicDNSEnabled"] != false
        && name.contains('.')
        && name.split('.').all(|part| {
            !part.is_empty() && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
    {
        out["dnsName"] = json!(name);
    } else if ips.is_empty() {
        return Value::Null;
    }
    if !this["Tags"].as_array().is_some_and(|tags| !tags.is_empty())
        && let Some(id) = this.get("UserID")
    {
        let id = id
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| id.to_string());
        let login = text(&p["User"][&id], "LoginName");
        if !login.is_empty() {
            out["login"] = json!(login)
        }
    }
    out
}
fn routes(p: &Value) -> Value {
    let status = &p["status"];
    let prefix = format!("{}:", text(p, "dnsName"));
    let tcp = status["TCP"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.keys().map(String::as_str));
    let web = status["Web"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.keys())
        .filter_map(|s| s.strip_prefix(&prefix));
    let ports = tcp
        .chain(web)
        .filter_map(|s| s.parse::<u16>().ok())
        .collect::<BTreeSet<_>>();
    Value::Array(
        ports
            .into_iter()
            .map(|port| {
                let key = format!("{prefix}{port}");
                let mut route = json!({"port":port,"funnel":status["AllowFunnel"][&key]==true});
                if let Some(proxy) = status["Web"][&key]["Handlers"]["/"]["Proxy"].as_str() {
                    route["proxy"] = json!(proxy)
                }
                route
            })
            .collect(),
    )
}
fn plan(p: &Value) -> Value {
    let funnel = p["funnel"] == true;
    let ports: &[u64] = if funnel {
        &[443, 8443, 10000]
    } else {
        &[8443, 8444, 8445, 8446, 8447, 8448, 8449, 10443]
    };
    let routes = p["routes"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if let Some(ours) = routes.iter().find(|r| r["proxy"] == p["target"]) {
        return json!({"port":ours["port"],"existing":!funnel||ours["funnel"]==true});
    }
    let preferred = p["preferred"]
        .as_u64()
        .filter(|port| !funnel || ports.contains(port));
    for port in preferred.into_iter().chain(ports.iter().copied()) {
        let occupied = routes.iter().rev().find(|r| r["port"] == port);
        if occupied.is_none()
            || (preferred == Some(port)
                && !text(p, "previousTarget").is_empty()
                && occupied.is_some_and(|r| r["proxy"] == p["previousTarget"]))
        {
            return json!({"port":port,"existing":false});
        }
    }
    Value::Null
}
fn failure(output: &str) -> Value {
    let mut message = output
        .lines()
        .map(str::trim)
        .filter(|line| {
            !line.is_empty()
                && !line.starts_with("Warning: client version")
                && !line.starts_with("https://")
        })
        .take(2)
        .collect::<Vec<_>>()
        .join(" ");
    if message.is_empty() {
        message = "Tailscale Serve refused the mapping.".into()
    }
    let mut result = json!({"message":message});
    const BASE: &str = "https://login.tailscale.com/";
    if let Some((_, tail)) = output.split_once(BASE)
        && let Some(path) = tail.split(whitespace).next()
        && !path.is_empty()
    {
        result["fixUrl"] = json!(format!("{BASE}{path}"));
    }
    result
}
pub(super) fn call(action: &str, p: &Value) -> Reply {
    Ok(match action {
        "tailscaleCli" => return cli(p),
        "tailscaleStatus" => status(&p["status"]),
        "serveStatus" => routes(p),
        "plan" => plan(p),
        "serveFailure" => failure(text(p, "output")),
        _ => return Err("unknown tailnet action".into()),
    })
}

fn cli(p: &Value) -> Reply {
    use crate::building::process;
    use std::{process::Command, time::Duration};
    let mut command = Command::new(text(p, "bin"));
    let args = p["args"].as_array().ok_or("Missing Tailscale arguments")?;
    for arg in args {
        command.arg(arg.as_str().ok_or("Invalid Tailscale argument")?);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let timeout = Duration::from_millis(p["timeoutMs"].as_u64().unwrap_or(3000).clamp(1, 30000));
    Ok(
        match process::run(&mut command, timeout, 8 * 1024 * 1024, false) {
            Ok(r) => {
                json!({"ok":r.status.success(),"stdout":String::from_utf8_lossy(&r.stdout),"stderr":String::from_utf8_lossy(&r.stderr)})
            }
            Err(_) => json!({"ok":false,"stdout":"","stderr":""}),
        },
    )
}
