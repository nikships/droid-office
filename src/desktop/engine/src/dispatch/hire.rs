//! A hire may cross several awaits. Resolve the request once, then validate
//! observable state again immediately before consuming a seat or a session.
use super::{clip, list, text};
use serde_json::{Value, json};

pub(super) fn plan(p: &Value) -> Value {
    let m = &p["message"];
    let reject = |error: &str| json!({"error":error,"unstage":true});
    let refuse = |error: &str| json!({"error":error});
    let resume = m.get("resumeSessionId");
    let fork = m.get("forkSessionId");
    let saved = resume.or(fork);
    let restricted = p["guest"] == true || p["ownerTool"] == true;
    let agent = m["kind"] != "shell";
    let ssh = m["ssh"].is_object();
    let cloud = m["cloud"].is_object();
    let worktree = m["worktree"] == true;
    let local = p["floor"].as_str();
    if m.get("setupRevision").is_some()
        && (restricted
            || m["requestFloor"].as_str() != local
            || m["kind"] != "agent"
            || !worktree
            || ssh
            || cloud
            || !list(&m["repos"]).is_empty()
            || saved.is_some())
    {
        return reject("A setup worker must be a local Droid in its own worktree on this floor.");
    }
    if let Some(value) = saved {
        if restricted {
            return refuse("Only the office owner can hire from a saved session");
        }
        if resume.is_some() && fork.is_some() {
            return reject("Choose either resume or fork, not both");
        }
        if m.get("kind").is_some_and(|v| v != "agent")
            || m.get("cloud").is_some()
            || m.get("ssh").is_some()
        {
            return reject("Only a local Droid can resume or fork a saved session");
        }
        let id = text(value);
        if !(1..=160).contains(&id.len())
            || !id.as_bytes()[0].is_ascii_alphanumeric()
            || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        {
            return reject("Invalid Droid session ID");
        }
    }
    if (ssh || cloud) && !agent {
        return refuse("A shell runs on this machine: only a Droid can work on a Factory computer");
    }
    if ssh && p["pictures"] == true {
        return refuse("Pictures are not available to SSH workers yet");
    }
    let mut repos = Vec::new();
    if !ssh && !cloud {
        let max = p["maxRepos"].as_u64().unwrap_or(8).min(64) as usize;
        for requested in list(&m["repos"]).iter().take(max + 1) {
            let id = clip(text(requested), 64);
            if repos.iter().any(|r: &Value| r["floor"] == id) {
                continue;
            }
            if Some(id) == local {
                return reject("The worker's own floor's project is already in its workspace");
            }
            let Some(other) = list(&p["floors"]).iter().find(|f| f["floor"] == id) else {
                return reject("That project is no longer in the building");
            };
            if other["plain"] == true {
                return reject(&format!(
                    "{} is a plain folder, not a git checkout, so a worker can't have a worktree of it",
                    text(&other["name"])
                ));
            }
            let mut repo = other.clone();
            repo.as_object_mut()
                .expect("observed floor")
                .shift_remove("plain");
            repos.push(repo);
        }
    }
    let mode = if ssh {
        "ssh"
    } else if cloud {
        "cloud"
    } else {
        "local"
    };
    let mut out = json!({"mode":mode,"kind":if agent{"agent"}else{"shell"},"worktree":worktree,
        "desk":clip(text(&m["deskId"]),32),"repos":repos,"prepare":if worktree{"worktree"}else if agent{"base"}else{"direct"}});
    if agent && let Some(n) = super::commands::issue(m) {
        out["issue"] = n.into();
    }
    if let Some(id) = saved {
        out["savedSessionId"] = id.clone();
    }
    if let Some(model) = m.get("model") {
        out["model"] = clip(text(model), 257).into();
    }
    if list(&p["efforts"]).contains(&m["effort"]) {
        out["effort"] = m["effort"].clone();
    }
    if let Some(prompt) = m["prompt"].as_str().filter(|s| !s.is_empty()) {
        out["prompt"] = clip(prompt, 20000).into();
    }
    if ssh || cloud {
        out["computerId"] = clip(text(&m[mode]["computerId"]), 128).into();
    }
    out
}
pub(super) fn check(p: &Value) -> Value {
    if p["floor"] != p["current"] {
        return json!({"error":"The active floor changed before hiring. No worker was hired.","moved":true});
    }
    if let Some(revision) = p.get("expected")
        && (!revision.is_string() || revision != &p["actual"])
    {
        return json!({"error":"The setup changed. Reopen worktree setup to review the current plan.","refresh":true});
    }
    if p["resume"].is_string() && list(&p["sessions"]).contains(&p["resume"]) {
        return json!({"error":"A worker in this office already uses that session"});
    }
    json!({})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn saved_sessions_are_owner_only_and_exclusive() {
        let mut request = json!({"message":{"resumeSessionId":"id-1"},"guest":true});
        assert!(plan(&request)["error"].is_string());
        request["guest"] = false.into();
        assert_eq!(plan(&request)["savedSessionId"], "id-1");
        assert!(check(&json!({"resume":"id-1","sessions":["id-1"]}))["error"].is_string());
        request["message"]["forkSessionId"] = "id-2".into();
        assert_eq!(plan(&request)["unstage"], true);
    }
    #[test]
    fn revalidate_floor_and_setup_after_fetch() {
        assert_eq!(check(&json!({"floor":"a","current":"b"}))["moved"], true);
        assert_eq!(
            check(&json!({"expected":"1","actual":"2"}))["refresh"],
            true
        );
        assert!(plan(&json!({"message":{"setupRevision":"x","kind":"agent","worktree":true,"requestFloor":"f","cloud":{}},"floor":"f"}))["error"].is_string());
    }
}
