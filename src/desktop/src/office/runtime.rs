use std::{
    collections::HashMap,
    env,
    fs::{self, OpenOptions},
    io::{self, Read},
    os::{
        fd::OwnedFd,
        unix::{fs::OpenOptionsExt, net::UnixStream},
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

// Shell startup files can block, emit banners, or leave stdout open in a descendant.
// Read incrementally with a deadline, even after the direct child has exited.
pub(super) fn capture(
    command: &mut Command,
    seconds: u64,
    cancelled: &AtomicBool,
) -> Option<String> {
    let (mut rx, tx) = UnixStream::pair().ok()?;
    rx.set_nonblocking(true).ok()?;
    let mut child = command
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(OwnedFd::from(tx))
        .spawn()
        .ok()?;
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut output = Vec::new();
    let mut buf = [0; 16384];
    while !cancelled.load(Ordering::Relaxed)
        && Instant::now() < deadline
        && output.len() < 8 * 1024 * 1024
    {
        let status = match child.try_wait() {
            Ok(status) => status,
            Err(_) => break,
        };
        match rx.read(&mut buf) {
            Ok(0) => (),
            Ok(n) => {
                output.extend_from_slice(&buf[..n]);
                continue;
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => (),
            Err(_) => break,
        }
        if let Some(status) = status {
            return status
                .success()
                .then(|| String::from_utf8_lossy(&output).into_owned());
        }
        thread::sleep(Duration::from_millis(20));
    }
    let _ = child.kill();
    let _ = child.wait();
    None
}

type Environment = HashMap<String, String>;
const BEGIN: &str = "__DROID_OFFICE_ENV_BEGIN__";
const END: &str = "__DROID_OFFICE_ENV_END__";

fn merge_env(mut app: Environment, output: &str, home: &Path) -> Environment {
    let old_path = app.remove("PATH").unwrap_or_default();
    let fenced = output
        .rsplit_once(BEGIN)
        .and_then(|(_, s)| s.split_once(END))
        .map_or("", |(s, _)| s);
    for pair in fenced.split('\0') {
        let Some((name, value)) = pair.split_once('=') else {
            continue;
        };
        if name.is_empty()
            || name.starts_with(|c: char| c.is_ascii_digit())
            || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            || matches!(
                name,
                "PWD" | "OLDPWD" | "SHLVL" | "_" | "ELECTRON_RUN_AS_NODE"
            )
        {
            continue;
        }
        app.insert(name.into(), value.into());
    }
    let mut paths = Vec::new();
    let login = app.remove("PATH").unwrap_or_default();
    let known = [
        ".local/bin",
        ".factory/bin",
        "/opt/homebrew/bin",
        "/opt/homebrew/sbin",
        "/usr/local/bin",
        ".npm-global/bin",
        ".bun/bin",
        ".cargo/bin",
        "go/bin",
        ".volta/bin",
        ".asdf/shims",
    ];
    for dir in env::split_paths(&login)
        .chain(env::split_paths(&old_path))
        .chain(known.map(|p| home.join(p)))
    {
        if !dir.as_os_str().is_empty() && !paths.contains(&dir) {
            paths.push(dir);
        }
    }
    let path = env::join_paths(paths).unwrap_or_else(|_| old_path.into());
    app.insert("PATH".into(), path.to_string_lossy().into_owned());
    if ["LANG", "LC_ALL", "LC_CTYPE"]
        .iter()
        .all(|&k| app.get(k).is_none_or(String::is_empty))
    {
        app.insert("LANG".into(), "en_US.UTF-8".into());
    }
    // Reserve IPC for the direct office child, even when the host itself was
    // launched from an npm job or a shell with stale Node channel variables.
    for name in [
        "NODE_CHANNEL_FD",
        "NODE_CHANNEL_SERIALIZATION_MODE",
        "ELECTRON_RUN_AS_NODE",
    ] {
        app.remove(name);
    }
    app
}

fn desktop_env(cancelled: &AtomicBool) -> &'static Environment {
    static ENVIRONMENT: OnceLock<Environment> = OnceLock::new();
    ENVIRONMENT.get_or_init(|| {
        let shell = env::var_os("SHELL").unwrap_or_else(|| "/bin/zsh".into());
        let cmd = format!("printf '%s' '{BEGIN}'; /usr/bin/env -0; printf '%s' '{END}'");
        let output =
            capture(Command::new(shell).args(["-ilc", &cmd]), 8, cancelled).unwrap_or_default();
        let app = env::vars_os()
            .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
            .collect();
        merge_env(app, &output, &env::home_dir().unwrap_or_default())
    })
}

fn paths() -> io::Result<(PathBuf, PathBuf)> {
    let exe = env::current_exe()?;
    if let Some(dir) = exe.parent().filter(|p| p.ends_with("Contents/MacOS")) {
        let contents = dir.parent().unwrap();
        Ok((contents.join("Helpers"), contents.join("Resources/app")))
    } else {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()?;
        Ok((root.join("native/quick-send/build"), root))
    }
}

#[cfg(target_os = "macos")]
pub fn quick_send(data: &Path, isolated: bool) -> Result<(), String> {
    let (helpers, _) = paths().map_err(|e| e.to_string())?;
    let mut open = Command::new("/usr/bin/open");
    if isolated {
        open.arg("-n");
    }
    open.arg(helpers.join("Droid Quick Send.app"));
    if isolated {
        open.arg("--args")
            .arg(format!("--user-data-dir={}", data.display()));
    }
    let result = open.output().map_err(|e| e.to_string())?;
    if result.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&result.stderr).into_owned())
    }
}

pub(super) struct Runtime {
    pub node: PathBuf,
    pub cli: PathBuf,
}

impl Runtime {
    pub fn discover() -> io::Result<Self> {
        let (helpers, root) = paths()?;
        let node = if helpers.ends_with("Contents/Helpers") {
            helpers.join("node")
        } else {
            env::split_paths(&env::var_os("PATH").unwrap_or_default())
                .map(|p| p.join("node"))
                .find(|p| p.is_file())
                .ok_or_else(|| {
                    io::Error::new(io::ErrorKind::NotFound, "Node is missing from PATH")
                })?
        };
        Ok(Self {
            node,
            cli: root.join("bin/droid-office.js"),
        })
    }

    pub fn command(&self, log: &Path, cancelled: &AtomicBool) -> io::Result<Command> {
        fs::create_dir_all(log.parent().unwrap())?;
        let out = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(log)?;
        let mut command = Command::new(&self.node);
        command
            .arg(&self.cli)
            .env_clear()
            .envs(desktop_env(cancelled))
            .stdin(Stdio::null())
            .stdout(out.try_clone()?)
            .stderr(out);
        Ok(command)
    }

    pub fn install_browser(&self, logs: &Path, cancelled: &AtomicBool) {
        static INSTALL: std::sync::Once = std::sync::Once::new();
        INSTALL.call_once(|| {
            let Ok(mut command) = self.command(&logs.join("browser.log"), cancelled) else {
                return;
            };
            thread::spawn(move || {
                let _ = command.args(["browser", "install"]).status();
            });
        });
    }
}

#[cfg(target_os = "macos")]
pub fn startup_check() -> Result<String, String> {
    let runtime = Runtime::discover().map_err(|e| e.to_string())?;
    let dist = runtime
        .cli
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("dist/server/server/cli.js");
    for path in [&runtime.node, &runtime.cli, &dist] {
        if !path.is_file() {
            return Err(format!("Missing {}", path.display()));
        }
    }
    capture(
        Command::new(&runtime.node).arg("--version"),
        5,
        &AtomicBool::new(false),
    )
    .map(|s| s.trim().to_owned())
    .ok_or_else(|| format!("Could not run {}", runtime.node.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn login_environment() {
        let app = Environment::from([
            ("PATH".into(), "/bin:/usr/bin".into()),
            ("EDITOR".into(), "nano".into()),
        ]);
        let output = format!(
            "banner{BEGIN}BAD=x\0{END}{BEGIN}PATH=/usr/bin:/opt/node\0EDITOR=vim\0NOTE=a=b\nc\0BAD-NAME=x\0SHLVL=2\0NODE_CHANNEL_FD=7\0{END}trailer"
        );
        let env = merge_env(app, &output, Path::new("/home/me"));
        assert!(env["PATH"].starts_with("/usr/bin:/opt/node:/bin:/home/me/.local/bin:"));
        assert_eq!(env["EDITOR"], "vim");
        assert_eq!(env["NOTE"], "a=b\nc");
        assert_eq!(env["LANG"], "en_US.UTF-8");
        for key in ["BAD", "BAD-NAME", "SHLVL", "NODE_CHANNEL_FD"] {
            assert!(!env.contains_key(key));
        }
    }
}
