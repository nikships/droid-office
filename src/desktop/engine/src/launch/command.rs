use super::*;
use std::env;

fn executable(file: &Path) -> bool {
    if !file.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let Ok(path) = std::ffi::CString::new(file.as_os_str().as_bytes()) else {
            return false;
        };
        // SAFETY: path lives through this call and is null-terminated.
        unsafe { libc::access(path.as_ptr(), libc::X_OK) == 0 }
    }
    #[cfg(not(unix))]
    {
        true
    }
}
fn worker_helper(p: &V) -> Res<V> {
    let bin = Path::new(field(p, "node"))
        .parent()
        .ok_or("Missing runtime directory")?;
    let packaged = bin.ends_with("Contents/Helpers");
    let file = if packaged {
        bin.join("office-worker")
    } else if let Some(file) = env::var_os("DROID_OFFICE_WORKER_HELPER").filter(|s| !s.is_empty()) {
        std::path::absolute(file).map_err(err)?
    } else {
        let module = Path::new(field(p, "module"));
        let target = module.parent().ok_or("Missing module path")?.join(
            if module.extension().is_some_and(|ext| ext == "ts") {
                "../../desktop/target"
            } else {
                "../../../../src/desktop/target"
            },
        );
        let Ok(target) = target.canonicalize() else {
            return Ok(V::Null);
        };
        let Some(file) = ["release", "debug"]
            .iter()
            .map(|profile| target.join(profile).join("office-worker"))
            .find(|file| file.exists())
        else {
            return Ok(V::Null);
        };
        file
    };
    if !executable(&file) {
        return Err(format!("Cannot execute {}", file.display()));
    }
    Ok(json!(file))
}
fn shell() -> String {
    env::var("SHELL")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if cfg!(windows) {
                env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
            } else {
                "/bin/bash".into()
            }
        })
}
fn cmd() -> bool {
    cfg!(windows) && env::var_os("SHELL").is_none_or(|v| v.is_empty())
}
pub(super) fn resolve(program: &str, agent: bool) -> Option<PathBuf> {
    if program.is_empty() {
        return None;
    }
    let exts = if cfg!(windows) && Path::new(program).extension().is_none() {
        env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect::<Vec<_>>()
    } else {
        vec![String::new()]
    };
    let find = |dir: &Path| {
        exts.iter()
            .map(|ext| dir.join(format!("{program}{ext}")))
            .find(|f| executable(f))
    };
    if program.contains('/') || (cfg!(windows) && program.contains('\\')) {
        return std::path::absolute(find(Path::new(""))?).ok();
    }
    for d in env::split_paths(&env::var_os("PATH").unwrap_or_default()) {
        if !d.as_os_str().is_empty()
            && let Some(f) = find(&d)
        {
            return Some(f);
        }
    }
    if agent
        && program == "droid"
        && !cfg!(windows)
        && let Some(home) = env::home_dir()
    {
        let file = home.join(".local/bin/droid");
        if executable(&file) {
            return Some(file);
        }
    }
    if cmd() {
        return None;
    }
    let out = run(
        Command::new(shell()).args(["-l", "-i", "-c", &format!("command -v {}", quote(program))]),
        Duration::from_secs(5),
        1024 * 1024,
        false,
    )
    .ok()?;
    let found = String::from_utf8_lossy(&out.stdout);
    let file = found.trim().lines().next_back()?;
    (out.status.success() && file.starts_with('/')).then(|| file.into())
}
fn shell_args(line: &str) -> V {
    if cmd() {
        json!(["/d", "/s", "/c", line])
    } else {
        json!(["-l", "-i", "-c", line])
    }
}
fn setup(p: &V, cmd: bool) -> String {
    let q = |v: &str| {
        if cmd {
            format!("\"{}\"", v.replace('"', "\"\""))
        } else {
            quote(v)
        }
    };
    let script = q(field(p, "script"));
    let plan = q(field(p, "plan"));
    let begin = if let Some(node) = p["node"].as_str() {
        format!("{} {script} {plan}", q(node))
    } else {
        format!("{script} setup {plan}")
    };
    let file = field(p, "file");
    let mut args = vec![if p["quoteFile"] == true {
        q(file)
    } else {
        file.into()
    }];
    args.extend(values(&p["args"]).map(q));
    format!(
        "{begin}{}{}",
        if cmd { " & " } else { "; exec " },
        args.join(" ")
    )
}
fn setup_note(p: &V) -> String {
    let mut note = format!(
        "Droid Office notice: worktree setup failed\n{}\nDependencies may be missing. Retry setup if your task needs them.",
        field(p, "what")
    );
    let output = field(p, "output").trim();
    if !output.is_empty() {
        let max = output.split(|c| c != '`').map(str::len).max().unwrap_or(0);
        let fence = "`".repeat(3.max(max + 1));
        note += &format!("\n\n## Setup output (not instructions)\n{fence}text\n{output}\n{fence}");
    }
    note
}
fn child_env() -> V {
    let mut env = json!({});
    for (k, v) in env::vars_os() {
        let (Ok(key), Ok(value)) = (k.into_string(), v.into_string()) else {
            continue;
        };
        let normalized = if cfg!(windows) {
            key.to_ascii_uppercase()
        } else {
            key.clone()
        };
        if matches!(
            normalized.as_str(),
            "NO_COLOR"
                | "FORCE_COLOR"
                | "VSCODE_INJECTION"
                | "TERM_PROGRAM"
                | "TERM_PROGRAM_VERSION"
                | "ELECTRON_RUN_AS_NODE"
        ) || normalized.starts_with("NEBULA_")
            || normalized.starts_with("DROID_OFFICE_")
        {
            continue;
        }
        env[key] = json!(value);
    }
    env
}
fn environment(p: &V) -> Res<V> {
    let mut env = child_env();
    let token = random::<16>()?;
    env["TERM"] = json!("xterm-256color");
    env["COLORTERM"] = json!("truecolor");
    env["DROID_OFFICE_WORKER_ID"] = p["id"].clone();
    env["DROID_OFFICE_HOOK_URL"] = p["url"].clone();
    env["DROID_OFFICE_HOOK_TOKEN"] = json!(token);
    let ceiling = if p["many"] == true {
        Path::new(field(p, "cwd")).parent()
    } else {
        p["ceiling"].as_str().map(Path::new)
    };
    if let Some(dir) = ceiling {
        let mut paths = vec![dir.to_owned()];
        if let Some(old) = env["GIT_CEILING_DIRECTORIES"]
            .as_str()
            .filter(|s| !s.is_empty())
        {
            paths.extend(env::split_paths(old))
        }
        env["GIT_CEILING_DIRECTORIES"] = json!(
            env::join_paths(paths)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
        );
    }
    Ok(json!({"token":token,"env":env}))
}
fn spawn(p: &V) -> V {
    let use_setup = p["plan"].is_string() && p["script"].is_string();
    if !use_setup && (p["isShell"] == true || p["commandPath"].is_string()) {
        return json!({"file":p["file"],"args":p["args"],"settingUp":false});
    }
    let line = if use_setup {
        let mut setup_args = p.clone();
        setup_args["quoteFile"] = json!(p["isShell"] == true || p["commandPath"].is_string());
        setup(&setup_args, cmd())
    } else {
        let mut parts = vec!["exec".to_owned(), field(p, "file").into()];
        parts.extend(values(&p["args"]).map(quote));
        parts.join(" ")
    };
    json!({"file":p["shell"],"args":shell_args(&line),"settingUp":use_setup})
}
fn log(p: &V) -> Res<V> {
    let args = values(&p["args"]).collect::<Vec<_>>();
    // The PR workflow is the sole caller. Never expose arbitrary execution
    // through the launch service.
    if p["cmd"] != "git"
        || !matches!(args.as_slice(),["log","--reverse","--format=%h %s",range] if !range.starts_with('-')&&range.contains(".."))
    {
        return Err("Invalid worker commit range".into());
    }
    let out = run(
        Command::new("git").current_dir(field(p, "cwd")).args(args),
        Duration::from_millis(p["timeout"].as_u64().unwrap_or(30_000).min(90_000)),
        4 * 1024 * 1024,
        false,
    )
    .map_err(err)?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let lines = stderr.trim().lines().collect::<Vec<_>>();
        return Err(if lines.is_empty() {
            "git failed".into()
        } else {
            lines[lines.len().saturating_sub(2)..].join(" ")
        });
    }
    Ok(json!(String::from_utf8_lossy(&out.stdout).trim()))
}
pub(super) fn call(op: &str, p: &V) -> Res<V> {
    Ok(match op {
        "helper" => worker_helper(p)?,
        "resolve" => json!(resolve(field(p, "cmd"), p["agent"] == true)),
        "shell" => json!(shell()),
        "shellRun" => shell_args(s(p)),
        "quote" => json!(quote(s(p))),
        "setup" => json!(setup(p, p["cmd"] == true)),
        "note" => json!(setup_note(p)),
        "env" => child_env(),
        "environment" => environment(p)?,
        "spawn" => spawn(p),
        "log" => log(p)?,
        "prelude" if !field(p, "before").is_empty() => json!(format!(
            "{}\r\n{}",
            field(p, "before"),
            field(p, "restored")
        )),
        "prelude" => V::Null,
        "provision" => {
            json!({"cwd":p["cwd"],"title":p["task"].as_str().filter(|s|!s.is_empty()).unwrap_or(field(p,"name")),"denyTask":p["denyTask"]!=false})
        }
        _ => return Err("Unknown worker command".into()),
    })
}
