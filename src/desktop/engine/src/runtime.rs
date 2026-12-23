//! Source and packaged command-line policy. Environment and process handles
//! remain caller-owned so tests and multiple offices have isolated contexts.
use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};
mod config;
mod console;
mod files;

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn resolve(base: &Path, path: &str) -> PathBuf {
    let mut out = PathBuf::new();
    for part in base.join(path).components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

pub struct Runtime {
    closing: bool,
}
impl Runtime {
    pub fn new(_: Value) -> Result<Self, String> {
        Ok(Self { closing: false })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        Ok(match action {
            "home" => json!(config::home(&p)),
            "telemetry" => json!(config::telemetry(&p)),
            "dataDir" => json!(config::data_dir(&p)),
            "suggest" => json!(files::suggest(text(&p["userHome"]), text(&p["fallback"]))),
            "exclude" => {
                let _ = files::exclude(Path::new(text(&p)));
                Value::Null
            }
            "config" => config::load(&p).map_err(|e| e.to_string())?,
            "certificate" => files::certificate(&p).map_err(|e| e.to_string())?,
            "command" => {
                let argv = p.as_array().ok_or("expected argv")?;
                match argv.first().map(text) {
                    Some(name @ ("telemetry" | "prune" | "setup" | "browser")) => {
                        json!({"name":name,"args":argv[1..]})
                    }
                    _ => json!({"name":"serve","args":argv}),
                }
            }
            "startup" => {
                let mut options =
                    json!({"homeFloor":p["home"],"skillsDir":p["skillsDir"],"renders":true});
                if p["connected"] == true && !text(&p["socket"]).is_empty() {
                    options["hostSocket"] = p["socket"].clone();
                }
                for key in ["remoteMcp", "tailnetHttps", "guestSharing"] {
                    options[key] = json!(!matches!(
                        text(&p[key]).trim().to_ascii_lowercase().as_str(),
                        "0" | "off" | "false" | "no"
                    ));
                }
                json!({"options":options,"welcome":text(&p["project"]).is_empty()})
            }
            "error" => {
                if p["code"] == "EADDRINUSE" {
                    json!(format!(
                        "droid-office: port {} is already in use (try --port)",
                        p["port"]
                    ))
                } else {
                    json!(format!("droid-office: {}", text(&p["message"])))
                }
            }
            "banner" => json!(console::banner(&p)),
            "pairing" => console::pairing(&p)?,
            "signal" if self.closing => {
                if p == "SIGHUP" {
                    Value::Null
                } else {
                    json!({"exit":1})
                }
            }
            "signal" => {
                self.closing = true;
                let keep = p != "SIGINT";
                let line = if keep {
                    "\n  closing the office — workers keep running for the next one…"
                } else {
                    "\n  closing the office…"
                };
                json!({"keep":keep,"line":line,"delay":300})
            }
            _ => return Err(format!("unknown runtime action: {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_config_and_explicit_home_resolve_independently() {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().join("project");
        let data = cwd.join(".droid-office");
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(data.join("config.json"), "{}").unwrap();
        let mut p = json!({"cwd":cwd,"userHome":root.path(),"maxWorkerLimit":500,"argv":["--max-workers","5e1","--agent-args","--model \"a b\" ''","--home","../chosen"]});
        assert_eq!(config::data_dir(&p), data);
        let cfg = config::load(&p).unwrap();
        let config = &cfg["config"];
        assert_eq!(config["dir"], json!(root.path().join("chosen")));
        assert_eq!(config["maxWorkers"], 50);
        assert_eq!(config["agentArgs"], json!(["--model", "a b", ""]));
        p["officeHome"] = json!("../chosen");
        assert_eq!(
            config::data_dir(&p),
            root.path().join("chosen/.droid-office")
        );
        p["argv"] = json!(["--port", "65536"]);
        assert_eq!(config::load(&p).unwrap()["exit"], 2);
        p["argv"] = json!(["--max-workers", "1.5"]);
        assert_eq!(config::load(&p).unwrap()["exit"], 2);
    }

    #[test]
    fn no_pairing_secret_reaches_the_terminal_until_link_ready() {
        let mut plan = json!({"origin":"https://example.invalid","path":"/companion","token":"test-only","reason":"disabled"});
        assert_eq!(
            console::pairing(&plan).unwrap(),
            json!(["\n  Remote access: disabled"])
        );
        plan["link"] = json!("https://example.invalid/link");
        let lines = console::pairing(&plan).unwrap();
        assert!(text(&lines[0]).contains("https://example.invalid/companion?t=test-only"));
        let qr = text(&lines[1]);
        assert!(qr.lines().count() >= 12);
        assert!(qr.lines().all(
            |line| line.starts_with("  ") && line.chars().count() == qr.lines().count() * 2 + 1
        ));
    }
}
