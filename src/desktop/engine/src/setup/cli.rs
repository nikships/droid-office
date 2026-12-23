use super::*;
#[cfg(unix)]
use std::os::unix::{ffi::OsStrExt, process::CommandExt};
use std::{
    io::Read,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

fn executable(file: &Path) -> bool {
    #[cfg(unix)]
    {
        let Ok(path) = std::ffi::CString::new(file.as_os_str().as_bytes()) else {
            return false;
        };
        // SAFETY: path remains NUL-terminated during this call.
        file.is_file() && unsafe { libc::access(path.as_ptr(), libc::X_OK) == 0 }
    }
    #[cfg(not(unix))]
    {
        file.is_file()
    }
}

fn find(p: &Value) -> Option<PathBuf> {
    let cmd = text(&p["cmd"]);
    if cmd.contains('/') {
        let file = std::path::absolute(cmd).ok()?;
        return executable(&file).then_some(file);
    }
    for dir in std::env::split_paths(text(&p["path"])).filter(|d| !d.as_os_str().is_empty()) {
        let file = dir.join(cmd);
        if executable(&file) {
            return Some(file);
        }
    }
    if p["platform"] == "win32" {
        return None;
    }
    let shell = run(
        &json!({"cmd":p["shell"],"args":["-l","-i","-c",format!("command -v '{}'",cmd.replace('\'',"'\\''"))],"timeout":5000}),
    );
    if shell["code"] == 0
        && let Some(file) = text(&shell["stdout"])
            .trim()
            .lines()
            .next_back()
            .filter(|s| s.starts_with('/'))
    {
        return Some(file.into());
    }
    let file = Path::new(text(&p["home"])).join(".local/bin/droid");
    (cmd == "droid" && executable(&file)).then_some(file)
}
const LIMIT: usize = 16 * 1024 * 1024;
fn drain(mut pipe: impl Read + Send + 'static) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut bytes = vec![];
        let _ = (&mut pipe).take(LIMIT as u64 + 1).read_to_end(&mut bytes);
        bytes
    })
}
pub(super) fn run(p: &Value) -> Value {
    let mut cmd = Command::new(text(&p["cmd"]));
    cmd.args(list(&p["args"]).iter().map(text))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(env) = p["env"].as_object() {
        cmd.env_clear()
            .envs(env.iter().map(|(key, v)| (key, text(v))));
    }
    #[cfg(unix)]
    cmd.process_group(0);
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => return json!({"code":-1,"stdout":"","stderr":e.to_string()}),
    };
    let out = drain(child.stdout.take().unwrap());
    let err = drain(child.stderr.take().unwrap());
    let timeout = Duration::from_millis(p["timeout"].as_u64().unwrap_or(30000));
    let start = Instant::now();
    let code = loop {
        if out.is_finished() && err.is_finished() {
            match child.try_wait() {
                Ok(Some(status)) => break status.code().unwrap_or(-1),
                Ok(None) => {}
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break -1;
                }
            }
        }
        if start.elapsed() >= timeout {
            // SAFETY: child leads a new process group, not reaped yet.
            #[cfg(unix)]
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.kill();
            let _ = child.wait();
            return json!({"code":-1,"stdout":"","stderr":"Command timed out."});
        }
        thread::sleep(Duration::from_millis(10));
    };
    let out = out.join().unwrap_or_default();
    let err = err.join().unwrap_or_default();
    if out.len() > LIMIT || err.len() > LIMIT {
        return json!({"code":-1,"stdout":"","stderr":"Command output exceeded the limit."});
    }
    json!({"code":code,"stdout":String::from_utf8_lossy(&out),"stderr":String::from_utf8_lossy(&err)})
}
pub(super) fn supported(p: &Value) -> bool {
    matches!(text(&p["platform"]), "darwin" | "linux")
        && matches!(text(&p["arch"]), "x64" | "arm64")
}
pub(super) fn version(s: &str) -> Option<&str> {
    static VERSION: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?-u)\b\d+\.\d+\.\d+(?:[-+][\w.-]+)?\b").unwrap());
    VERSION.find(s).map(|m| m.as_str())
}
pub(super) fn call(action: &str, p: Value) -> Result<Value, String> {
    match action {
        "cli.find" => Ok(json!(find(&p))),
        "cli.run" => Ok(run(&p)),
        "cli.supported" => Ok(json!(supported(&p))),
        "cli.version" => Ok(json!(version(text(&p)))),
        "cli.target" => {
            let platform = text(&p["platform"]);
            let arch = text(&p["arch"]);
            if !supported(&p) {
                return Err(format!(
                    "Droid Office can't install Droid on {platform} {arch}."
                ));
            }
            let arch = if arch == "arm64" {
                arch
            } else {
                let avx = if platform == "linux" {
                    let info = p["info"]
                        .as_str()
                        .map(String::from)
                        .unwrap_or_else(|| fs::read_to_string("/proc/cpuinfo").unwrap_or_default());
                    info.to_ascii_lowercase().contains("avx2")
                } else {
                    text(&p["info"]).lines().any(|line| {
                        line.split_once("machdep.cpu")
                            .is_some_and(|(_, tail)| tail.contains("AVX2"))
                    })
                };
                if avx { "x64" } else { "x64-baseline" }
            };
            Ok(json!({"os":platform,"arch":arch}))
        }
        _ => Err("Unknown CLI action".into()),
    }
}
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn no_shell_and_timeout() {
        let r = run(&json!({"cmd":"/bin/echo","args":["$HOME; echo hi"]}));
        assert_eq!(r["stdout"], "$HOME; echo hi\n");
        let r = run(&json!({"cmd":"/bin/sleep","args":["10"],"timeout":50}));
        assert_eq!(r["code"], -1);
    }
}
