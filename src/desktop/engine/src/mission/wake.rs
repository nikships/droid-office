//! Decide whether a worker update deserves attention. Text matching and Gemini
//! requests stay with the client. The model never overrides a forced wake.
use super::{Value, json, number, rows, text};
use std::collections::HashMap;
const WAKE: &str = "wake_immediately";
const HOLD: &str = "hold_for_batch";
const SILENT: &str = "record_silently";
const BLOCK: &str = "block_and_coach";
const WINDOW: i64 = 300_000;
const BLOCK_TRAFFIC: f64 = 0.85;
const BLOCK_CHATTER: f64 = 0.88;
fn ending(p: &Value) -> bool {
    p["channel"] == "done" || (p["channel"] == "team_report" && p["message"]["progress"] != true)
}
fn fresh_sha(m: &Value) -> bool {
    !text(&m["pushedSha"]).is_empty() && m["pushedSha"] != m["previousSha"]
}
fn guard(p: &Value) -> Value {
    let m = &p["message"];
    let channel = text(&p["channel"]);
    let visit = channel == "visit_tell";
    let kind = text(&m["kind"]);
    let protected = matches!(
        kind,
        "question" | "blocker" | "test" | "ask" | "handoff" | "reply"
    );
    let result = text(&m["resultStatus"]);
    let forced = if m["question"] == true {
        "question".into()
    } else if protected && !visit {
        format!("kind {kind}")
    } else if m["urgent"] == true && !visit {
        "urgent".into()
    } else if matches!(result, "failed" | "blocked") {
        format!("result {result}")
    } else if number(&m["conflicts"]) > 0 {
        "merge conflicts".into()
    } else if !visit && p["asks"] == true {
        "asks for action".into()
    } else if (channel == "lead_notify" || (channel == "team_report" && m["progress"] == true))
        && rows(&p["prs"])
            .iter()
            .any(|pr| !rows(&m["previousPrs"]).contains(pr))
    {
        "new pull request".into()
    } else if ending(p) && number(&p["active"]) == 0 {
        "last active teammate finished".into()
    } else {
        String::new()
    };
    let mut reasons = Vec::new();
    if m["question"] == true {
        reasons.push(json!("question"))
    }
    if protected {
        reasons.push(json!(format!("kind {kind}")))
    }
    if m["urgent"] == true {
        reasons.push(json!("urgent"))
    }
    match channel {
        "team_report" | "done" => reasons.push(json!(format!("{channel} always records"))),
        "lead_notify" if kind != "update" => reasons.push(json!("lead_notify beyond update")),
        "visit_tell" if kind != "tell" => reasons.push(json!("visit beyond tell")),
        "team_note" if m["areasChanged"] == true => reasons.push(json!("team_note declares areas")),
        _ => {}
    }
    if !text(&m["prUrl"]).is_empty()
        || fresh_sha(m)
        || ["commits", "images", "conflicts"]
            .iter()
            .any(|k| number(&m[*k]) > 0)
    {
        reasons.push(json!("artifacts"))
    }
    reasons.extend_from_slice(rows(&p["signals"]));
    if number(&p["length"]) > 600 {
        reasons.push(json!("long message"))
    }
    let mut out = json!({"blockable":reasons.is_empty(),"noBlock":reasons});
    if !forced.is_empty() {
        out["forced"] = json!(WAKE);
        out["reason"] = json!(forced)
    }
    out
}
fn resolve(p: &Value) -> Value {
    let answers = &p["answers"];
    let traffic = &answers["traffic"];
    let g = &p["guard"];
    let channel = text(&p["channel"]);
    let active = number(&p["active"]);
    let mut probs = json!({});
    let mut choice = "";
    if traffic["type"] == "choice"
        && matches!(text(&traffic["choice"]), WAKE | HOLD | SILENT | BLOCK)
    {
        choice = text(&traffic["choice"]);
        for key in [WAKE, HOLD, SILENT, BLOCK] {
            if let Some(prob) = traffic["probabilities"].get(key) {
                probs[key] = prob.clone()
            }
        }
        if probs.get(choice).is_none() {
            probs[choice] = traffic["confidence"].clone()
        }
    }
    let chatter = &answers["pure_chatter"];
    let pure = if chatter["type"] == "noul" {
        chatter["noul"].as_f64()
    } else {
        None
    };
    let confidence = probs[choice].as_f64().unwrap_or_default();
    let quiet = confidence
        + if choice == BLOCK {
            probs[SILENT].as_f64().unwrap_or_default()
        } else {
            0.
        };
    let mut source = "model";
    let (mut verdict, mut reason) = if let Some(forced) = g["forced"].as_str() {
        source = "guard";
        (forced, format!("guard: {}", text(&g["reason"])))
    } else if choice == BLOCK
        && g["blockable"] == true
        && confidence >= BLOCK_TRAFFIC
        && pure.unwrap_or_default() >= BLOCK_CHATTER
    {
        (BLOCK, "dual high-confidence chatter lock".into())
    } else if choice.is_empty() {
        (WAKE, "no traffic answer".into())
    } else if choice == WAKE {
        (WAKE, format!("model chose {choice}"))
    } else if quiet < 0.5 {
        (WAKE, format!("{choice} below 0.5"))
    } else if channel == "team_note" && choice == HOLD {
        (WAKE, "note held means relevant siblings hear it now".into())
    } else if choice == HOLD || ending(p) {
        if matches!(channel, "team_report" | "done") && active > 0 {
            (HOLD, format!("{choice} held for {active} active teammates"))
        } else if !ending(p) {
            (SILENT, format!("{choice} mid-turn"))
        } else {
            (WAKE, format!("{choice} without active teammates"))
        }
    } else if choice == BLOCK {
        (SILENT, "block downgraded under guardrails".into())
    } else {
        (SILENT, "routine update".into())
    };
    if channel == "visit_tell" && !matches!(verdict, WAKE | BLOCK) {
        verdict = WAKE;
        reason = "visit tells deliver unless blocked as chatter".into()
    }
    let mut out = json!({"source":source,"probabilities":probs,"traffic":verdict,"reason":reason});
    if let Some(pure) = pure {
        out["pureChatter"] = json!(pure)
    }
    if channel == "team_note" {
        let siblings = rows(&p["siblings"]);
        let keys = rows(&p["keys"]);
        if matches!(verdict, SILENT | BLOCK) || keys.len() == siblings.len() {
            let notify: Vec<_> = siblings
                .iter()
                .filter(|s| {
                    verdict != BLOCK
                        && (s["addressed"] == true
                            || (verdict != SILENT
                                && keys.iter().any(|k| {
                                    let answer = &answers[text(&k["key"])];
                                    k["id"] == s["id"]
                                        && (answer["type"] != "noul"
                                            || answer["noul"].as_f64().is_some_and(|v| v >= 0.6))
                                })))
                })
                .map(|s| &s["id"])
                .collect();
            out["notify"] = json!(notify);
        }
    }
    out
}
#[derive(Default)]
struct Sender {
    entries: Vec<(i64, bool)>,
    sha: Option<String>,
    prs: Vec<Value>,
}
pub struct Wake {
    stats: Value,
    senders: HashMap<String, Sender>,
}
impl Wake {
    pub fn new(init: Value) -> Self {
        Self {
            stats: init["stats"].clone(),
            senders: HashMap::new(),
        }
    }
    fn add(&mut self, k: &str, value: i64) {
        self.stats[k] = json!(number(&self.stats[k]) + value)
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let sender = text(&p["sender"]);
        let now = number(&p["now"]);
        match action {
            "config" => {
                Ok(json!({"traffic":BLOCK_TRAFFIC,"chatter":BLOCK_CHATTER,"window":WINDOW}))
            }
            "guard" => Ok(guard(&p)),
            "resolve" => Ok(resolve(&p)),
            "stats" => Ok(self.stats.clone()),
            "history" => {
                let mut out = json!({});
                if let Some(s) = self.senders.get(sender) {
                    if let Some(sha) = &s.sha {
                        out["previousSha"] = json!(sha)
                    }
                    if !s.prs.is_empty() {
                        out["previousPrs"] = json!(s.prs)
                    }
                }
                Ok(out)
            }
            "chatter" => {
                let entries: Vec<_> = self
                    .senders
                    .get(sender)
                    .into_iter()
                    .flat_map(|s| s.entries.iter())
                    .filter(|(at, _)| now.saturating_sub(*at) <= WINDOW)
                    .collect();
                let mut out = json!({"routine":entries.iter().filter(|(_,r)|*r).count(),"total":entries.len()});
                if let Some((at, _)) = entries.last() {
                    out["sinceLastMs"] = json!(now.saturating_sub(*at))
                }
                Ok(out)
            }
            "failure" => {
                self.stats["lastAt"] = json!(now);
                self.add("failedOpen", 1);
                Ok(Value::Null)
            }
            "record" => {
                let v = &p["verdict"];
                self.stats["lastAt"] = json!(now);
                self.add("evaluated", 1);
                self.add(
                    match text(&v["traffic"]) {
                        WAKE => "woken",
                        HOLD => "held",
                        SILENT => "silent",
                        _ => "blocked",
                    },
                    1,
                );
                if let Some(latency) = v.get("latencyMs") {
                    self.stats["lastLatencyMs"] = latency.clone()
                }
                self.add("inputTokens", number(&v["inputTokens"]));
                if p["channel"] == "team_note" && v["notify"].is_array() {
                    self.add(
                        "siblingFiltered",
                        (number(&p["siblings"]) - rows(&v["notify"]).len() as i64).max(0),
                    )
                }
                let m = &p["message"];
                let prs = rows(&p["prs"]);
                let routine = p["forced"].is_null()
                    && prs.is_empty()
                    && number(&m["commits"]) == 0
                    && !fresh_sha(m);
                let s = self.senders.entry(sender.into()).or_default();
                s.entries
                    .retain(|(at, _)| now.saturating_sub(*at) <= WINDOW);
                s.entries.push((now, routine));
                if s.entries.len() > 50 {
                    s.entries.remove(0);
                }
                if !text(&m["pushedSha"]).is_empty() {
                    s.sha = Some(text(&m["pushedSha"]).into())
                }
                if !prs.is_empty() {
                    let mut next = vec![];
                    for pr in s
                        .prs
                        .iter()
                        .chain(prs)
                        .skip((s.prs.len() + prs.len()).saturating_sub(20))
                    {
                        if !next.contains(pr) {
                            next.push(pr.clone())
                        }
                    }
                    s.prs = next;
                }
                Ok(Value::Null)
            }
            _ => Err(format!("Unknown wake action {action}")),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guard_overrides_both_model_votes() {
        let mut p = json!({"channel":"team_note","message":{"question":true},"answers":{"traffic":{"type":"choice","choice":BLOCK,"confidence":1},"pure_chatter":{"type":"noul","noul":1}}});
        p["guard"] = guard(&p);
        assert_eq!(resolve(&p)["traffic"], WAKE);
        p["message"] = json!({});
        p["guard"] = guard(&p);
        assert_eq!(resolve(&p)["traffic"], BLOCK);
    }
}
