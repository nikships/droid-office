//! Summaries for the owner audit log. Do not persist full guest messages.
use super::{guests::clip, *};
use std::sync::LazyLock;

static DENY: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"(?i)^\s*(no\b|deny|reject|cancel|don['’]?t|skip|abort)").unwrap()
});

fn clean(value: &Value, max: usize) -> String {
    let raw = value.as_str().unwrap_or_default();
    clip(&raw.split_whitespace().collect::<Vec<_>>().join(" "), max)
}
fn join(a: String, b: String, sep: &str) -> String {
    if a.is_empty() {
        b
    } else if b.is_empty() {
        a
    } else {
        format!("{a}{sep}{b}")
    }
}
fn display(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| v.to_string())
}
fn answer(msg: &Value, ask: &Value, out: &mut Value) -> String {
    let menu = &msg["menu"];
    let choices = if msg["choice"].is_number() {
        std::slice::from_ref(&msg["choice"])
    } else {
        msg["choices"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
    };
    let labels: Vec<_> = choices
        .iter()
        .map(|n| {
            menu["choices"]
                .as_array()
                .and_then(|a| a.iter().find(|c| &c["number"] == n))
                .map(|c| clean(&c["label"], 80))
                .unwrap_or_else(|| format!("#{n}"))
        })
        .collect();
    let typed = clean(&msg["text"], 160);
    let deny = !typed.is_empty() || labels.iter().any(|l| DENY.is_match(l));
    let answer = if typed.is_empty() {
        labels.join(", ")
    } else {
        typed
    };
    if ask["kind"] == "permission" {
        out["action"] = json!(if deny {
            "permission.deny"
        } else {
            "permission.approve"
        });
        let about = ["command", "file", "tool"]
            .iter()
            .find_map(|key| ask[key].as_str())
            .unwrap_or_default();
        join(clean(&json!(about), 80), answer, ": ")
    } else {
        join(clean(&menu["question"], 80), answer, " → ")
    }
}
pub(super) fn detail(p: &Value) -> Value {
    let msg = &p["msg"];
    let mut out = json!({});
    let field = |key: &str, n| clean(&msg[key], n);
    let suffix = |key: &str, n| {
        if text(msg, key).is_empty() {
            String::new()
        } else {
            format!(" ({})", field(key, n))
        }
    };
    let detail = match text(msg, "t") {
        "worker.prompt" | "orchestrator.prompt" => field("prompt", 160),
        "worker.answer" => answer(msg, &p["ask"], &mut out),
        "worker.spawn" | "worker.fork" => {
            let prefix = if msg["t"] == "worker.fork" {
                "Forked"
            } else if msg["kind"] == "shell" {
                "Shell"
            } else if msg["cloud"] == true {
                "Cloud worker"
            } else {
                "Worker"
            };
            join(prefix.into(), field("prompt", 140), ": ")
        }
        "worker.kill" if !text(msg, "cleanup").is_empty() => {
            format!("Sent home (worktree: {})", field("cleanup", 20))
        }
        "worker.kill" => "Sent home".into(),
        "worker.resume" => "Resumed".into(),
        "worker.queue" => format!(
            "Queued message: {}{}",
            field("action", 20),
            suffix("text", 100)
        ),
        "worker.rewind" => format!("Rewound the conversation{}", suffix("restore", 20)),
        "worker.setting" => format!(
            "{} → {}",
            if msg["setting"] == "model" {
                "Model"
            } else {
                "Reasoning effort"
            },
            field("value", 80)
        ),
        "worker.side" => "Closed the side chat".into(),
        "worker.pr" => "Opened a pull request".into(),
        "gh.merge" => format!(
            "Merged #{}{}{}",
            msg["number"],
            suffix("method", 10),
            if msg["auto"] == true {
                " when ready"
            } else {
                ""
            }
        ),
        "gh.comment" => format!("Commented on #{}: {}", msg["number"], field("body", 140)),
        "gh.close" => format!(
            "Closed {} #{}",
            if msg["kind"] == "pull" {
                "pull request"
            } else {
                "issue"
            },
            msg["number"]
        ),
        "gh.labels" => {
            let mut labels = Vec::new();
            for (key, sign) in [("add", "+"), ("remove", "-")] {
                if let Some(list) = msg[key].as_array() {
                    labels.extend(list.iter().map(|v| format!("{sign}{}", clean(v, 40))));
                }
            }
            format!("Labels on #{}: {}", msg["number"], labels.join(" "))
        }
        "pipelines.rerun" => format!(
            "Re-ran {}run {}",
            if msg["failed"] == true {
                "the failed jobs of "
            } else {
                ""
            },
            display(&msg["id"])
        ),
        "pipelines.cancel" => format!("Cancelled run {}", display(&msg["id"])),
        "pipelines.run" => format!("Started {} on {}", field("workflow", 80), field("ref", 80)),
        "changes.commit" => format!("Committed: {}", field("message", 140)),
        "changes.discard" if !text(msg, "path").is_empty() => {
            format!("Discarded changes to {}", field("path", 140))
        }
        "changes.discard" => "Discarded every uncommitted change".into(),
        "changes.pr" => format!("Opened a pull request: {}", field("title", 140)),
        "whiteboard.apply" => format!(
            "{} Whiteboard change(s)",
            msg["envelope"]["ops"].as_array().map_or(0, Vec::len)
        ),
        "whiteboard.ping" => "Pointed the worker at the Whiteboard".into(),
        "orchestrator.reset" => "Restarted the Orchestrator in a fresh session".into(),
        _ => return out,
    };
    if !detail.is_empty() {
        out["detail"] = json!(detail);
    }
    out
}

pub(super) fn sanitize(raw: &Value) -> Value {
    let Some(raw) = raw.as_str() else {
        return Value::Null;
    };
    let mut chars = raw
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|c| !c.is_control())
        .take(201)
        .collect::<Vec<_>>();
    if chars.is_empty() {
        return Value::Null;
    }
    if chars.len() > 200 {
        chars.truncate(199);
        chars.push('…');
    }
    json!(chars.into_iter().collect::<String>())
}
pub(super) fn preview(data: &str) -> String {
    static ESC: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[^\r\n]").unwrap());
    ESC.replace_all(data, "")
        .replace("\r\n", "\n")
        .chars()
        .map(|c| match c {
            '\r' | '\n' => '⏎',
            '\t' => ' ',
            '\0'..='\x1f' | '\x7f' => '·',
            _ => c,
        })
        .collect()
}

struct Burst {
    key: String,
    entry: Value,
    preview: String,
    started: i64,
}
pub struct Log {
    file: std::path::PathBuf,
    old: std::path::PathBuf,
    limit: u64,
    duration: i64,
    bursts: Vec<Burst>,
}

fn entry(input: &Value, at: i64, action: &Value) -> Reply {
    let mut target = json!({"kind":input["target"]["kind"]});
    for field in ["floorId", "floorName", "workerId", "workerName"] {
        let value = text(&input["target"], field);
        if !value.is_empty() {
            target[field] = json!(clip(value, 120));
        }
    }
    let grant = &input["grant"];
    let mut result = json!({"id":format!("{at}-{}",identifier(|_|false)?),"at":iso(at)?,"linkId":grant["linkId"],"linkLabel":grant["label"],"preset":grant["preset"],"target":target,"action":action});
    let detail = sanitize(&input["detail"]);
    if !detail.is_null() {
        result["detail"] = detail;
    }
    Ok(result)
}

fn lines(path: &Path) -> Vec<Value> {
    fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|e| ["id", "at", "linkId"].iter().all(|k| e[k].is_string()))
        .collect()
}

impl Log {
    pub(super) fn open(dir: &Path, init: &Value) -> Self {
        Self {
            file: dir.join("guest-audit.jsonl"),
            old: dir.join("guest-audit.1.jsonl"),
            limit: init["maxBytes"].as_u64().unwrap_or(2 * 1024 * 1024),
            duration: init["duration"].as_i64().unwrap_or(60000),
            bursts: vec![],
        }
    }
    fn append(&self, e: &Value) -> std::io::Result<()> {
        if fs::metadata(&self.file).is_ok_and(|m| m.len() >= self.limit) {
            fs::rename(&self.file, &self.old)?;
        }
        let mut opts = fs::OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.open(&self.file)?
            .write_all(format!("{e}\n").as_bytes())
    }
    fn write(&self, e: &Value, out: &mut Value) {
        match self.append(e) {
            Ok(()) => out["appended"] = json!(out["appended"].as_u64().unwrap_or_default() + 1),
            Err(err) => {
                out["error"] = json!(format!(
                    "droid-office: couldn't write the guest audit to {}: {err}",
                    self.file.display()
                ))
            }
        }
    }
    fn end(&mut self, i: usize, out: &mut Value) {
        let b = self.bursts.remove(i);
        self.write(&b.entry, out);
    }
    fn read(&self, p: &Value) -> Value {
        let limit = p["limit"]
            .as_f64()
            .map(f64::floor)
            .filter(|v| *v != 0.)
            .unwrap_or(50.)
            .clamp(1., 100.) as usize;
        let mut all = self
            .bursts
            .iter()
            .map(|b| b.entry.clone())
            .collect::<Vec<_>>();
        all.sort_by(|a, b| text(b, "at").cmp(text(a, "at")));
        all.extend(lines(&self.file));
        all.extend(lines(&self.old));
        let before = text(p, "before");
        let start = if before.is_empty() {
            0
        } else {
            all.iter()
                .position(|e| e["id"] == before)
                .map_or(all.len(), |n| n + 1)
        };
        let end = (start + limit).min(all.len());
        let mut page = json!({"entries":&all[start..end]});
        if end < all.len() {
            page["next"] = all[end - 1]["id"].clone();
        }
        page
    }
    fn tty(&mut self, p: &Value, out: &mut Value) -> Result<(), String> {
        let t = now(p)?;
        let key = json!([
            p["grant"]["linkId"],
            p["target"]["kind"],
            p["target"]["workerId"]
        ])
        .to_string();
        let index = self.bursts.iter().position(|b| b.key == key);
        let i = match index {
            Some(i) if t.saturating_sub(self.bursts[i].started) < self.duration => i,
            _ => {
                if let Some(i) = index {
                    self.end(i, out);
                }
                self.bursts.push(Burst {
                    entry: entry(p, t, &json!("tty"))?,
                    key: key.clone(),
                    preview: String::new(),
                    started: t,
                });
                self.bursts.len() - 1
            }
        };
        let b = &mut self.bursts[i];
        b.entry["count"] = json!(b.entry["count"].as_u64().unwrap_or_default() + 1);
        b.entry["until"] = json!(iso(t)?);
        if b.preview.encode_utf16().count() < 120 {
            b.preview.push_str(&preview(text(p, "data")));
            b.preview = clip(&b.preview, 120);
            let detail = sanitize(&json!(b.preview));
            if !detail.is_null() {
                b.entry["detail"] = detail;
            }
        }
        out["key"] = json!(key);
        Ok(())
    }
    pub(super) fn call(&mut self, action: &str, p: &Value) -> Reply {
        let mut out = json!({"appended":0});
        match action {
            "record" => {
                let e = entry(p, now(p)?, &p["action"])?;
                self.write(&e, &mut out);
                out["entry"] = e;
            }
            "tty" => self.tty(p, &mut out)?,
            "read" => return Ok(self.read(p)),
            "end" => {
                if let Some(i) = self.bursts.iter().position(|b| b.key == text(p, "key")) {
                    self.end(i, &mut out);
                }
            }
            "flush" => {
                while !self.bursts.is_empty() {
                    self.end(0, &mut out);
                }
            }
            _ => return Err("unknown audit action".into()),
        }
        Ok(out)
    }
}
