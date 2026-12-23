//! Local Factory SSH transport. The portable bootstrap runs on the remote
//! computer, where the architecture and installed helpers are unknown.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::io::Seek;
const STAGE: &str = include_str!("remote-stage.cjs");
const DROP: &str = include_str!("remote-drop.cjs");

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}
fn validate(v: &V) -> Res<V> {
    let user = field(v, "user");
    if !valid_name(user)
        || !user.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        || ["dir", "droid"].iter().any(|key| {
            let value = field(v, key);
            value.is_empty() || value.chars().any(char::is_control)
        })
    {
        return Err("incomplete response".into());
    }
    Ok(json!({"user":user,"dir":v["dir"],"droid":v["droid"]}))
}
fn machine(p: &V) -> Res<&str> {
    let target = field(&p["target"], "computerName");
    if !valid_name(target) {
        return Err("Invalid Factory computer name".into());
    }
    Ok(target)
}
fn droid(p: &V) -> String {
    let program = field(p, "agentCmd");
    command::resolve(program, false)
        .map(|f| f.to_string_lossy().into_owned())
        .unwrap_or_else(|| p["agentPath"].as_str().unwrap_or(program).into())
}
fn remote(p: &V, cmd: &str, input: &[u8], action: &str) -> Res<V> {
    let name = machine(p)?;
    let mut file = tempfile::tempfile().map_err(err)?;
    file.write_all(input).map_err(err)?;
    file.rewind().map_err(err)?;
    let program = p["agentPath"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| droid(p));
    let out = run_input(
        Command::new(program).args(["computer", "ssh", name, "--", cmd]),
        Duration::from_secs(90),
        64 * 1024,
        file,
    )
    .map_err(|e| format!("Could not {action}: {e}"))?;
    if !out.status.success() {
        // Remote applications can echo stdin on errors. Only surface known
        // diagnostics from the helper, never arbitrary output or credentials.
        let stderr = String::from_utf8_lossy(&out.stderr);
        let known = [
            "The Factory SSH login no longer matches the worker",
            "Incomplete terminal drop",
            "Could not read the remote Factory MCP profile",
            "The remote Factory MCP profile is not a JSON object",
            "The remote Factory MCP profile has a droid-office entry the office does not own",
            "Invalid office worker id",
            "Invalid office launch payload",
            "Unsafe remote directory",
            "Invalid terminal drop destination",
        ];
        let detail = known
            .iter()
            .find(|m| stderr.contains(**m))
            .map(|m| m.to_string())
            .unwrap_or_else(|| out.status.to_string());
        return Err(format!("Could not {action}: {detail}"));
    }
    Ok(String::from_utf8_lossy(&out.stdout)
        .trim()
        .lines()
        .next_back()
        .and_then(|line| serde_json::from_str(line).ok())
        .unwrap_or_default())
}
fn stage(p: &V, port: u64) -> Res<V> {
    let mut payload = json!({"workerId":p["workerId"],"settings":p["settings"],"hook":p["hook"],"hookVersion":p["version"],"hookToken":p["hookToken"]});
    for key in ["systemPrompt", "apiKey"] {
        if !p[key].is_null() {
            payload[key] = p[key].clone()
        }
    }
    if p["officeMcp"] != false {
        payload["connection"] = json!({"type":"http","url":format!("http://127.0.0.1:{port}/office/mcp"),"oauth":false,
            "headers":{"Authorization":"Bearer ${DROID_OFFICE_HOOK_TOKEN}","x-droid-office-worker-id":"${DROID_OFFICE_WORKER_ID}","x-droid-office-url":p["hookUrl"]}});
    }
    let response = remote(
        p,
        &format!("node -e {}", quote(STAGE)),
        payload.to_string().as_bytes(),
        "prepare the SSH worker",
    )?;
    validate(&response).map_err(|_| {
        format!(
            "SSH staging on {} returned an unreadable response",
            field(&p["target"], "computerName")
        )
    })
}
fn launch(p: &V) -> Res<V> {
    let name = machine(p)?;
    let port = p["port"]
        .as_u64()
        .filter(|n| (20000..60000).contains(n))
        .ok_or("Invalid reverse tunnel port")?;
    let hook = url::Url::parse(field(p, "hookUrl"))
        .ok()
        .and_then(|url| url.port())
        .ok_or("The office hook URL has no port for the SSH reverse tunnel")?;
    let injected = p["staged"].is_object();
    let staged = if injected {
        validate(&p["staged"])?
    } else {
        stage(p, port)?
    };
    let dir = field(&staged, "dir");
    let home = std::env::home_dir()
        .ok_or("Missing Factory home directory")?
        .join(".factory/.ssh");
    let proxy = format!(
        "{} computer ssh {} --proxy --port 22",
        quote(&droid(p)).replace('%', "%%"),
        quote(name)
    );
    let mut args = vec!["--settings".to_owned(), format!("{dir}/settings.json")];
    if !field(p, "systemPrompt").is_empty() {
        args.extend([
            "--append-system-prompt-file".into(),
            format!("{dir}/system.md"),
        ])
    }
    args.extend(values(&p["args"]).map(str::to_owned));
    let mut env = vec![
        "TERM=xterm-256color".to_owned(),
        "COLORTERM=truecolor".into(),
        format!("DROID_OFFICE_WORKER_ID={}", field(p, "workerId")),
        format!("DROID_OFFICE_HOOK_URL=http://127.0.0.1:{port}"),
    ];
    // Legacy injected stagers have no hook token file. The built-in transport
    // stages both secrets via stdin and consumes them once on the remote host.
    if injected {
        env.push(format!("DROID_OFFICE_HOOK_TOKEN={}", field(p, "hookToken")))
    }
    let mut line = "cd".to_owned();
    if let Some(cwd) = p["target"]["cwd"].as_str().filter(|v| !v.is_empty()) {
        line += &format!(" {}", quote(cwd))
    }
    if !injected || !field(p, "apiKey").is_empty() {
        let auth = quote(&format!("{dir}/auth.sh"));
        line += &format!(" && . {auth} && rm -f {auth}");
    }
    let quoted = |parts: &[String]| parts.iter().map(|v| quote(v)).collect::<Vec<_>>().join(" ");
    line += &format!(
        " && exec env {} {} {}",
        quoted(&env),
        quote(field(&staged, "droid")),
        quoted(&args)
    );
    Ok(
        json!({"file":"ssh","args":["-tt","-i",home.join("id_ed25519"),"-o","IdentitiesOnly=yes","-o",format!("ProxyCommand={proxy}"),"-o",format!("HostKeyAlias=factory-{name}"),"-o","StrictHostKeyChecking=accept-new","-o",format!("UserKnownHostsFile={}",home.join("known_hosts").display()),"-o","LogLevel=ERROR","-o","ExitOnForwardFailure=yes","-o","ServerAliveInterval=15","-o","ServerAliveCountMax=3","-R",format!("127.0.0.1:{port}:127.0.0.1:{hook}"),"--",format!("{}@localhost",field(&staged,"user")),line]}),
    )
}
fn drop_file(p: &V) -> Res<V> {
    let id = safe_id(field(p, "workerId"))?;
    let file = format!("{}-{}", random::<4>()?, field(p, "name"));
    let bytes = STANDARD
        .decode(field(p, "body"))
        .map_err(|_| "Invalid terminal drop")?;
    let cmd = format!(
        "node -e {} {} {} {} {}",
        quote(DROP),
        quote(id),
        quote(&file),
        bytes.len(),
        quote(field(&p["target"], "remoteUser"))
    );
    let kept = remote(p, &cmd, &bytes, "drop a file into the SSH terminal")?;
    let abs = s(&kept);
    if !abs.starts_with('/')
        || abs[1..]
            .split('/')
            .any(|part| matches!(part, "" | "." | ".."))
        || abs
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
        || !abs.ends_with(&format!("/.droid-office/workers/{id}/drops/{file}"))
    {
        return Err("SSH terminal drop returned an invalid file path".into());
    }
    Ok(kept)
}
pub(super) fn call(op: &str, p: &V) -> Res<V> {
    match op {
        "port" => Ok(json!(
            20000 + getrandom::u32().map_err(|e| e.to_string())? % 40000
        )),
        "bootstrap" => Ok(json!(STAGE)),
        "validate" => validate(p),
        "prepare" => launch(p),
        "drop" => drop_file(p),
        "prompt" => {
            let system = p["systemFile"]
                .as_str()
                .and_then(|file| fs::read_to_string(file).ok())
                .unwrap_or_default();
            Ok(json!(format!(
                "{system}\n\nYou are running on Factory computer {} through Droid Office's SSH transport. Your working directory and Git credentials are on that computer. Do not use paths from the office machine. You cannot hire subagents or use office-managed worktrees in this mode.",
                field(&p["target"], "computerName")
            )))
        }
        _ => Err("Unknown SSH launch action".into()),
    }
}
