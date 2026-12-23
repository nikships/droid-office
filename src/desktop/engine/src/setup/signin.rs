use super::*;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use url::Url;

fn doctor(stdout: &str) -> Value {
    let json: Value = stdout
        .find('{')
        .and_then(|i| serde_json::from_str(&stdout[i..]).ok())
        .unwrap_or_default();
    let auth = list(&json["results"])
        .iter()
        .filter(|r| text(&r["id"]).starts_with("auth."));
    if !auth.clone().any(|r| r["id"] == "auth.verify") {
        return json!({"signedIn":null,"account":null});
    }
    let yes = auth
        .clone()
        .all(|r| r["id"] == "auth.workosRefresh" || r["status"] == "pass");
    let account = if yes {
        auth.rev().find_map(|r| {
            text(&r["detail"])
                .split_once("authenticated as ")?
                .1
                .split_whitespace()
                .next()
                .map(|s| s.trim_end_matches(['.', ',', ';']))
        })
    } else {
        None
    };
    json!({"signedIn":yes,"account":account})
}
fn from_screen(s: &str) -> Option<Value> {
    static CODE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"enter code\s+([A-Z0-9]{4}-[A-Z0-9]{4})(?-u:\b)").unwrap());
    static VISIT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"please visit\s+(https://\S+?)\s+and enter code").unwrap());
    let code = CODE.captures(s)?;
    let visit = VISIT.captures(s);
    let mut url = Url::parse(
        visit
            .as_ref()
            .map_or("https://auth.factory.ai/device", |m| &m[1]),
    )
    .ok()?;
    if !url.query_pairs().any(|(k, _)| k == "user_code") {
        url.query_pairs_mut().append_pair("user_code", &code[1]);
    }
    Some(json!({"code":&code[1],"url":url.as_str()}))
}
fn from_shim(dir: &Path) -> Option<Value> {
    let path = dir.join("opened.txt");
    if path.is_symlink() || path.metadata().ok()?.len() > 65536 {
        return None;
    }
    fs::read_to_string(path)
        .ok()?
        .split_whitespace()
        .find_map(|s| {
            let url = Url::parse(s).ok()?;
            let (_, code) = url
                .query_pairs()
                .find(|(k, v)| k == "user_code" && !v.is_empty())?;
            (url.scheme() == "https").then(|| json!({"code":code,"url":url.as_str()}))
        })
}
fn workspace(p: &Value) -> io::Result<(tempfile::TempDir, Value)> {
    let dir = tempfile::Builder::new()
        .prefix("droid-office-signin-")
        .tempdir_in(text(&p["root"]))?;
    let bin = dir.path().join("bin");
    fs::create_dir(&bin)?;
    let opened = dir.path().join("opened.txt");
    let shim = format!(
        "#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{}'\n",
        opened.to_string_lossy().replace('\'', "'\\''")
    );
    for name in ["open", "xdg-open"] {
        let path = bin.join(name);
        fs::write(&path, &shim)?;
        #[cfg(unix)]
        fs::set_permissions(path, fs::Permissions::from_mode(0o755))?;
    }
    let path = std::env::join_paths(
        std::iter::once(bin.clone())
            .chain(std::env::split_paths(text(&p["path"])).filter(|d| !d.as_os_str().is_empty())),
    )
    .map_err(io::Error::other)?;
    let result =
        json!({"cwd":dir.path(),"env":{"BROWSER":bin.join("open"),"PATH":path.to_string_lossy()}});
    Ok((dir, result))
}
impl Setup {
    pub(super) fn signin(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match action {
            "signin.doctor" => Ok(doctor(text(&p))),
            "signin.screen" => Ok(json!(from_screen(text(&p)))),
            "signin.start" => {
                let (dir, result) = workspace(&p).map_err(|e| e.to_string())?;
                self.workspace = Some(dir);
                self.state = json!({"pressed":false,"shown":false});
                Ok(result)
            }
            "signin.end" => {
                self.workspace.take();
                Ok(Value::Null)
            }
            "signin.look" => {
                static LOGIN: LazyLock<Regex> =
                    LazyLock::new(|| Regex::new(r"(?-u)\bLogin\b").unwrap());
                let Some(dir) = &self.workspace else {
                    return Ok(Value::Null);
                };
                let screen = text(&p);
                let press = self.state["pressed"] != true
                    && screen
                        .split_once("Please login with your Factory account to continue")
                        .is_some_and(|(_, rest)| LOGIN.is_match(rest));
                if press {
                    self.state["pressed"] = json!(true)
                }
                let mut result = json!({"press":press});
                if self.state["pressed"] == true
                    && self.state["shown"] != true
                    && let Some(found) = from_shim(dir.path()).or_else(|| from_screen(screen))
                {
                    result["found"] = found;
                    self.state["shown"] = json!(true);
                }
                Ok(result)
            }
            "signin.pressed" => Ok(self.state["pressed"].clone()),
            "signin.shown" => Ok(self.state["shown"].clone()),
            _ => Err("Unknown sign-in action".into()),
        }
    }
}
