//! Give the official SDK a private project and HOME, never the user's live
//! settings directory. Keep the directory alive until the helper exits.
use super::*;
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
const CANCELLED: &str = "Worker label generation was cancelled or timed out.";
const FAILED: &str =
    "Worker label generation failed. Check the Factory connection and selected model.";
const EXIT: &str = "The isolated label process stopped unexpectedly.";
const OUTPUT: &str = "Droid label output exceeded the limit.";
const MAX: usize = 4 * 1024 * 1024;

pub(super) fn environment(base: &Value, home: &str, key: &str) -> Value {
    let mut env = json!({});
    if let Some(base) = base.as_object() {
        for (name, value) in base {
            if !value.is_string() {
                continue;
            }
            let upper = name.to_ascii_uppercase();
            let name_upper = upper.as_str();
            if ["DROID_OFFICE_", "NEBULA_", "VSCODE_", "ELECTRON_"]
                .iter()
                .any(|s| name_upper.starts_with(s))
                || matches!(
                    name_upper,
                    "NO_COLOR"
                        | "FORCE_COLOR"
                        | "TERM_PROGRAM"
                        | "TERM_PROGRAM_VERSION"
                        | "NODE_OPTIONS"
                        | "PWD"
                        | "OLDPWD"
                )
            {
                env[name] = json!("");
            } else if matches!(
                name_upper,
                "PATH"
                    | "USER"
                    | "LOGNAME"
                    | "SHELL"
                    | "LANG"
                    | "LC_ALL"
                    | "LC_CTYPE"
                    | "TMPDIR"
                    | "TMP"
                    | "TEMP"
                    | "SYSTEMROOT"
                    | "COMSPEC"
                    | "PATHEXT"
                    | "WINDIR"
                    | "PROGRAMFILES"
                    | "PROGRAMFILES(X86)"
                    | "FACTORY_API_BASE_URL"
                    | "FACTORY_API_URL"
                    | "FACTORY_BASE_URL"
                    | "SSL_CERT_FILE"
                    | "SSL_CERT_DIR"
                    | "NODE_EXTRA_CA_CERTS"
                    | "HTTPS_PROXY"
                    | "HTTP_PROXY"
                    | "NO_PROXY"
                    | "ALL_PROXY"
            ) {
                env[name] = value.clone();
            }
        }
    }
    env["HOME"] = json!(home);
    env["USERPROFILE"] = json!(home);
    for key in ["CONFIG", "DATA", "STATE", "CACHE"] {
        env[format!("XDG_{key}_HOME")] = json!(Path::new(home).join(key.to_lowercase()));
    }
    env["FACTORY_API_KEY"] = json!(key);
    env
}
fn prepare(home: &Path, p: &Value, model: &str) -> Result<(), String> {
    let mut settings = json!({"hooksDisabled":true,"cloudSessionSync":false});
    if model.starts_with("custom:") {
        let data = fs::read(text(p, "settingsPath")).map_err(|_| FAILED)?;
        let original: Value = serde_json::from_slice(&data).map_err(|_| FAILED)?;
        let selected = original["customModels"]
            .as_array()
            .and_then(|m| m.iter().find(|v| v["id"] == model))
            .ok_or("The selected custom label model is no longer configured.")?;
        settings["customModels"] = json!([selected]);
    }
    let dir = home.join(".factory");
    let mut builder = fs::DirBuilder::new();
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
        fs::set_permissions(home, fs::Permissions::from_mode(0o700)).map_err(|_| FAILED)?;
        builder.mode(0o700);
        options.mode(0o600);
    }
    builder.create(&dir).map_err(|_| FAILED)?;
    let file = options
        .create_new(true)
        .write(true)
        .open(dir.join("settings.json"))
        .map_err(|_| FAILED)?;
    serde_json::to_writer(file, &settings).map_err(|_| FAILED.into())
}

fn terminate(child: &mut Child) {
    #[cfg(unix)]
    {
        // process_group(0) puts this child in its own group. Keep the leader
        // unreaped until the signal so its group ID cannot have been reused.
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}
fn supervise(
    mut child: Child,
    mut bytes: Vec<u8>,
    cancel: &AtomicBool,
    deadline: Instant,
) -> Reply {
    let input = child.stdin.take().unwrap();
    let output = child.stdout.take().unwrap();
    bytes.push(b'\n');
    // A pipe write may block while the SDK starts. Keep the supervisor free
    // to cancel that startup. Closing stdin requests graceful daemon shutdown.
    let (stop, wait) = mpsc::channel::<()>();
    let (done, result) = mpsc::sync_channel(1);
    if thread::Builder::new()
        .name("label-write".into())
        .spawn(move || {
            let mut input = input;
            if input.write_all(&bytes).is_ok() {
                let _ = wait.recv();
            }
        })
        .is_err()
        || thread::Builder::new()
            .name("label-read".into())
            .spawn(move || {
                let mut out = vec![];
                let read = output
                    .take(MAX as u64 + 1)
                    .read_to_end(&mut out)
                    .map(|_| out);
                let _ = done.send(read);
            })
            .is_err()
    {
        terminate(&mut child);
        return Err(FAILED.into());
    }
    let mut abort_at = None;
    let mut reply = None;
    loop {
        if abort_at.is_none() && (cancel.load(Ordering::Acquire) || Instant::now() >= deadline) {
            let _ = stop.send(());
            abort_at = Some(Instant::now() + Duration::from_secs(3));
        }
        if abort_at.is_some_and(|at| Instant::now() >= at) {
            terminate(&mut child);
            return Err(CANCELLED.into());
        }
        if reply.is_none()
            && let Ok(Ok(data)) = result.try_recv()
        {
            if data.len() > MAX {
                terminate(&mut child);
                return Err(OUTPUT.into());
            }
            reply = Some(data);
        }
        match child.try_wait() {
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(_) => {
                terminate(&mut child);
                return Err(EXIT.into());
            }
            Ok(Some(_)) if abort_at.is_some() || cancel.load(Ordering::Acquire) => {
                return Err(CANCELLED.into());
            }
            Ok(Some(status)) if !status.success() => return Err(EXIT.into()),
            Ok(Some(_)) => break,
        }
    }
    let bytes = reply
        .or_else(|| result.recv_timeout(Duration::from_secs(1)).ok()?.ok())
        .ok_or(EXIT)?;
    if bytes.len() > MAX {
        return Err(OUTPUT.into());
    }
    let v: Value = serde_json::from_slice(&bytes).map_err(|_| EXIT)?;
    if let Some(message) = v["error"].as_str() {
        return Err(message.to_owned());
    }
    task(&v["task"])
}
pub fn run(p: Value, cancel: &AtomicBool) -> Reply {
    let deadline = Instant::now() + Duration::from_secs(45);
    let droid = text(&p, "droid");
    let key = text(&p, "key");
    if !Path::new(droid).is_absolute() {
        return Err("Install Droid to generate worker labels.".into());
    }
    if key.is_empty() {
        return Err("Connect a Factory API key in Settings to generate worker labels.".into());
    }
    if cancel.load(Ordering::Acquire) {
        return Err(CANCELLED.into());
    }
    let node = Path::new(text(&p, "node"));
    let entry = Path::new(text(&p, "entry"));
    if !node.is_absolute() || !entry.is_absolute() {
        return Err(FAILED.into());
    }
    let settings = &p["settings"];
    let model = text(settings, "model");
    let home = tempfile::Builder::new()
        .prefix("office-worker-label-")
        .tempdir()
        .map_err(|_| FAILED)?;
    prepare(home.path(), &p, model)?;
    let base = Value::Object(
        std::env::vars_os()
            .filter_map(|(k, v)| {
                Some((k.into_string().ok()?, Value::String(v.into_string().ok()?)))
            })
            .collect(),
    );
    let env = environment(&base, home.path().to_str().ok_or(FAILED)?, key);
    let mut cmd = Command::new(node);
    cmd.current_dir(home.path()).env_clear();
    for (k, v) in env.as_object().unwrap() {
        cmd.env(k, v.as_str().ok_or(FAILED)?);
    }
    if entry.extension().is_some_and(|e| e == "ts") {
        cmd.arg("--import").arg(text(&p, "loader"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let request = json!({"droid":droid,"model":model,"effort":settings["effort"],"system":p["system"],"prompt":prompt(&p["input"],true)});
    let bytes = serde_json::to_vec(&request).map_err(|_| FAILED)?;
    if bytes.len() >= MAX {
        return Err(FAILED.into());
    }
    if cancel.load(Ordering::Acquire) {
        return Err(CANCELLED.into());
    }
    let child = cmd
        .arg("--")
        .arg(entry)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAILED)?;
    let result = supervise(child, bytes, cancel, deadline);
    home.close().map_err(|_| FAILED)?;
    result
}
