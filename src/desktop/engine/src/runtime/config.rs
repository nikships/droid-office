use super::{files, resolve, text};
use serde_json::{Value, json};
use std::{
    io,
    path::{Path, PathBuf},
};

const HELP: &str = include_str!("help.txt");

pub(super) fn home(p: &Value) -> PathBuf {
    let cwd = Path::new(text(&p["cwd"]));
    match text(&p["officeHome"]) {
        "" => resolve(cwd, text(&p["userHome"])).join("droid-office"),
        value => resolve(cwd, value),
    }
}

pub(super) fn data_dir(p: &Value) -> PathBuf {
    let cwd = Path::new(text(&p["cwd"]));
    for field in ["project", "home"] {
        let value = text(&p[field]);
        if !value.is_empty() {
            return resolve(cwd, value).join(".droid-office");
        }
    }
    if text(&p["officeHome"]).is_empty() && cwd.join(".droid-office/config.json").exists() {
        return cwd.join(".droid-office");
    }
    home(p).join(".droid-office")
}

pub(super) fn telemetry(v: &Value) -> Option<bool> {
    match text(v).trim().to_ascii_lowercase().as_str() {
        "1" | "on" => Some(true),
        "0" | "off" => Some(false),
        _ => None,
    }
}

fn split(raw: &str) -> Vec<String> {
    static ARG: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r#""([^"]*)"|'([^']*)'|(\S+)"#).unwrap());
    ARG.captures_iter(raw)
        .map(|m| {
            m.iter()
                .skip(1)
                .flatten()
                .next()
                .unwrap()
                .as_str()
                .to_owned()
        })
        .collect()
}

// Preserve the CLI's Number() grammar, including scientific notation.
fn number(s: &str) -> f64 {
    let s = s.trim();
    if s.is_empty() {
        return 0.;
    }
    for (prefix, base) in [("0x", 16), ("0b", 2), ("0o", 8)] {
        if s.get(..2).is_some_and(|x| x.eq_ignore_ascii_case(prefix)) {
            return u64::from_str_radix(&s[2..], base).map_or(f64::NAN, |n| n as f64);
        }
    }
    s.parse().unwrap_or(f64::NAN)
}

fn invalid(reason: impl std::fmt::Display) -> Value {
    json!({"exit":2,"error":format!("droid-office: {reason}")})
}

pub(super) fn load(p: &Value) -> io::Result<Value> {
    let cwd = Path::new(text(&p["cwd"]));
    let mut project = None;
    let mut dir = home(p);
    let mut given = !text(&p["officeHome"]).is_empty();
    let mut projects =
        (!text(&p["projects"]).is_empty()).then(|| resolve(cwd, text(&p["projects"])));
    let mut port = number(text(&p["port"]));
    if port == 0. || port.is_nan() {
        port = 4600.;
    }
    let mut agent = p["agent"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("droid");
    let mut args = split(text(&p["args"]));
    let (mut cert, mut key) = ("", "");
    let (mut sign, mut proxy) = (false, false);
    let mut workers = text(&p["maxWorkers"]);
    let mut tailscale = text(&p["tailscale"]);
    let mut argv = p["argv"].as_array().into_iter().flatten().map(text);
    while let Some(flag) = argv.next() {
        match flag {
            "-h" | "--help" => return Ok(json!({"exit":0,"help":HELP})),
            "--self-signed" => sign = true,
            "--trust-proxy" => proxy = true,
            "-p" | "--port" | "-H" | "--host" | "--agent" | "--agent-args" | "--tls-cert"
            | "--tls-key" | "--max-workers" | "--home" | "--projects" | "--tailscale-bin" => {
                let Some(value) = argv
                    .next()
                    .filter(|v| flag == "--agent-args" || !v.starts_with("--"))
                else {
                    return Ok(invalid(format!("{flag} needs a value")));
                };
                match flag {
                    "-p" | "--port" => port = number(value),
                    "-H" | "--host" => {} // Legacy option. Binding remains loopback-only.
                    "--agent" => agent = value,
                    "--agent-args" => args = split(value),
                    "--tls-cert" => cert = value,
                    "--tls-key" => key = value,
                    "--max-workers" => workers = value,
                    "--home" => {
                        dir = resolve(cwd, value);
                        given = true;
                    }
                    "--projects" => projects = Some(resolve(cwd, value)),
                    "--tailscale-bin" => tailscale = value,
                    _ => unreachable!(),
                }
            }
            a if a.starts_with('-') => {
                let mut error = invalid(format!("unknown option {a}\n"));
                error["help"] = json!(HELP);
                return Ok(error);
            }
            path => project = Some(resolve(cwd, path)),
        }
    }
    if project.is_none() && !given && cwd != dir && cwd.join(".droid-office/config.json").exists() {
        project = Some(cwd.to_owned());
    }
    if let Some(path) = &project {
        if !path.exists() {
            return Ok(invalid(format!("directory not found: {}", path.display())));
        }
        dir = path.clone();
    }
    if port.fract() != 0. || !(1.0..=65535.).contains(&port) {
        return Ok(invalid("invalid --port"));
    }
    let user = text(&p["userHome"]);
    let mut cfg = json!({"dir":dir,"projectsDir":files::suggest(user,user),"host":"127.0.0.1","port":port as u16,"agentCmd":agent,"agentArgs":args,"trustProxy":proxy});
    if let Some(t) = telemetry(&p["telemetry"]) {
        cfg["telemetry"] = json!(t);
    }
    if let Some(path) = project.as_ref() {
        cfg["project"] = json!(path);
    }
    if let Some(path) = projects {
        cfg["projects"] = json!(path);
    }
    if !workers.is_empty() {
        let max = p["maxWorkerLimit"].as_u64().unwrap_or_default();
        let n = number(workers);
        if n.fract() != 0. || !(1.0..=max as f64).contains(&n) {
            return Ok(invalid(format!(
                "--max-workers needs a whole number from 1 to {max}, e.g. --max-workers 6"
            )));
        }
        cfg["maxWorkers"] = json!(n as u64);
    }
    if !tailscale.is_empty() {
        let path = Path::new(tailscale);
        if !path.is_absolute() || !path.is_file() {
            return Ok(invalid(format!(
                "--tailscale-bin needs the absolute path of an executable file, not {}",
                json!(tailscale)
            )));
        }
        cfg["tailscaleBin"] = json!(tailscale);
    }
    cfg["dataDir"] = json!(files::prepare(&dir, project.is_some())?);
    match (cert.is_empty(), key.is_empty()) {
        (false, false) => cfg["tls"] = files::tls(cwd, cert, key)?,
        (true, true) if sign => cfg["tls"] = json!({"cert":"","key":""}),
        (true, true) => {}
        _ => return Ok(invalid("--tls-cert and --tls-key go together")),
    }
    Ok(json!({"config":cfg}))
}
