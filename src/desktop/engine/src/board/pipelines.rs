//! Polling, progress and one-time completion notices across provider polls.
use super::{list, num, some, text, time_ms};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

fn live(v: &Value) -> bool {
    matches!(text(&v["state"]), "pending" | "running")
}
fn count(jobs: &Value) -> Value {
    let jobs = list(jobs);
    let done = jobs.iter().filter(|j| !live(j)).count();
    let failed = jobs
        .iter()
        .filter(|j| j["state"] == "failure" && j["allowFailure"] != true)
        .count();
    let mut out = json!({"done":done,"total":jobs.len(),"failed":failed});
    if let Some(j) = jobs.iter().find(|j| j["state"] == "running")
        && !text(&j["name"]).is_empty()
    {
        out["current"] = j["name"].clone()
    }
    out
}
fn state(v: &Value, lab: bool) -> &'static str {
    let status = text(&v["status"]).to_ascii_lowercase();
    if lab {
        return match status.as_str() {
            "running" | "canceling" => "running",
            "success" => "success",
            "failed" => "failure",
            "canceled" | "cancelled" => "cancelled",
            "skipped" => "skipped",
            _ => "pending",
        };
    }
    match status.as_str() {
        "in_progress" => "running",
        "completed" => match text(&v["conclusion"]).to_ascii_lowercase().as_str() {
            "success" => "success",
            "cancelled" => "cancelled",
            "skipped" | "neutral" | "stale" => "skipped",
            "action_required" => "pending",
            _ => "failure",
        },
        _ => "pending",
    }
}
fn status(v: &Value) -> &str {
    let result = text(&v["conclusion"]);
    if v["status"] == "completed" && !result.is_empty() {
        result
    } else {
        text(&v["status"])
    }
}
fn run(v: &Value, host: Option<&str>) -> Value {
    if let Some(host) = host {
        let id = v["id"].as_i64().unwrap_or_else(|| {
            let s = text(&v["id"]);
            let start = s.trim_end_matches(|ch: char| ch.is_ascii_digit()).len();
            s[start..].parse().unwrap_or_default()
        });
        let mut out = json!({"id":id,"number":if v["iid"].is_null(){id}else{num(&v["iid"])},
            "workflow":v["name"].as_str().filter(|s|!s.is_empty()).unwrap_or("Pipeline"),
            "title":text(&v["commit"]["title"]),"state":state(v,true),
            "status":text(&v["status"]).to_ascii_lowercase(),"event":text(&v["source"]).to_ascii_lowercase(),
            "branch":text(&v["ref"]),"sha":text(&v["sha"]),"createdAt":text(&v["createdAt"]),
            "url":if text(&v["path"]).is_empty(){String::new()}else{format!("https://{host}{}",text(&v["path"]))}});
        let updated = v["updatedAt"].as_str().unwrap_or(text(&v["createdAt"]));
        out["updatedAt"] = json!(if live(&out) {
            updated
        } else {
            v["finishedAt"].as_str().unwrap_or(updated)
        });
        some(&mut out, "actor", &v["user"]["username"]);
        some(&mut out, "startedAt", &v["startedAt"]);
        return out;
    }
    let workflow = v["name"].as_str().unwrap_or("Workflow");
    let commit = text(&v["head_commit"]["message"])
        .split('\n')
        .next()
        .unwrap_or_default();
    let display = text(&v["display_title"]);
    let title = if !display.is_empty() && (display != workflow || commit.is_empty()) {
        display
    } else {
        commit
    };
    let mut out = json!({"id":num(&v["id"]),"number":num(&v["run_number"]),"workflow":workflow,"title":title,
        "state":state(v,false),"status":status(v),"event":text(&v["event"]),"branch":text(&v["head_branch"]),
        "sha":text(&v["head_sha"]),"url":text(&v["html_url"]),"createdAt":text(&v["created_at"]),
        "updatedAt":v["updated_at"].as_str().unwrap_or(text(&v["created_at"])),
        "attempt":if v["run_attempt"].is_null(){1}else{num(&v["run_attempt"])}});
    some(&mut out, "actor", &v["actor"]["login"]);
    some(&mut out, "actor", &v["triggering_actor"]["login"]);
    some(&mut out, "startedAt", &v["run_started_at"]);
    if let Some(path) = v["path"].as_str() {
        out["path"] = json!(path.split('@').next())
    }
    out
}
fn job(v: &Value, lab: bool) -> Value {
    let mut out = json!({"id":num(&v["id"]),"name":v["name"].as_str().unwrap_or("job"),"state":state(v,lab),
        "status":if lab{text(&v["status"])}else{status(v)},"steps":[]});
    some(&mut out, "startedAt", &v["started_at"]);
    if lab {
        some(&mut out, "stage", &v["stage"]);
        some(&mut out, "completedAt", &v["finished_at"]);
        some(&mut out, "url", &v["web_url"]);
        out["allowFailure"] = json!(v["allow_failure"] == true);
    } else {
        some(&mut out, "completedAt", &v["completed_at"]);
        some(&mut out, "url", &v["html_url"]);
        out["steps"]=list(&v["steps"]).iter().map(|s|{
            let mut step=json!({"number":num(&s["number"]),"name":text(&s["name"]),"state":state(s,false)});
            some(&mut step,"startedAt",&s["started_at"]);
            some(&mut step,"completedAt",&s["completed_at"]);
            step
        }).collect()
    }
    out
}
fn stage_order(mut jobs: Value) -> Value {
    if let Some(rows) = jobs.as_array_mut() {
        let mut first = HashMap::new();
        for j in rows.iter() {
            let id = num(&j["id"]);
            let key = text(&j["stage"]).to_string();
            let min = first.entry(key).or_insert(id);
            *min = (*min).min(id);
        }
        rows.sort_by_key(|j| (first[text(&j["stage"])], num(&j["id"])))
    }
    jobs
}

struct Start {
    workflow: String,
    branch: String,
    at: i64,
}

pub(super) struct Pipelines {
    lab: bool,
    state: Value,
    last_look: i64,
    workflows_at: i64,
    listed_at: Option<i64>,
    listed: HashMap<i64, (bool, i64)>,
    ours: HashSet<i64>,
    started: Vec<Start>,
}

impl Pipelines {
    pub(super) fn new(init: Value) -> Self {
        Self {
            lab: init["forge"] == "gitlab",
            state: json!({"runs":[],"workflows":[],"fetchedAt":0,"loading":false}),
            last_look: 0,
            workflows_at: 0,
            listed_at: None,
            listed: HashMap::new(),
            ours: HashSet::new(),
            started: vec![],
        }
    }
    fn due(&self, active: bool, now: i64) -> bool {
        let delay = if !active {
            600_000
        } else if list(&self.state["runs"]).iter().any(live) {
            8_000
        } else {
            60_000
        };
        now - self.last_look >= delay
    }
    fn finished(&mut self, runs: &[Value], now: i64) -> Vec<Value> {
        self.started.retain(|s| {
            let found = runs.iter().find(|r| {
                !self.ours.contains(&num(&r["id"]))
                    && (self.lab || text(&r["path"]).ends_with(&format!("/{}", s.workflow)))
                    && r["branch"] == s.branch
                    && time_ms(&r["createdAt"]).is_some_and(|t| t >= s.at - 10_000)
            });
            if let Some(r) = found {
                self.ours.insert(num(&r["id"]));
                false
            } else {
                now - s.at < 300_000
            }
        });
        let attempt = |r: &Value| r["attempt"].as_i64().unwrap_or(1);
        let previous = std::mem::replace(
            &mut self.listed,
            runs.iter()
                .map(|r| (num(&r["id"]), (live(r), attempt(r))))
                .collect(),
        );
        let Some(at) = self.listed_at.replace(self.last_look) else {
            return vec![];
        };
        let mut out = vec![];
        for r in runs.iter().filter(|r| !live(r)) {
            let done = if let Some((was_live, last_attempt)) = previous.get(&num(&r["id"])) {
                *was_live || attempt(r) > *last_attempt
            } else {
                time_ms(&r["createdAt"]).is_some_and(|t| t >= at - 60_000)
            };
            if done {
                out.push(json!({"run":r,"ours":self.ours.remove(&num(&r["id"]))}))
            }
        }
        out
    }
    fn validate(&self, p: &Value) -> Value {
        if p["action"] == "run" {
            let Some(wf) = list(&self.state["workflows"])
                .iter()
                .find(|w| w["id"] == p["id"])
            else {
                return json!({"error":"There is no such workflow"});
            };
            if wf["manual"] != true {
                return json!({"error":format!("{} can't be started by hand: it has no workflow_dispatch trigger",text(&wf["name"]))});
            }
            let branch = text(&p["ref"]).trim();
            let branch = if branch.is_empty() {
                text(&self.state["defaultBranch"])
            } else {
                branch
            };
            if branch.is_empty() {
                return json!({"error":"Pick a branch to run it on"});
            }
            if branch.starts_with('-')
                || branch.len() > 250
                || !branch
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_./-".contains(&c))
            {
                return json!({"error":format!("“{branch}” isn't a branch name")});
            }
            for i in list(&wf["inputs"]) {
                let name = text(&i["name"]);
                if i["required"] == true
                    && p["inputs"][name]
                        .as_str()
                        .unwrap_or(text(&i["default"]))
                        .trim()
                        .is_empty()
                {
                    return json!({"error":format!("{name} is required")});
                }
            }
            return json!({"workflow":wf,"branch":branch});
        }
        let Some(run) = list(&self.state["runs"])
            .iter()
            .find(|r| r["id"] == p["id"])
        else {
            return json!({"error":"That run is no longer on the list"});
        };
        match (text(&p["action"]), live(run)) {
            ("rerun", true) => {
                json!({"error":"It is still going: cancel it first, or wait for it to finish"})
            }
            ("cancel", false) => json!({"error":"It has already finished"}),
            _ => json!({"run":run}),
        }
    }
    pub(super) fn call(&mut self, action: &str, mut p: Value) -> Result<Value, String> {
        let now = num(&p["now"]);
        Ok(match action {
            "githubRun" => run(&p, None),
            "githubJob" => job(&p, false),
            "gitlabPipeline" => run(&p["pipeline"], Some(text(&p["host"]))),
            "gitlabJob" => job(&p, true),
            "stageOrder" => stage_order(p),
            "jobCount" => count(&p),
            "replace" => {
                self.state = p;
                Value::Null
            }
            "due" => json!(self.due(p["active"] == true, now)),
            "begin" => {
                self.last_look = now;
                self.state["loading"] = json!(true);
                json!({"state":self.state,"wantWorkflows":now-self.workflows_at>300_000||list(&self.state["workflows"]).is_empty()})
            }
            "jobs" => {
                if p["workflows"] == true {
                    self.workflows_at = now
                }
                list(&p["runs"])
                    .iter()
                    .enumerate()
                    .filter(|(_, r)| live(r))
                    .take(6)
                    .map(|(i, _)| json!(i))
                    .collect()
            }
            "result" => {
                let mut finished = vec![];
                if p["error"].is_string() {
                    self.state["error"] = p["error"].take();
                } else {
                    finished = self.finished(list(&p["runs"]), now);
                    self.state = json!({"runs":p["runs"].take(),"workflows":p["workflows"].take()});
                    some(&mut self.state, "defaultBranch", &p["defaultBranch"]);
                }
                self.state["loading"] = json!(false);
                self.state["fetchedAt"] = json!(now);
                json!({"state":self.state,"finished":finished})
            }
            "validate" => self.validate(&p),
            "started" => {
                if p["action"] == "rerun" && (!self.lab || p["failedOnly"] == true) {
                    self.ours.insert(num(&p["id"]));
                } else {
                    self.started.push(Start {
                        workflow: text(&p["workflow"]).into(),
                        branch: text(&p["branch"]).into(),
                        at: now,
                    })
                }
                Value::Null
            }
            _ => return Err(format!("Unknown pipeline action {action}")),
        })
    }
}
