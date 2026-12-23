use super::*;
fn prs(m: &Value) -> Value {
    static PR: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"https://(?:github\.com|gitlab\.com)/[^\s)<>\]]+/(?:pull|merge_requests)/[0-9]+",
        )
        .unwrap()
    });
    let mut found = vec![];
    for url in m["prUrl"]
        .as_str()
        .filter(|s| !s.is_empty())
        .into_iter()
        .chain(PR.find_iter(text(&m["text"])).map(|m| m.as_str()))
    {
        if !found.contains(&url) {
            found.push(url)
        }
    }
    json!(found)
}
static ASK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:blocked on|blocker|need (?:your|a|the lead'?s?|an?) (?:decision|answer|call|approval|review|input|help|guidance)|needs? (?:your|lead) (?:decision|approval|input|review)|awaiting (?:your|lead|the lead|approval|a decision)|waiting (?:for|on) (?:your|you|the lead|lead|approval|a decision)|please (?:send|forward|confirm|approve|advise|decide|review|merge|reply|answer|let me know)|ready for (?:your|lead) (?:merge|review|approval)|requests? (?:ownership|approval|permission)|can you|could you|should i|do you want|which (?:option|approach) (?:do|should))\b").unwrap()
});
fn signals(s: &str) -> Value {
    static TESTS: LazyLock<Vec<(&str, Regex)>> = LazyLock::new(|| {
        vec![
("question mark",Regex::new(r#"\?"#).unwrap()),
("link",Regex::new(r#"(?i)\bhttps?://"#).unwrap()),
("code span",Regex::new(r#"`"#).unwrap()),
("file path",Regex::new(r#"(?i)(?:^|[\s(])[\w.@-]+/[\w./@-]+|\b[\w-]+\.(?:ts|tsx|js|mjs|cjs|json|md|css|html|kt|kts|swift|py|go|rs|java|rb|yml|yaml|toml|sh|sql|mm|m|h|c|cc|cpp)\b"#).unwrap()),
("commit or hash",Regex::new(r#"(?i)\b[0-9a-f]{7,64}\b"#).unwrap()),
("measured result",Regex::new(r#"(?i)\b\d+\s*(?:/\s*\d+\s*)?(?:tests?|specs?|passed|passing|pass|failed|failing|fails?|files?|ms|sec|seconds?|minutes?|%|errors?|warnings?|lines?|commits?|prs?|issues?|cases?|events?|messages?)\b"#).unwrap()),
("issue or PR reference",Regex::new(r#"(?:^|\s)#\d+\b"#).unwrap()),
("problem or decision word",Regex::new(r#"(?i)\b(?:error|errors|fail\w*|broke\w*|block\w*|stuck|conflict\w*|regress\w*|bug\w*|crash\w*|exception|warn\w*|breaking|contract|schema|interface|signature|migrat\w*|renam\w*|deprecat\w*|decid\w*|decision|question|unsure|unclear|help|permission|denied|timeout|timed out|cannot|can't|unable|revert\w*|secret|leak\w*|overlap\w*|merge\w*|rebase\w*|depend\w*|wait\w* on|need\w*|ask\w*|approve\w*|review\w*)\b"#).unwrap()),
]
    });
    json!(
        TESTS
            .iter()
            .filter_map(|(name, re)| {
                let detected = if *name == "commit or hash" {
                    re.find_iter(s).any(|m| {
                        m.as_str().bytes().any(|b| b.is_ascii_digit())
                            && m.as_str().bytes().any(|b| b.is_ascii_alphabetic())
                    })
                } else {
                    re.is_match(s)
                };
                detected.then_some(name)
            })
            .collect::<Vec<_>>()
    )
}
pub(super) fn active(t: &Value) -> bool {
    matches!(text(&t["status"]), "working" | "starting")
}
fn working(p: &Value) -> usize {
    rows(&p["teammates"]).iter().filter(|t| active(t)).count()
}
fn areas(v: &Value) -> Vec<&str> {
    rows(v)
        .iter()
        .map(|s| text(s).trim().trim_end_matches('*').trim_end_matches('/'))
        .filter(|s| s.encode_utf16().count() >= 3)
        .collect()
}
fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}
fn mentions(s: &str, term: &str, path: bool) -> bool {
    if term.is_empty() {
        return false;
    }
    let term = term.to_ascii_lowercase();
    s.match_indices(&term).any(|(offset, _)| {
        let before = s[..offset].chars().next_back();
        let after = &s[offset + term.len()..];
        !before.is_some_and(|c| word(c) || path && "./-".contains(c))
            && !after
                .chars()
                .next()
                .is_some_and(|c| word(c) || path && c == '-')
            && !(path && after.starts_with('.') && after.chars().nth(1).is_some_and(word))
    })
}
fn addressed(p: &Value, sibling: &Value) -> bool {
    let source = &p["message"];
    let s = text(&source["text"]).to_ascii_lowercase();
    let name = text(&sibling["name"]);
    if mentions(&s, name.strip_suffix(" 🐚").unwrap_or(name).trim(), false) {
        return true;
    }
    let theirs = areas(&sibling["areas"]);
    static EXT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.[a-z0-9]{1,8}$").unwrap());
    if theirs.iter().any(|area| {
        (EXT.is_match(area) || area.contains('/') || area.encode_utf16().count() >= 6)
            && mentions(&s, area, true)
    }) {
        return true;
    }
    areas(&source["areas"]).iter().any(|mine| {
        theirs
            .iter()
            .any(|t| mine.starts_with(t) || t.starts_with(mine))
    })
}
fn coach(p: &Value) -> Value {
    let to = if p["channel"] == "team_note" {
        "your siblings"
    } else {
        text(&p["lead"]["name"])
    };
    json!(format!(
        "Noise gate: this read as status chatter with no concrete findings, so it was not delivered to {to}. Stay heads-down on your task, and send it again once you have concrete outcomes (files, test results, commits or PRs), a blocker, or a question."
    ))
}
impl Recovery {
    fn guard(&mut self, packet: &Value) -> Reply {
        let m = &packet["message"];
        let s = text(&m["text"]);
        self.mission.call("guard",json!({"channel":packet["channel"],"message":m,"active":working(packet),"asks":ASK.is_match(s),"prs":prs(m),"signals":signals(s),"length":s.trim().encode_utf16().count()}))
    }
    fn resolve(&mut self, packet: &Value, guard: &Value, answers: &Value, keys: &Value) -> Reply {
        let siblings = rows(&packet["siblings"])
            .iter()
            .map(|s| json!({"id":s["id"],"addressed":addressed(packet,s)}))
            .collect::<Vec<_>>();
        let keys = rows(keys)
            .iter()
            .map(|pair| json!({"key":pair[0],"id":pair[1]["id"]}))
            .collect::<Vec<_>>();
        let mut verdict=self.mission.call("resolve",json!({"channel":packet["channel"],"message":{"progress":packet["message"]["progress"]},"guard":guard,"answers":answers,"active":working(packet),"siblings":siblings,"keys":keys}))?;
        if verdict["traffic"] == "block_and_coach" {
            verdict["coach"] = coach(packet)
        }
        Ok(verdict)
    }
    fn begin(&mut self, p: Value) -> Reply {
        let mut packet = p["packet"].clone();
        let sender = packet["sender"]["id"].clone();
        let history = self.mission.call("history", json!({"sender":sender}))?;
        for k in ["previousSha", "previousPrs"] {
            if packet["message"][k].is_null() && !history[k].is_null() {
                packet["message"][k] = history[k].clone()
            }
        }
        let guard = self.guard(&packet)?;
        if guard["forced"].is_string() && packet["channel"] != "team_note" {
            return Ok(
                json!({"packet":packet,"guard":guard,"verdict":{"traffic":guard["forced"],"source":"guard","reason":format!("guard: {}",text(&guard["reason"]))}}),
            );
        }
        let chatter = self
            .mission
            .call("chatter", json!({"sender":sender,"now":p["now"]}))?;
        let req = prompt::build(&packet, &chatter, &p["secrets"])?;
        Ok(
            json!({"packet":packet,"guard":guard,"request":req,"timeoutMs":p["timeoutMs"].as_u64().unwrap_or(2500)}),
        )
    }
    fn finish(&mut self, p: Value) -> Reply {
        let packet = &p["packet"];
        let res = &p["response"];
        let verdict = if p["verdict"].is_object() {
            p["verdict"].clone()
        } else if res["ok"] != true || !text(&res["blockedReason"]).is_empty() {
            self.mission.call("failure", json!({"now":p["now"]}))?;
            let why = if res["ok"] == true {
                format!("skipped ({})", text(&res["blockedReason"]))
            } else {
                text(&res["error"]).to_owned()
            };
            let reason = prompt::scrub(&why, &p["secrets"])?;
            return Ok(
                json!({"traffic":"wake_immediately","source":"fail_open","reason":first(&reason,160)}),
            );
        } else {
            let mut v = self.resolve(packet, &p["guard"], &res["answers"], &p["keys"])?;
            for key in ["latencyMs", "inputTokens"] {
                if res[key].is_number() {
                    v[key] = res[key].clone()
                }
            }
            v
        };
        let m = &packet["message"];
        self.mission.call("record",json!({"sender":packet["sender"]["id"],"now":p["now"],"channel":packet["channel"],"verdict":verdict,"siblings":rows(&packet["siblings"]).len(),"forced":p["guard"]["forced"],"prs":prs(m),"message":{"pushedSha":m["pushedSha"],"previousSha":m["previousSha"],"commits":m["commits"]}}))?;
        Ok(verdict)
    }
    pub(super) fn wake(&mut self, action: &str, p: Value) -> Reply {
        match action {
            "active" => Ok(json!(active(&p))),
            "asks" => Ok(json!(ASK.is_match(text(&p)))),
            "signals" => Ok(signals(text(&p))),
            "prs" => Ok(prs(&p)),
            "guard" => self.guard(&p),
            "addressed" => Ok(json!(addressed(&p["packet"], &p["sibling"]))),
            "coach" => Ok(coach(&p)),
            "resolve" => self.resolve(&p["packet"], &p["guard"], &p["answers"], &p["keys"]),
            "build" => prompt::build(&p["packet"], &p["chatter"], &p["secrets"]),
            "begin" => self.begin(p),
            "finish" => self.finish(p),
            _ => self.mission.call(action, p),
        }
    }
}
