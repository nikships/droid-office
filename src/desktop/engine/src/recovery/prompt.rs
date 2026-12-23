use super::*;
use crate::provider::Provider;
static CHANNELS: LazyLock<Value> = LazyLock::new(
    || json!({"team_report": "team_report (a subagent reporting to its lead as it ends its turn)", "done": "done (a subagent ended its turn without sending a report)", "lead_notify": "lead_notify (a mid-turn push from a working subagent to its Grok Bot lead webhook)", "team_note": "team_note (a short sibling note shown on the team board and, mid-turn, to working siblings)", "visit_tell": "visit_message tell (an informational message from one independent worker to another busy worker)"}),
);
static CRITERIA: LazyLock<Value> = LazyLock::new(
    || json!({"wake_immediately": "The recipient should act on this now: a real blocker, error or failure, a question or decision fork, a contract, schema or shared-file discovery that changes others’ work, a concrete result the lead is specifically waiting on, or the final expected teammate finishing so the batch is complete.", "hold_for_batch": "A clean completion from one teammate while other teammates on the same lead are still actively working, and the lead needs the whole set before acting or merging; nothing here needs action before the others finish.", "record_silently": "A routine mid-task status or progress update (a phase done, starting the next step, checks green so far, waiting on CI, diary-style narration) worth keeping on record but needing no action or interruption now.", "block_and_coach": "Purely performative chatter: repetitive self-narration, empty courtesy or enthusiasm, with zero concrete findings, file paths, contract details, test outcomes, blockers or questions."}),
);
const PURE: &str = "Is this incoming message purely performative status chatter, repetitive self-narration, or empty courtesy containing ZERO concrete technical findings, file paths, contract details, test outcomes, blockers, or questions?";
pub(super) fn scrub(input: &str, secrets: &Value) -> Result<String, String> {
    let result = Provider::new(json!({"kind":"api"}))?
        .call("gemini.redact", json!({"text":input,"secrets":secrets}))?;
    Ok(text(&result).to_owned())
}
fn flat(s: &str, n: usize) -> String {
    clip(&s.split_whitespace().collect::<Vec<_>>().join(" "), n)
}
fn fields(v: &Value, n: usize) -> String {
    flat(&rows(v).iter().map(text).collect::<Vec<_>>().join(", "), n)
}
fn quoted(v: &Value) -> String {
    text(v).replace('"', "'")
}
fn teammate(t: &Value) -> String {
    let state = if wake::active(t) { "active" } else { "settled" };
    let name = text(&t["name"]);
    let floor = t["floor"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| format!(" (floor {s})"))
        .unwrap_or_default();
    let mut parts = vec![format!(
        "- [{state}] {name}{floor}: status {}",
        text(&t["status"])
    )];
    for field in ["task", "areas", "note"] {
        let value = if field == "areas" {
            fields(&t[field], 160)
        } else {
            flat(text(&t[field]), 160)
        };
        if !value.is_empty() {
            parts.push(format!("{field}: {value}"))
        }
    }
    let report = &t["report"];
    if report.is_object() {
        let status = report["status"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| format!(" ({s})"))
            .unwrap_or_default();
        parts.push(format!(
            "latest {}{status}: {}",
            text(&report["kind"]),
            flat(text(&report["summary"]), 180)
        ))
    }
    parts.join(" | ")
}
fn artifacts(m: &Value) -> String {
    let mut out = vec![];
    let sha = text(&m["pushedSha"]);
    if !sha.is_empty() {
        let tail = if m["pushedSha"] == m["previousSha"] {
            " (unchanged since its last message)"
        } else {
            ""
        };
        out.push(format!("pushed commit {}{tail}", first(sha, 12)))
    }
    if let Some(url) = m["prUrl"].as_str().filter(|v| !v.is_empty()) {
        out.push(format!("PR {url}"))
    }
    if num(&m["commits"]) > 0 {
        out.push(format!("{} commits", m["commits"]))
    }
    if !rows(&m["files"]).is_empty() {
        out.push(format!("files {}", fields(&m["files"], 240)))
    }
    for key in ["images", "conflicts"] {
        if num(&m[key]) > 0 {
            out.push(format!("{} {key}", m[key]))
        }
    }
    if !rows(&m["areas"]).is_empty() {
        let label = if m["areasChanged"] == true {
            "new areas"
        } else {
            "areas"
        };
        out.push(format!("{label} {}", fields(&m["areas"], 200)))
    }
    if out.is_empty() {
        "none".into()
    } else {
        out.join("; ")
    }
}
fn input(p: &Value, chatter: &Value) -> String {
    let lead = &p["lead"];
    let kind = if lead["building"] == true {
        "building lead whose team spans every open floor"
    } else {
        "floor lead"
    };
    let status = lead["status"].as_str().unwrap_or("unknown");
    let mode = if matches!(status, "done" | "idle" | "unknown") {
        "resting: delivering wakes it for a new turn"
    } else {
        "mid-turn: it reads news at its next status check"
    };
    let mut lines = vec![
        "## What the lead waits on".into(),
        format!(
            "Lead \"{}\" ({kind}), status {status} ({mode}).",
            quoted(&lead["name"])
        ),
    ];
    if !text(&lead["task"]).is_empty() {
        lines.push(format!("Lead task: {}", flat(text(&lead["task"]), 600)))
    }
    if !rows(&lead["steps"]).is_empty() {
        lines.push("Lead plan (TodoWrite):".into());
        for step in rows(&lead["steps"]).iter().take(12) {
            lines.push(format!(
                "  [{}] {}",
                text(&step["status"]),
                flat(text(&step["content"]), 140)
            ))
        }
    }
    let tail = text(&lead["tail"]).trim();
    if !tail.is_empty() {
        lines.push("Lead recent terminal:".into());
        let mut used = 0;
        let mut start = tail.len();
        for (i, ch) in tail.char_indices().rev() {
            used += ch.len_utf16();
            if used > 1400 {
                break;
            }
            start = i
        }
        lines.extend(tail[start..].split('\n').map(|line| format!("  {line}")));
    }
    let team = rows(&p["teammates"]);
    let working = team.iter().filter(|t| wake::active(t)).count();
    lines.push(format!(
        "\n## Team board: {} other teammates, {working} actively mid-turn, {} settled",
        team.len(),
        team.len() - working
    ));
    lines.extend(team.iter().take(14).map(teammate));
    if team.len() > 14 {
        lines.push(format!("({} more not shown)", team.len() - 14))
    }
    lines.push("\n## Sender".into());
    let sender = &p["sender"];
    let mut who = text(&sender["name"]).to_owned();
    if !text(&sender["task"]).is_empty() {
        who.push_str(&format!(", task: {}", flat(text(&sender["task"]), 240)))
    }
    if !rows(&sender["areas"]).is_empty() {
        who.push_str(&format!(", areas: {}", fields(&sender["areas"], 200)))
    }
    lines.push(format!("{who}."));
    let since = chatter["sinceLastMs"]
        .as_f64()
        .map(|ms| format!("previous update {}s ago", (ms / 1000.).round()))
        .unwrap_or_else(|| "no earlier update".into());
    lines.push(format!("Sender chatter: {} routine updates in the last 5 minutes without a new commit, PR, blocker or question ({} messages total); {since}.",num(&chatter["routine"]),num(&chatter["total"])));
    let m = &p["message"];
    lines.push("\n## Incoming message".into());
    let mut channel = text(&CHANNELS[text(&p["channel"])]).to_owned();
    if !text(&m["kind"]).is_empty() {
        channel.push_str(&format!(", kind {}", text(&m["kind"])))
    }
    if m["progress"] == true {
        channel.push_str(", progress: true (not finished; waits on its own background job)")
    }
    if m["urgent"] == true {
        channel.push_str(", urgent")
    }
    lines.push(format!("Channel: {channel}."));
    lines.push(format!("Artifacts: {}.", artifacts(m)));
    if !text(&m["resultStatus"]).is_empty() {
        lines.push(format!("Result status: {}.", text(&m["resultStatus"])))
    }
    lines.push("Text:".into());
    lines.push(first(text(&m["text"]).trim(), 3000).to_owned());
    lines.join("\n")
}
pub(super) fn build(p: &Value, chatter: &Value, secrets: &Value) -> Reply {
    // Redact before per-field clipping (especially the tail), then re-check
    // fully assembled prompts. Sibling identities stay local to the caller.
    let mut safe = p.clone();
    let mut provider = Provider::new(json!({"kind":"api"}))?;
    fn clean(v: &mut Value, provider: &mut Provider, secrets: &Value) -> Result<(), String> {
        match v {
            Value::String(s) if !s.is_empty() => {
                *v = provider.call("gemini.redact", json!({"text":s,"secrets":secrets}))?
            }
            Value::Object(map) => {
                for item in map.values_mut() {
                    clean(item, provider, secrets)?
                }
            }
            Value::Array(list) => {
                for item in list {
                    clean(item, provider, secrets)?
                }
            }
            _ => {}
        }
        Ok(())
    }
    clean(&mut safe, &mut provider, secrets)?;
    let input = clip(&scrub(&input(&safe, chatter), secrets)?, 14000);
    let channel = text(&safe["channel"]);
    let sender = quoted(&safe["sender"]["name"]);
    let recipient = match channel {
        "team_note" => "working siblings".into(),
        "visit_tell" => "the busy recipient".into(),
        _ => format!("lead \"{}\"", quoted(&safe["lead"]["name"])),
    };
    let traffic = format!(
        "You route inter-agent traffic. Decide how this one incoming {channel} message from \"{sender}\" should reach {recipient}, weighing what the lead waits on (all teammates in a batch, one specific dependency, or any first finding), how many teammates are still actively mid-turn, how chatty the sender has been, and what the message concretely says."
    );
    let mut questions = json!({"traffic":{"type":"choice","instructions":scrub(&traffic,secrets)?,"criteria":*CRITERIA},"pure_chatter":{"type":"noul","instructions":PURE}});
    let mut keys = vec![];
    if channel == "team_note" {
        for (i, s) in rows(&safe["siblings"]).iter().take(12).enumerate() {
            let key = format!("sib_{i}");
            let name = quoted(&s["name"]);
            let mut task = flat(text(&s["task"]), 220);
            if task.is_empty() {
                task = "an unstated task".into()
            }
            let areas = if rows(&s["areas"]).is_empty() {
                "none".into()
            } else {
                fields(&s["areas"], 200)
            };
            let instruction = format!(
                "Teammate \"{name}\" is working on: {task}. Declared edit areas: {areas}. Does this note from \"{sender}\" contain a contract or interface change, a shared file overlap, or a finding that directly affects {name}'s task or areas, so {name} should be interrupted mid-turn to read it now?"
            );
            questions[&key] = json!({"type":"noul","instructions":scrub(&instruction,secrets)?});
            keys.push(json!([key, p["siblings"][i]]));
        }
    }
    Ok(json!({"input":input,"questions":questions,"siblingKeys":keys}))
}
