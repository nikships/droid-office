//! Stateful effect protocol. The host hands back results only while it still
//! owns the card. Never store tools' environment variables in the state.
use super::*;
use std::{fs, io};

#[derive(Default, PartialEq, Debug, Clone, Copy)]
enum Stage {
    #[default]
    Idle,
    Tools,
    Prime,
    Clone,
    Install,
    Compile,
    Load,
    Publish,
}
#[derive(Default)]
pub(super) struct Build {
    job: Whiteboard,
    owner: Value,
    stage: Stage,
    first: bool,
    sig: Value,
    lock: Value,
    rel: Value,
    log: Value,
    install_ms: u64,
    build_ms: u64,
}
fn owner(link: &Value) -> Value {
    if !app(link) {
        return Value::Null;
    }
    json!([link["path"], link["author"]["kind"], link["author"]["id"]])
}
fn update(p: &Value, state: &str, log: Value) -> Value {
    let mut link = p["link"].clone();
    let mut build = json!({"state":state,"at":p["at"]});
    if !s(&log).is_empty() {
        build["log"] = log;
    }
    if state != "off" {
        link["status"] = json!("ok");
        if let Some(obj) = link.as_object_mut() {
            obj.remove("reason");
        }
    }
    link["app"]["build"] = build;
    link
}
fn outcome(cmd: &str, r: &Value, ms: u64) -> Option<String> {
    if r["timedOut"] == true {
        return Some(format!(
            "{cmd} took longer than {} s and was stopped.",
            ms.saturating_add(500) / 1000
        ));
    }
    if let Some(signal) = r["signal"].as_str() {
        return Some(format!("{cmd} was killed ({signal})."));
    }
    if r["code"] == 0 {
        return None;
    }
    if r["code"].is_null() && !s(&r["error"]).is_empty() {
        return Some(format!("{cmd} couldn't start: {}", s(&r["error"])));
    }
    Some(format!("{cmd} exited with code {}.", r["code"]))
}
impl Build {
    fn fail(&mut self, p: &Value, why: &str) -> Result<Value, String> {
        let log = self.job.call(
            "cleanLog",
            json!({"raw":format!("{why}\n\n{}",s(&self.log))}),
        )?;
        let streak = self.job.call("job.failed", Value::Null)?;
        let author = &p["link"]["author"];
        let notify =
            streak != true && !(author["kind"] == "worker" && author["id"] == "orchestrator");
        Ok(
            json!({"kind":"failed","link":update(p,"failed",log),"first":self.first,"notify":notify,"why":why}),
        )
    }
    fn notice(&mut self, p: &Value) -> Result<Value, String> {
        let output = self.job.call("cleanLog", json!({"raw":s(&self.log)}))?;
        let mut line = self.job.call("errorLine", json!({"log":output}))?;
        if s(&line).is_empty() {
            line = self.job.call("errorLine", json!({"log":p["why"]}))?
        }
        let mut why = s(&p["why"]).to_owned();
        if why != s(&line) {
            why.push('\n');
            why.push_str(s(&line));
        }
        let id = s(&p["card"]);
        let title = p["title"].as_str().unwrap_or(id);
        let dropped = if p["dropped"] == true {
            ", and it wasn't opened beside the owner"
        } else {
            ""
        };
        let dir = s(&p["dir"]);
        Ok(json!(format!(
            "Droid Office notice: app card \"{title}\" ({id}) failed to build\n{why}\nThe card keeps its last good build{dropped}. Read the whole log with whiteboard_read {{ cards: [\"{id}\"] }}, fix {dir}, and save: the office rebuilds by itself. You hear about this streak only once."
        )))
    }
    fn install(&mut self) -> Value {
        self.stage = Stage::Install;
        json!({"kind":"run","args":["ci","--include=dev","--prefer-offline","--no-audit","--no-fund"],"timeoutMs":self.install_ms})
    }
    fn compile(&mut self, p: &Value) -> Result<Value, String> {
        let dir = &p["link"]["path"];
        if self.lock.is_string() {
            self.job.call("mark", json!({"dir":dir,"lock":self.lock}))?;
        }
        self.rel = self
            .job
            .call("prepare", json!({"dir":dir,"gen":p["gen"]}))?;
        self.stage = Stage::Compile;
        Ok(
            json!({"kind":"run","args":["run","build","--","--outDir",self.rel,"--emptyOutDir"],"timeoutMs":self.build_ms,"link":update(p,"building",Value::Null)}),
        )
    }
    fn tools(&mut self, p: &Value) -> Result<Value, String> {
        if let Some(why) = p["reason"].as_str() {
            return self.fail(p, why);
        }
        let link = &p["link"];
        let dir = Path::new(s(&link["path"]));
        let install = self.job.call(
            "needsInstall",
            json!({"dir":dir,"platform":p["platform"],"arch":p["arch"]}),
        )?;
        if install != true {
            return self.compile(p);
        }
        let marker = dir.join(".office-installed");
        if let Err(e) = fs::remove_file(&marker)
            && e.kind() != io::ErrorKind::NotFound
        {
            // unlink returns EPERM for a directory on Darwin and EISDIR on
            // Linux. Diagnose the entry itself without following symlinks.
            if marker.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                return Err("The install marker .office-installed is a directory.".into());
            }
            return Err(e.to_string());
        }
        self.lock = self
            .job
            .call("digest", json!({"file":dir.join("package-lock.json")}))?;
        let mut effect = if self.lock.is_string()
            && !s(&p["cacheDir"]).is_empty()
            && !s(&p["template"]).is_empty()
            && matches!(s(&p["platform"]), "darwin" | "linux")
            && self.lock
                == self.job.call(
                    "digest",
                    json!({"file":Path::new(s(&p["template"])).join("template-lock.json")}),
                )? {
            self.stage = Stage::Prime;
            json!({"kind":"prime","template":p["template"],"lock":self.lock,"timeoutMs":self.install_ms})
        } else {
            self.install()
        };
        if link["app"]["build"]["state"] != "installing" {
            effect["link"] = update(p, "installing", Value::Null);
        }
        Ok(effect)
    }
    fn advance(&mut self, p: &Value) -> Result<Value, String> {
        let dir = Path::new(s(&p["link"]["path"]));
        let result = &p["result"];
        match self.stage {
            Stage::Idle => Err("No app build in progress".into()),
            Stage::Tools => self.tools(p),
            Stage::Prime => {
                if s(&p["cached"]).is_empty() {
                    return Ok(self.install());
                }
                self.stage = Stage::Clone;
                Ok(json!({"kind":"clone","src":p["cached"],"dst":dir.join("node_modules")}))
            }
            Stage::Clone => {
                if p["cloned"] == true {
                    self.compile(p)
                } else {
                    Ok(self.install())
                }
            }
            Stage::Install | Stage::Compile => {
                let building = self.stage == Stage::Compile;
                if building && p["enabled"] != true {
                    return Ok(json!({"kind":"done"}));
                }
                let (cmd, ms) = if building {
                    ("npm run build", self.build_ms)
                } else {
                    ("npm ci", self.install_ms)
                };
                self.log = result["output"].clone();
                if let Some(why) = outcome(cmd, result, ms) {
                    return self.fail(p, &why);
                }
                if !building {
                    self.log = Value::Null;
                    return self.compile(p);
                }
                let rel = s(&self.rel);
                if self.job.call("ready", json!({"dir":dir,"rel":rel}))? != true {
                    return self.fail(p,&format!("The build exited 0 but wrote nothing to {rel}: the `build` script must end in `vite build` (the office appends --outDir)."));
                }
                self.stage = Stage::Load;
                Ok(json!({"kind":"load","dir":dir.join(rel)}))
            }
            Stage::Load | Stage::Publish => {
                if let Some(reason) = p["reason"].as_str() {
                    return self.fail(p, &format!("The build can't go on the card: {reason}"));
                }
                if self.stage == Stage::Publish {
                    self.job.call("job.success", Value::Null)?;
                    return Ok(json!({"kind":"done","first":self.first}));
                }
                let mut link = update(p, "ok", Value::Null);
                link["app"] = json!({"builtSig":self.sig,"build":link["app"]["build"]});
                let mut content = p["content"].clone();
                content["format"] = json!("app");
                let card = &p["card"];
                self.stage = Stage::Publish;
                Ok(
                    json!({"kind":"publish","ops":[{"op":"card.content","card":card,"content":content,"viaLink":true},{"op":"card.link","card":card,"link":link}]}),
                )
            }
        }
    }
    fn start(&mut self, p: &Value) -> Result<Value, String> {
        let link = &p["link"];
        let plan = self.job.call(
            "job.plan",
            json!({"dir":link["path"],"link":link,"enabled":p["enabled"]}),
        )?;
        let mut done = json!({"kind":"done"});
        match s(&plan["state"]) {
            "run" => {
                self.stage = Stage::Tools;
                self.first = plan["first"] == true;
                self.sig = plan["sig"].clone();
                self.build_ms = p["buildMs"].as_u64().ok_or("Missing build timeout")?;
                self.install_ms = p["installMs"].as_u64().ok_or("Missing install timeout")?;
                return Ok(json!({"kind":"tools"}));
            }
            "broken" => {
                let mut broken = link.clone();
                broken["status"] = json!("broken");
                broken["reason"] = plan["reason"].clone();
                done["broken"] = broken;
            }
            state @ ("off" | "ok") => done["link"] = update(p, state, Value::Null),
            _ => {}
        }
        Ok(done)
    }
    pub(super) fn call(&mut self, action: &str, p: &Value) -> Result<Value, String> {
        match action {
            "init" => {
                self.owner = owner(&p["link"]);
                self.job.call(
                    "job.init",
                    json!({"failed":p["link"]["app"]["build"]["state"]=="failed"}),
                )
            }
            "live" => Ok(json!(self.owner == owner(&p["link"]))),
            "changed" => self.job.call("job.changed", p.clone()),
            "settle" => self.job.call("job.settle", json!({"dir":self.owner[0]})),
            "start" | "advance" if self.owner.is_null() || self.owner != owner(&p["link"]) => {
                Ok(json!({"kind":"done"}))
            }
            "start" => self.start(p),
            "advance" => self.advance(p),
            "crash" => {
                self.first = s(&p["link"]["app"]["builtSig"]).is_empty();
                self.log = Value::Null;
                self.fail(p, s(&p["why"]))
            }
            "notice" => self.notice(p),
            "off" => Ok(update(p, "off", Value::Null)),
            "finish" => {
                self.stage = Stage::Idle;
                self.lock = Value::Null;
                self.log = Value::Null;
                let rel = self.rel.take();
                let rerun = self.job.call("job.finish", Value::Null)?;
                if rel.is_string() {
                    self.job
                        .call("cleanup", json!({"dir":self.owner[0],"rel":rel}))?;
                }
                Ok(rerun)
            }
            _ => Err(format!("Unknown app event {action}")),
        }
    }
}
