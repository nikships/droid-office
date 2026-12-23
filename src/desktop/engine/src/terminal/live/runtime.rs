//! Per-terminal frame recovery and periodic maintenance. Each worker manager
//! owns a runtime; closing it drops every deadline without background threads.
use super::{HashMap, Reply, Value, json, number, rows, text};
use regex::Regex;
use std::{fs, path::Path, sync::LazyLock, time::Instant};
const SCREEN: u64 = 250;
const PERIODS: [(&str, u64); 4] = [
    ("screen", SCREEN),
    ("watch", 10_000),
    ("status", 1_000),
    ("save", 15_000),
];
#[derive(Default)]
struct Frame {
    last: u64,
    pending: bool,
}
#[derive(Default)]
pub(super) struct Runtime {
    started: Option<Instant>,
    deadlines: [u64; 4],
    frames: HashMap<String, Frame>,
}

fn snapshot(p: &Value) -> Value {
    let mut out = json!({});
    if !rows(&p["todoSteps"]).is_empty() {
        out["todoSteps"] = p["todoSteps"].clone()
    }
    for field in ["currentTool", "lastTool"] {
        if p[field].is_object() {
            out[field] = p[field].clone()
        }
    }
    for field in ["lastHookAt", "lastOutputAt", "queuedNotices"] {
        if number(&p[field]) > 0 {
            out[field] = p[field].clone()
        }
    }
    if let Some(lines) = p["screenRows"].as_array() {
        out["screenRows"] = json!(&lines[lines.len().saturating_sub(20)..])
    }
    let queue = rows(&p["queue"]);
    if !queue.is_empty() {
        out["queuedMessages"] = json!(
            queue
                .iter()
                .map(|item| {
                    let mut message = text(&item["text"]).to_owned();
                    if item["cut"] == true {
                        message.push('…')
                    }
                    let n = number(&item["more"]);
                    if n > 0 {
                        message.push_str(&format!(" (+{n} line{})", if n == 1 { "" } else { "s" }))
                    }
                    message
                })
                .collect::<Vec<_>>()
        )
    }
    out
}
fn adoption(p: &Value) -> Value {
    let saved = &p["saved"];
    let mut worker = json!({"interrupted":false,"outbox":saved["outbox"].as_array().cloned().unwrap_or_default()});
    let mut info = json!({});
    if let Some(launch) = saved.get("launchPrompt") {
        worker["launchPrompt"] = launch.clone()
    }
    if p["status"] == "offline" {
        for field in ["status", "acked", "waitingSince"] {
            if let Some(v) = saved.get(field) {
                info[field] = v.clone()
            }
        }
        if saved["status"] == "needs_input" && saved["ask"].is_object() {
            info["ask"] = saved["ask"].clone()
        }
        if saved["limitPause"].is_object() {
            info["limitPause"] = saved["limitPause"].clone();
            for field in ["limitPauseHitAt", "limitPauseRestoreEffort"] {
                if let Some(v) = saved.get(field) {
                    worker[field] = v.clone()
                }
            }
        }
    }
    json!({"worker":worker,"info":info})
}

// Derive paths from the worker id, never from a hook payload or checkout.
fn cleanup(p: &Value) -> Reply {
    let dir = Path::new(text(&p["dir"]));
    let id = text(&p["id"]);
    if dir.as_os_str().is_empty()
        || id.is_empty()
        || (cfg!(windows) && id.contains(':'))
        || id.contains(['/', '\\', '\0'])
        || matches!(id, "." | "..")
    {
        return Err("Invalid worker cleanup path".into());
    }
    let mut files = vec![dir.join("hook-spool").join(format!("{id}.jsonl"))];
    if p["plan"] == true {
        files.push(dir.join("setup").join(format!("{id}.json")))
    }
    if p["overlay"] == true {
        files.push(dir.join(format!("system-{id}.md")));
        if p["settings"] == true {
            files.push(dir.join(format!("droid-{id}.json")))
        }
    }
    for file in files {
        if let Err(err) = fs::remove_file(&file)
            && err.kind() != std::io::ErrorKind::NotFound
            && p["strict"] == true
        {
            return Err(err.to_string());
        }
    }
    Ok(Value::Null)
}
fn prune(p: &Value) -> Value {
    let reason = if p["worktree"] == false {
        "Refusing to prune the main checkout; this worker has no worktree"
    } else if p["owned"] == false {
        "Refusing to prune a worktree outside the owning office"
    } else if let Some(state) = p.get("state")
        && (state["exists"] != true
            || !text(&state["error"]).is_empty()
            || number(&state["dirty"]) > 0)
    {
        "Refusing to prune an unavailable or dirty worktree; commit changes or keep it"
    } else if p["current"] == false {
        "Worker changed during cleanup checks; read status before retrying"
    } else {
        return Value::Null;
    };
    json!({"error":reason})
}
fn disposal(p: &Value) -> Value {
    let name = text(&p["name"]);
    let branch = text(&p["branch"]);
    if let Some(results) = p["results"].as_array() {
        let errors: Vec<_> = results
            .iter()
            .map(|r| text(&r["error"]))
            .filter(|e| !e.is_empty())
            .collect();
        return if errors.is_empty() {
            json!({"note":results.iter().map(|r|text(&r["note"])).collect::<Vec<_>>().join("; ")})
        } else {
            json!({"error":format!("Worker dismissed, but worktree cleanup refused: {}",errors.join("; "))})
        };
    }
    if let Some(sent) = p.get("sent") {
        let error = text(&sent["error"]);
        return if error.is_empty() {
            json!({"note":format!("Deleted {name}'s {}",text(&sent["note"]))})
        } else {
            json!({"error":format!("Couldn't delete {name}'s worktree: {error}")})
        };
    }
    if p["repos"] == true {
        return json!({"action":"repos"});
    }
    if p["cleanup"].is_null() && !p["inspected"].as_bool().unwrap_or_default() {
        return json!({"action":"inspect"});
    }
    let work = text(&p["work"]);
    if p["cleanup"] == "keep" || !work.is_empty() {
        let why = if work.is_empty() {
            String::new()
        } else {
            format!(" — it has {work}")
        };
        return json!({"note":format!("Kept {name}'s worktree and branch {branch}{why}")});
    }
    json!({"action":"remove","cleanup":p["cleanup"].as_str().unwrap_or("all")})
}
impl Runtime {
    pub(super) fn remove(&mut self, id: &str) {
        self.frames.remove(id);
    }
    fn tick(&mut self, now: u64, init: bool) -> Value {
        let mut due = vec![];
        for ((name, period), next) in PERIODS.into_iter().zip(self.deadlines.iter_mut()) {
            if init {
                *next = now.saturating_add(period)
            } else if now.saturating_add(1) >= *next {
                let now = now.max(*next);
                // Coalesce missed ticks after sleep without losing the cadence.
                *next = now.saturating_add(period - (now - *next) % period);
                due.push(name)
            }
        }
        json!({"interval":SCREEN,"due":due})
    }
    pub(super) fn call(&mut self, action: &str, p: Value) -> Reply {
        let id = text(&p["id"]);
        let now = number(&p["now"]);
        Ok(match action {
            "init" => {
                self.started = Some(Instant::now());
                self.tick(0, true)
            }
            "tick" => {
                let now = self
                    .started
                    .ok_or("Worker schedule not initialized")?
                    .elapsed()
                    .as_millis() as u64;
                self.tick(now, false)
            }
            "reset" => {
                self.remove(id);
                Value::Null
            }
            "flush" => Value::Array(
                rows(&p["workers"])
                    .iter()
                    .filter_map(|w| {
                        let id = text(&w["id"]);
                        let frame = self.frames.entry(id.into()).or_default();
                        let full = frame.pending && now.saturating_sub(frame.last) > 8000;
                        if full {
                            frame.last = now;
                            frame.pending = false
                        }
                        (full || w["dirty"] == true).then(|| json!({"id":id,"full":full}))
                    })
                    .collect(),
            ),
            "frame" => {
                let frame = self.frames.entry(id.into()).or_default();
                if p["full"] == true {
                    frame.last = now
                }
                frame.pending |= p["lost"] == true;
                Value::Null
            }
            "snapshot" => snapshot(&p),
            "adopt" => adoption(&p),
            "title" => {
                static LEADING: LazyLock<Regex> =
                    LazyLock::new(|| Regex::new(r"^[^\p{L}\p{N}]+").unwrap());
                let raw = text(&p["title"]);
                let name = LEADING.find(raw).map_or(raw, |m| &raw[m.end()..]).trim();
                json!(
                    (!name.is_empty()
                        && name != text(&p["current"])
                        && !name.eq_ignore_ascii_case("droid"))
                    .then_some(name)
                )
            }
            "failed" => {
                let message = format!("{}: {}", text(&p["command"]), text(&p["error"]));
                json!({"message":format!("\r\n\x1b[31mFailed to start {message}\x1b[0m\r\n"),"toast":format!("Could not start {message}")})
            }
            "cleanup" => return cleanup(&p),
            "prune" => prune(&p),
            "dispose" => disposal(&p),
            "shutdown" => {
                json!({"save":p["unsaved"]==true,"kill":p["keep"]!=true||p["persistent"]!=true,
                "interrupt":p["keep"]==true&&p["persistent"]!=true&&p["midTurn"]==true})
            }
            "stop" => {
                let retire = p["retire"] == true;
                if !retire && p["attached"] != true && p["provisioning"] != true {
                    return Ok(Value::Null);
                }
                let mut patch = json!({});
                if retire || p["provisioning"] == true {
                    patch["provisioning"] = json!(false);
                    patch["provisionAttempt"] = json!(number(&p["attempt"]) + 1)
                }
                if !retire {
                    patch["sentQueue"] = json!([]);
                    patch["queued"] = json!(0)
                }
                patch
            }
            _ => return Err(format!("Unknown runtime operation {action}")),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sleep_coalesces_deadlines_and_lost_frames_get_one_retry() {
        let mut r = Runtime::default();
        r.tick(0, true);
        assert_eq!(r.tick(250, false)["due"], json!(["screen"]));
        assert_eq!(
            r.tick(31000, false)["due"],
            json!(["screen", "watch", "status", "save"])
        );
        assert!(rows(&r.tick(31001, false)["due"]).is_empty());
        r.call("frame", json!({"id":"a","now":5,"full":true,"lost":true}))
            .unwrap();
        let snap = json!({"now":8006,"workers":[{"id":"a"},{"id":"b"}]});
        assert_eq!(
            r.call("flush", snap.clone()).unwrap(),
            json!([{"id":"a","full":true}])
        );
        assert_eq!(r.call("flush", snap).unwrap(), json!([]));
    }
    #[test]
    fn prune_rechecks_ownership_and_dirty_state() {
        for p in [
            json!({"worktree":false}),
            json!({"owned":false}),
            json!({"state":{"exists":true,"dirty":1}}),
            json!({"current":false}),
        ] {
            assert!(prune(&p)["error"].is_string())
        }
        assert!(cleanup(&json!({"dir":"office","id":"../test"})).is_err());
        assert_eq!(
            disposal(&json!({"name":"A","branch":"topic","work":"changes","inspected":true}))["note"],
            "Kept A's worktree and branch topic — it has changes"
        )
    }
}
