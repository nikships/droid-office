//! Playwright owns the version manifest and matching installer. The office
//! selects a pinned revision, supervises the process, and classifies failures.
use super::*;
const SHELL: &str = "chromium-headless-shell";
const COMMAND: &str = "droid-office browser install";
fn revision(p: &Value) -> Result<PathBuf, String> {
    let id = text(p, "revision")?;
    if !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Invalid Chromium revision".into());
    }
    Ok(path(p, "folder")?.join(format!("chromium_headless_shell-{id}")))
}
fn locate(p: &Value) -> Result<Value, String> {
    let dir = revision(p)?;
    let installed = !text(p, "revision")?.is_empty() && dir.join("INSTALLATION_COMPLETE").is_file();
    let name = if cfg!(windows) {
        "chrome-headless-shell.exe"
    } else {
        "chrome-headless-shell"
    };
    let executable = installed
        .then(|| {
            fs::read_dir(dir).ok()?.flatten().find_map(|entry| {
                let file = entry.path().join(name);
                (entry.file_type().ok()?.is_dir() && file.is_file()).then_some(file)
            })
        })
        .flatten();
    Ok(json!({"installed":installed,"executable":executable}))
}
fn classify(p: &Value, install: bool) -> Value {
    let detail = p["detail"].as_str().unwrap_or_default().trim();
    let failure = |kind: &str, summary: &str, fix: &str| json!({"kind":kind,"summary":summary,"fix":fix,"detail":detail});
    if install {
        let network=pattern!(r"(?i)ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|Download fail|socket hang up|timed out|proxy|certificate").is_match(detail);
        let mut f = failure(
            "download-failed",
            if network {
                "Chromium couldn't be downloaded: the download server wasn't reachable."
            } else {
                "Chromium couldn't be downloaded."
            },
            &format!(
                "Check your network (a proxy goes in HTTPS_PROXY), then try again with:\n  {COMMAND}"
            ),
        );
        if detail.is_empty() {
            f["detail"] = json!("the download command failed without saying why")
        }
        return f;
    }
    if pattern!("(?i)Executable doesn't exist").is_match(detail){
 failure("not-installed","Chromium isn't downloaded yet, so cards can't be rendered.",&format!("Download it (about 100 MB, no admin rights needed) with:\n  {COMMAND}"))
 }else if p["platform"]=="linux"&&pattern!("(?i)No usable sandbox|setuid sandbox|SUID sandbox|Failed to move to new namespace|user namespace|apparmor").is_match(detail){
 failure("sandbox-blocked","Chromium's sandbox is blocked: this Linux restricts unprivileged user namespaces (Ubuntu 23.10 and later do, through AppArmor). The office never turns the sandbox off.","With admin rights, install an AppArmor profile for the browser (deploy/provision.sh does this on an AWS box):\n  droid-office browser apparmor-profile | sudo tee /etc/apparmor.d/droid-office-chromium\n  sudo apparmor_parser -r /etc/apparmor.d/droid-office-chromium")
 }else if pattern!("(?i)Running as root without --no-sandbox").is_match(detail){
 failure("sandbox-root","Chromium's sandbox doesn't run as root, and the office never turns the sandbox off.","Run the office as a regular user.")
 }else if pattern!("(?i)error while loading shared libraries|cannot open shared object file|Host system is missing dependencies|install-deps").is_match(detail){
 failure("missing-libraries","Chromium needs system libraries this machine does not have.",&format!("With admin rights, install them with:\n  {}",p["depsCommand"].as_str().unwrap_or_default()))
 }else{failure("other","Chromium did not start.","")}
}
fn profile(folder: &str) -> String {
    let mut escaped = String::new();
    for c in folder.trim_end_matches('/').chars() {
        if "\\\"*?[]{}^,".contains(c) {
            escaped.push('\\')
        }
        escaped.push(c)
    }
    let entry = |name: &str, glob: &str| {
        format!(
            "profile {name} \"{escaped}/{glob}\" flags=(unconfined) {{\n  userns,\n\n  include if exists <local/{name}>\n}}"
        )
    };
    format!(
        "# Droid Office: lets the Chromium the Whiteboard renders with use unprivileged user namespaces, which its sandbox needs.\nabi <abi/4.0>,\ninclude <tunables/global>\n\n{}\n\n{}\n",
        entry(
            "droid-office-chromium-shell",
            "chromium_headless_shell-*/*/chrome-headless-shell"
        ),
        entry("droid-office-chromium", "chromium-*/*/chrome")
    )
}
fn progress(line: &str, what: &mut String) -> Option<Value> {
    if let Some(m) = pattern!(r"([0-9]{1,3})% of ([0-9.]+ [KMG]iB)").captures(line) {
        return Some(
            json!({"phase":"downloading","percent":m[1].parse::<u32>().ok()?.min(100),"message":format!("Downloading {what}: {}% of {}",&m[1],&m[2])}),
        );
    }
    let clean = pattern!(r"\x1b\[[0-9;]*m").replace_all(line, "");
    let m = pattern!("Downloading (.+?)(?: from |$)").captures(&clean)?;
    *what = if pattern!("(?i)chrom").is_match(&m[1]) {
        "Chromium".into()
    } else {
        m[1].split(' ').next()?.to_owned()
    };
    Some(json!({"phase":"downloading","message":format!("Downloading {what}")}))
}
pub(super) fn call(op: &str, p: &Value) -> Result<Value, String> {
    Ok(match op {
        "command" => json!(COMMAND),
        "revision" => json!(revision(p)?),
        "locate" => return locate(p),
        "pinned" => {
            let list: Value = serde_json::from_slice(
                &fs::read(path(p, "package")?.join("browsers.json")).map_err(err)?,
            )
            .map_err(|e| e.to_string())?;
            let entry = list["browsers"]
                .as_array()
                .and_then(|list| list.iter().find(|v| v["name"] == SHELL))
                .ok_or_else(|| format!("playwright-core lists no {SHELL} to install"))?;
            json!({"revision":text(entry,"revision")?,"version":entry["browserVersion"].as_str().unwrap_or_default()})
        }
        "launchError" | "installError" => classify(p, op == "installError"),
        "profile" => json!(profile(text(p, "folder")?)),
        "progress" => {
            progress(text(p, "line")?, &mut text(p, "what")?.to_owned()).unwrap_or_default()
        }
        _ => return Err("Unknown browser operation".into()),
    })
}
pub fn run(
    token: &process::Cancellation,
    p: &Value,
    mut emit: impl FnMut(Value),
) -> Result<(), String> {
    let request = json!({"cmd":text(p,"node")?,"args":[text(p,"cli")?,"install","--only-shell","chromium"],"timeoutMs":900000,"browserPath":text(p,"folder")?});
    let mut what = "Chromium".to_owned();
    let mut pending = Vec::new();
    // Limit queued events, even if a proxy emits a very large response.
    let mut remaining = 512;
    let result = token.supervise(&request, |bytes| {
        for &b in bytes {
            if remaining == 0 {
                break;
            }
            if b == b'\r' || b == b'\n' {
                if !pending.is_empty()
                    && let Some(event) = progress(&String::from_utf8_lossy(&pending), &mut what)
                {
                    emit(event);
                    remaining -= 1
                }
                pending.clear();
            } else if pending.len() < 4096 {
                pending.push(b)
            }
        }
    })?;
    if result["timedOut"] == true {
        return Err("the download took more than 15 minutes and was stopped".into());
    }
    if result["code"] == 0 {
        return Ok(());
    }
    let mut log: Vec<_> = text(&result, "output")?.chars().rev().take(4000).collect();
    log.reverse();
    let tail = log.into_iter().collect::<String>();
    Err(if tail.trim().is_empty() {
        format!(
            "exit {}",
            if result["code"].is_null() {
                &result["signal"]
            } else {
                &result["code"]
            }
        )
    } else {
        tail.trim().to_owned()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn profile_launch_and_install_errors() {
        assert!(profile("/tmp/a*b/").contains(r"/tmp/a\*b/chromium_headless_shell-"));
        assert_eq!(
            classify(
                &json!({"platform":"linux","detail":"No usable sandbox!"}),
                false
            )["kind"],
            "sandbox-blocked"
        );
        assert_eq!(
            classify(&json!({"detail":"ENOTFOUND"}), true)["kind"],
            "download-failed"
        );
    }
    #[cfg(unix)]
    #[test]
    fn installer_fixture() {
        let temp = tempfile::tempdir().unwrap();
        let script = temp.path().join("fixture");
        fs::write(&script,r#"test "$PLAYWRIGHT_BROWSERS_PATH" = "/fixture" && test "$*" = "install --only-shell chromium" || exit 1
echo "Downloading Chrome headless shell from URL"
echo "55% of 10.2 MiB"
echo "failure reason" >&2
exit 1"#).unwrap();
        let mut events = vec![];
        let result = run(
            &process::Cancellation::default(),
            &json!({"node":"/bin/sh","cli":script,"folder":"/fixture"}),
            |e| events.push(e),
        );
        assert!(result.unwrap_err().ends_with("failure reason"));
        assert_eq!(
            events[1]["message"],
            "Downloading Chromium: 55% of 10.2 MiB"
        );
    }
}
