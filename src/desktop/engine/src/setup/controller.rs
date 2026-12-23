//! Lifecycle of first-run setup. Return ordered UI effects to the caller.
use super::*;
fn read(dir: &Value) -> Value {
    let raw = load(&Path::new(text(dir)).join("setup.json"));
    if !raw["onboarded"].is_boolean() {
        return Value::Null;
    }
    let mut file = json!({"onboarded":raw["onboarded"]});
    if raw["at"].is_number() {
        file["at"] = raw["at"].clone()
    }
    file
}
fn auth(d: &mut Value, a: &Value) {
    d["signedIn"] = a["signedIn"].clone();
    d["account"] = a["account"].clone();
}
impl Setup {
    pub(super) fn restore_setup(&mut self) {
        let file = read(&self.config["dataDir"]);
        self.state = json!({"decided":!file.is_null(),"view":self.config["defaults"]});
        self.state["view"]["onboarded"] = json!(file["onboarded"] == true);
        self.state["view"]["droid"]["canInstall"] =
            json!(self.config["agentCmd"] == "droid" && cli::supported(&self.config));
    }
    pub(super) fn lifecycle(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if action == "setup.read" {
            return Ok(read(&p));
        }
        if self.config["mode"] != "setup" {
            return Err("Setup not initialized".into());
        }
        let mut effect = json!({});
        let mut send = false;
        let mut settle = false;
        let mut persist = false;
        let d = &mut self.state["view"]["droid"];
        match action {
            "setup.state" => return Ok(self.state["view"].clone()),
            "setup.check" => {
                d["error"] = Value::Null;
                if d["busy"].is_null() {
                    d["busy"] = json!("checking");
                    send = true
                }
            }
            "setup.path" => {
                if d["path"] != p["file"] {
                    d["path"] = p["file"].clone();
                    if p["first"] != true {
                        effect["agentChanged"] = d["path"].clone()
                    }
                }
                if d["path"].is_null() {
                    d["version"] = Value::Null;
                    auth(d, &Value::Null);
                    settle = true
                }
            }
            "setup.probe" => {
                d["version"] = p["version"].clone();
                if d["busy"] != "signing-in" {
                    auth(d, &p["auth"])
                }
                settle = true
            }
            "setup.checked" => {
                if p["error"].is_string() {
                    d["error"] = json!(format!("Couldn't check Droid: {}", text(&p["error"])))
                }
                if d["busy"] == "checking" {
                    d["busy"] = Value::Null
                }
                send = true;
            }
            "setup.latest" => {
                if p["latest"].is_string() && p["latest"] != d["latest"] {
                    d["latest"] = p["latest"].clone();
                    send = true
                }
            }
            "setup.install" | "setup.login" => {
                if matches!(text(&d["busy"]), "installing" | "signing-in") {
                    return Ok(effect);
                }
                send = true;
                d["error"] = Value::Null;
                if action == "setup.install" {
                    if d["canInstall"] != true {
                        let cmd = text(&self.config["agentCmd"]);
                        d["error"] = json!(if cmd == "droid" {
                            format!(
                                "Droid Office can't install Droid on {} {}. Install it yourself with: curl -fsSL https://app.factory.ai/cli | sh",
                                text(&self.config["platform"]),
                                text(&self.config["arch"])
                            )
                        } else {
                            format!(
                                "The office runs {cmd} (--agent), so it doesn't install Droid itself."
                            )
                        });
                    } else {
                        d["busy"] = json!("installing");
                        d["progress"] = json!(0);
                        effect["install"] = json!(true);
                        effect["version"] = d["latest"].clone();
                        self.state["shown"] = json!(0);
                    }
                } else if d["path"].is_null() {
                    d["error"] = json!("Install Droid first.")
                } else {
                    d["busy"] = json!("signing-in");
                    d["signIn"] = json!({"code":null,"url":null,"since":p["at"]});
                    effect["login"] = d["path"].clone()
                }
            }
            "setup.progress" => {
                let fraction = p["fraction"].as_f64().unwrap_or_default();
                d["progress"] = json!(fraction);
                if fraction - self.state["shown"].as_f64().unwrap_or_default() >= 0.02
                    || fraction == 1.0
                {
                    self.state["shown"] = json!(fraction);
                    send = true
                }
            }
            "setup.installed" => {
                d["path"] = p["file"].clone();
                d["version"] = p["version"].clone();
                effect["agentChanged"] = d["path"].clone();
                effect["toast"] = json!(format!("Droid {} installed.", text(&d["version"])));
            }
            "setup.installDone" => {
                if p["auth"].is_object() {
                    auth(d, &p["auth"]);
                    settle = true
                }
                if p["error"].is_string() {
                    d["error"] = p["error"].clone();
                    effect["error"] = d["error"].clone()
                }
                if d["busy"] == "installing" {
                    d["busy"] = Value::Null
                }
                remove(d, "progress");
                send = true;
            }
            "setup.code" => {
                if d["busy"] == "signing-in" {
                    d["signIn"]["code"] = p["code"].clone();
                    d["signIn"]["url"] = p["url"].clone();
                    send = true
                }
            }
            "setup.loginDone" => {
                d["busy"] = Value::Null;
                remove(d, "signIn");
                send = true;
                if p["auth"]["signedIn"] == true && p["cancelled"] != true {
                    auth(d, &p["auth"]);
                    settle = true;
                    if p["quiet"] != true {
                        let account = text(&d["account"]);
                        effect["toast"] = json!(if account.is_empty() {
                            "Droid is signed in.".to_owned()
                        } else {
                            format!("Droid is signed in as {account}.")
                        });
                    }
                } else if p["cancelled"] != true {
                    d["error"] = p["error"].clone();
                    effect["error"] = d["error"].clone();
                }
            }
            "setup.onboarded" => {
                if p["done"].is_boolean() {
                    self.state["view"]["onboarded"] = p["done"].clone();
                    persist = true;
                    send = true
                }
            }
            _ => return Err("Unknown setup transition".into()),
        }
        if settle && self.state["decided"] != true {
            let d = &self.state["view"]["droid"];
            if d["path"].is_null() || !d["signedIn"].is_null() {
                self.state["view"]["onboarded"] =
                    json!(d["path"].is_string() && d["signedIn"] == true);
                persist = true;
            }
        }
        if persist {
            self.state["decided"] = json!(true);
            if let Err(e) = save(
                &self.data("setup.json"),
                &json!({"onboarded":self.state["view"]["onboarded"],"at":p["at"]}),
            ) {
                effect["error"] = json!(format!("Couldn't save setup.json: {e}"));
            }
        }
        if send {
            effect["view"] = self.state["view"].clone()
        }
        Ok(effect)
    }
}
