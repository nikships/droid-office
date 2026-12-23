//! Guest ACLs. The classifier is exhaustive at the TypeScript protocol boundary
//! and embedded in the native service. Unknown message types always fail closed.
use super::*;
use std::sync::LazyLock;

static RULES: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../../shared/guest-rules.json"))
        .expect("invalid guest rule table")
});
const ORCHESTRATOR: &str = "orchestrator";

fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn valid_id(s: &str) -> bool {
    !s.is_empty() && s.encode_utf16().count() <= 64
}
fn remove(v: &mut Value, key: &str) {
    if let Some(o) = v.as_object_mut() {
        o.remove(key);
    }
}
fn copy(out: &mut Value, from: &Value, keys: &[&str]) {
    for key in keys {
        if let Some(v) = from.get(key) {
            out[*key] = v.clone();
        }
    }
}

pub(super) struct Policy<'a> {
    grant: &'a Value,
    world: &'a Value,
    scope: &'static str,
    floors: Vec<String>,
    pub write: bool,
}
impl<'a> Policy<'a> {
    pub fn new(grant: &'a Value, world: &'a Value) -> Self {
        let preset = text(grant, "preset");
        Self {
            grant,
            world,
            scope: guests::scope(preset).unwrap_or("invalid"),
            floors: guests::floor_ids(grant, true),
            write: matches!(preset, "edit-office" | "edit-floor"),
        }
    }
    pub fn office(&self) -> bool {
        self.scope == "office"
    }
    pub fn single(&self) -> bool {
        self.scope == "worker"
    }
    pub fn open(&self, id: &str) -> bool {
        !id.is_empty() && self.world["open"][id] == true
    }
    pub fn lists(&self, floor: &str) -> bool {
        !floor.is_empty()
            && floor != "@roof"
            && match self.scope {
                "office" => true,
                "floor" => self.floors.iter().any(|s| s == floor),
                "worker" => self.grant["floorId"] == floor,
                _ => false,
            }
    }
    pub fn floor(&self, id: &str) -> bool {
        !self.single() && self.lists(id)
    }
    fn worker(&self, id: &str) -> &Value {
        &self.world["workers"][id]
    }
    pub fn floor_of(&self, id: &str) -> Option<&str> {
        self.worker(id)["floor"].as_str()
    }
    pub fn chat(&self, id: &str) -> bool {
        let worker = text(self.grant, "workerId");
        self.open(id)
            && self.lists(id)
            && (!self.single()
                || (!worker.is_empty()
                    && self.floor_of(worker) == Some(id)
                    && self.worker(worker)["kind"] != "shell"))
    }
    pub fn sees(&self, id: &str, floor: Option<&str>, named: &Value) -> bool {
        let live = self.worker(id);
        if id.is_empty() || named["kind"] == "shell" || live["kind"] == "shell" {
            return false;
        }
        if id == ORCHESTRATOR {
            return self.office();
        }
        if self.single() {
            return self.grant["workerId"] == id
                && floor.is_none_or(|f| self.grant["floorId"] == f);
        }
        if !floor.is_some_and(|f| self.floor(f)) {
            return false;
        }
        self.office()
            || (list(&live["repos"])
                .iter()
                .all(|id| id.as_str().is_some_and(|s| self.floor(s)))
                && list(&named["repos"])
                    .iter()
                    .all(|repo| self.floor(text(repo, "floor"))))
    }
    fn scoped_worker(&self, w: &Value, floor: Option<&str>) -> Option<Value> {
        let id = text(w, "id");
        self.sees(id, floor, w).then(|| self.info(w))
    }
    fn info(&self, w: &Value) -> Value {
        let mut output = w.clone();
        if !self.office()
            && let Some(repos) = output.get_mut("repos").and_then(Value::as_array_mut)
        {
            repos.retain(|repo| self.lists(text(repo, "floor")));
            if repos.is_empty() {
                remove(&mut output, "repos");
            }
        }
        output
    }
    fn admit(&self, msg: &Value, here: &str) -> Option<Value> {
        let t = text(msg, "t");
        let rule = &RULES["inbound"][t];
        let worker_id = text(
            msg,
            if t == "whiteboard.ping" {
                "worker"
            } else {
                "workerId"
            },
        );
        let write = match text(rule, "access") {
            "write" if self.write => true,
            "read" => false,
            "chat" if msg["floor"] == here && self.chat(here) => {
                return Some(
                    json!({"write":false,"audit":null,"target":{"kind":"floor","floorId":here}}),
                );
            }
            _ => return None,
        };
        let target = match text(&rule["target"], "kind") {
            "none" => json!({"kind":"none"}),
            "mission" if self.office() => json!({"kind":"missionControl"}),
            "worker" if worker_id == ORCHESTRATOR && self.office() => {
                json!({"kind":"missionControl"})
            }
            "worker" if valid_id(worker_id) => {
                let floor = self.floor_of(worker_id)?;
                if !self.open(floor) || !self.sees(worker_id, Some(floor), &Value::Null) {
                    return None;
                }
                json!({"kind":"worker","workerId":worker_id,"floorId":floor})
            }
            "floor" => {
                let floor = text(msg, "floor");
                if !valid_id(floor)
                    || !self.open(floor)
                    || !self.lists(floor)
                    || (self.single() && rule["move"] != true)
                {
                    return None;
                }
                json!({"kind":"floor","floorId":floor})
            }
            "here" if self.open(here) && self.floor(here) => {
                if t == "worker.spawn"
                    && (msg["kind"] == "shell"
                        || msg.get("repos").is_some_and(|v| {
                            !v.as_array().is_some_and(|rs| {
                                rs.iter().all(|r| {
                                    r.as_str().is_some_and(|id| self.open(id) && self.floor(id))
                                })
                            })
                        }))
                {
                    return None;
                }
                json!({"kind":"floor","floorId":here})
            }
            _ => return None,
        };
        Some(json!({"write":write,"audit":rule["audit"],"target":target}))
    }

    fn floors(&self, all: &Value) -> Value {
        Value::Array(
            list(all)
                .iter()
                .filter(|f| self.lists(text(f, "id")))
                .map(|f| {
                    let mut f = f.clone();
                    for key in ["lastVisitedAt", "lastWorkerAt", "hires"] {
                        remove(&mut f, key);
                    }
                    f["dir"] = json!("");
                    if self.single() {
                        for key in ["workers", "busy", "waiting"] {
                            f[key] = json!(0);
                        }
                    }
                    f
                })
                .collect(),
        )
    }
    fn workers(&self, view: &Value) -> Value {
        Value::Array(
            list(&view["workers"])
                .iter()
                .filter_map(|w| self.scoped_worker(w, view["floor"].as_str()))
                .collect(),
        )
    }
    fn building(&self, roster: &Value) -> Value {
        Value::Array(
            list(roster)
                .iter()
                .filter(|r| self.lists(text(r, "floor")))
                .map(|r| {
                    let pulls = if self.floor(text(r, "floor")) {
                        r["pulls"].clone()
                    } else {
                        json!([])
                    };
                    json!({"floor":r["floor"],"workers":self.workers(r),"pulls":pulls})
                })
                .collect(),
        )
    }
    fn view(&self, view: &Value) -> Value {
        let empty = json!({"items":[],"fetchedAt":0,"loading":false});
        let mut out = json!({"floor":null,"project":null,"workers":[],"issues":empty,"pulls":empty,
            "pipelines":{"runs":[],"workflows":[],"fetchedAt":0,"loading":false},"jira":{},"jiraBoard":null});
        let id = text(view, "floor");
        if !self.open(id) || !self.lists(id) {
            return out;
        }
        out["floor"] = json!(id);
        out["workers"] = self.workers(view);
        let project = &view["project"];
        if project.is_object() {
            let mut safe = json!({"dir":"","agentCmd":""});
            copy(&mut safe, project, &["name", "forge"]);
            if !text(project, "branch").is_empty() {
                safe["branch"] = project["branch"].clone()
            }
            out["project"] = safe;
        }
        if self.floor(id) {
            copy(&mut out, view, &["issues", "pulls", "pipelines"]);
        }
        out
    }
    fn mission(&self, state: &Value) -> Option<Value> {
        if !self.office() || !state["orchestrator"].is_object() {
            return None;
        }
        let mut agent = state["orchestrator"].clone();
        agent["settings"] = json!({"on":agent["settings"]["on"]});
        remove(&mut agent, "blockedPane");
        if text(&agent, "blocked").is_empty() {
            remove(&mut agent, "blocked");
        } else {
            agent["blocked"] = json!("Not available right now");
        }
        Some(json!({"orchestrator":agent,"bots":[]}))
    }
    fn arrival(&self, msg: &Value) -> Value {
        let mut out = self.view(msg);
        out["t"] = msg["t"].clone();
        out["arrival"] = if msg["arrival"]["floor"] == out["floor"] {
            msg["arrival"].clone()
        } else {
            json!({"floor":null})
        };
        if msg["t"] == "welcome" {
            copy(
                &mut out,
                msg,
                &[
                    "connection",
                    "version",
                    "workerAnswerMultiSelect",
                    "threadActions",
                    "guest",
                ],
            );
            out["floors"] = self.floors(&msg["floors"]);
            if self.write {
                copy(&mut out, msg, &["hiddenModels", "hideNativeModels"]);
            }
            if msg["building"].is_array() {
                out["building"] = self.building(&msg["building"]);
            }
            if let Some(mission) = self.mission(&msg["missionControl"]) {
                out["missionControl"] = mission;
            }
        }
        out
    }

    // true means reuse the original frame. Redacted frames are returned as
    // objects and null discards the frame without touching its sender.
    fn outbound(&self, msg: &Value, ctx: &Value) -> Option<Value> {
        let t = text(msg, "t");
        let rule = &RULES["outbound"][t];
        let context = ctx["floor"].as_str();
        let all_named = |fallback: Option<&str>| {
            list(&ctx["about"]).iter().all(|w| {
                let id = text(w, "id");
                self.sees(id, self.floor_of(id).or(fallback), w)
            })
        };
        let pass = Value::Bool(true);
        match text(rule, "pass") {
            "always" => Some(pass),
            "worker" => {
                let id = match t {
                    "changes" => text(&msg["state"], "workerId"),
                    "whiteboard.pinged" => text(msg, "worker"),
                    _ => text(msg, "workerId"),
                };
                let floor = if t == "building.remove" {
                    msg["floor"].as_str()
                } else {
                    None
                }
                .or_else(|| self.floor_of(id))
                .or(context);
                ((rule["write"] != true || self.write)
                    && all_named(floor)
                    && self.sees(id, floor, &Value::Null))
                .then_some(pass)
            }
            "floor" => {
                let floor = if matches!(t, "building.pulls" | "whiteboard" | "whiteboard.rendered")
                {
                    msg["floor"].as_str()
                } else {
                    None
                }
                .or(context)
                .unwrap_or_else(|| text(ctx, "here"));
                (self.open(floor) && self.floor(floor)).then_some(pass)
            }
            "redact" => match t {
                "welcome" | "floor.enter" => Some(self.arrival(msg)),
                "floors" => Some(json!({"t":"floors","floors":self.floors(&msg["floors"])})),
                "missionControl" => Some(json!({"t":t,"state":self.mission(&msg["state"])?})),
                "worker.update" | "building.worker" => {
                    let worker = &msg["worker"];
                    let floor = if t == "building.worker" {
                        msg["floor"].as_str()
                    } else {
                        self.floor_of(text(worker, "id")).or(context)
                    };
                    let safe = self.scoped_worker(worker, floor)?;
                    let mut out = msg.clone();
                    out["worker"] = safe;
                    Some(out)
                }
                "chat.snapshot" | "chat.owner" | "chat.message" | "chat.presence" => {
                    (ctx["here"] == msg["floor"] && self.chat(text(msg, "floor"))).then_some(pass)
                }
                "toast" if all_named(context) => {
                    if let Some(id) = msg.get("workerId") {
                        let id = id.as_str()?;
                        return self
                            .sees(id, self.floor_of(id).or(context), &Value::Null)
                            .then_some(pass);
                    }
                    (ctx["via"] == "direct"
                        || ctx["via"] == "floor" && self.floor(text(ctx, "floor")))
                    .then_some(pass)
                }
                "models.hidden" if self.write => Some(pass),
                _ => None,
            },
            _ => None,
        }
    }
}

pub(super) fn call(action: &str, p: &Value) -> Reply {
    let g = Policy::new(&p["grant"], &p["world"]);
    let floor = text(p, "floor");
    let id = text(p, "worker");
    Ok(match action {
        "rules" => RULES.clone(),
        "floor" => json!(g.floor(floor)),
        "chat" => json!(g.chat(floor)),
        "worker" => json!(g.sees(id, g.floor_of(id), &Value::Null)),
        "visible" => json!(g.floor_of(id).map_or_else(
            || g.office(),
            |f| g.open(f) && g.sees(id, Some(f), &Value::Null)
        )),
        "info" => g.info(&p["info"]),
        "admit" => g.admit(&p["msg"], text(p, "here")).unwrap_or(Value::Null),
        "outbound" => g.outbound(&p["msg"], &p["ctx"]).unwrap_or(Value::Null),
        "mission" => g.mission(&p["state"]).unwrap_or(Value::Null),
        "view" => g.view(&p["view"]),
        "building" => g.building(&p["roster"]),
        "floors" => g.floors(&p["floors"]),
        _ => return Err("unknown guest policy action".into()),
    })
}
