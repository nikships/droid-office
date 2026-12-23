use super::*;
use crate::workers::Workers;

const DENY_TASK: &str = "Droid Office refuses Droid's built-in Task tool. If you may hire, delegate with team_hire (Office MCP): the subagent gets its own desk, terminal and worktree the owner can watch. Otherwise do the work yourself.";
const SSH_TASK: &str = "Subagents are not available to SSH workers. Do the focused task yourself in the remote checkout.";
const EXEC_REGEX: &str = r#"(^|[\s;&|(`/])droid["']?\s+exec(\s|$)"#;
const DENY_EXEC: &str = "Droid Office refuses `droid exec`: a headless Droid has no desk, terminal or report the owner can see. If you may hire, delegate with team_hire (Office MCP; pick a model from team_models, worktree: false for read-only work): the subagent gets its own desk and terminal, and its report comes back through the office. Otherwise ask your lead with team_report (question: true), or do the work yourself.";

pub(super) struct Settings {
    init: V,
    saved: HashMap<PathBuf, String>,
}

fn roots(p: &V) -> V {
    if p["platform"] != "win32" {
        return json!(["/"]);
    }
    let mut roots = (b'A'..=b'Z')
        .map(|b| format!("{}:\\", char::from(b)))
        .collect::<Vec<_>>();
    for name in values(&p["extraPaths"]) {
        let name = name.replace('/', "\\").to_uppercase();
        let Some(unc) = name.strip_prefix("\\\\") else {
            continue;
        };
        let mut parts = unc.split('\\').filter(|s| !s.is_empty());
        if let (Some(host), Some(share)) = (parts.next(), parts.next()) {
            let root = format!("\\\\{host}\\{share}\\");
            if !roots.contains(&root) {
                roots.push(root)
            }
        }
    }
    json!(roots)
}
fn decision(matcher: &str, permission: &str, reason: &str) -> V {
    let body = json!({"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":permission,"permissionDecisionReason":reason}});
    let command = format!("cat >/dev/null; printf '%s' {}", quote(&body.to_string()));
    json!({"matcher":matcher,"hooks":[{"type":"command","command":command}]})
}
fn portable(node: &str, event: &str, version: u64) -> String {
    format!(
        r#"if [ -z "$DROID_OFFICE_WORKER_ID" ] || [ -z "$DROID_OFFICE_HOOK_URL" ]; then exit 0; fi; body=$(cat); if command -v curl >/dev/null 2>&1; then printf '%s' "$body" | curl -sSf --connect-timeout 0.5 -m 2 -X POST -H "Authorization: Bearer $DROID_OFFICE_HOOK_TOKEN" -H "Content-Type: application/json" --data-binary @- "$DROID_OFFICE_HOOK_URL/hooks/droid?worker=$DROID_OFFICE_WORKER_ID&event={event}&v={version}" 2>/dev/null; c=$?; if [ $c -eq 0 ] || [ $c -eq 28 ]; then exit 0; fi; printf '%s' "$body" | {node} {event} spool >/dev/null 2>&1; else printf '%s' "$body" | {node} {event} reply 2>/dev/null; fi; true"#
    )
}
fn prompt(p: &V) -> V {
    let mut text = field(p, "text").to_owned();
    let visits = field(p, "visits");
    if !visits.is_empty() && text.contains(visits) {
        text = text.replace(visits, "").trim().to_owned();
        while text.contains("\n\n\n") {
            text = text.replace("\n\n\n", "\n\n")
        }
    }
    if let Some(source) = p["fork"].as_str() {
        let files = if p["private"] == true {
            "Your files are a private snapshot in your own worktree."
        } else {
            "You share this floor’s folder with the original worker. Files are not copied or isolated; coordinate before editing the same files."
        };
        if !text.is_empty() {
            text += "\n\n"
        }
        text += &format!(
            "You are {}, an independent fork of {source}'s conversation. {files} The original may keep working. You are not the original worker or its subagent: use your own worker id and do not act on its terminal, worktree or team.",
            field(p, "name")
        );
    }
    if text.is_empty() {
        V::Null
    } else {
        json!(text)
    }
}
impl Settings {
    pub(super) fn new(mut init: V) -> Res<Self> {
        if let Some(home) = init["dataDir"].as_str() {
            let root = Path::new(home);
            let spool = root.join("hook-spool");
            if spool.is_symlink() {
                return Err("Refusing a redirected worker hook spool".into());
            }
            let mut builder = fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            builder.recursive(true).create(spool).map_err(err)?;
            // Preserve existing sessions' hook command and the timestamp used by floorIdentity.
            write(&root.join("hook.cjs"), field(&init, "hook"))?;
            init["hook"].take();
        }
        Ok(Self {
            init,
            saved: HashMap::new(),
        })
    }
    fn directory(&self) -> Res<&Path> {
        self.init["dataDir"]
            .as_str()
            .map(Path::new)
            .ok_or_else(|| "Missing worker settings directory".into())
    }
    fn hooks(&self, p: &V, ssh: bool) -> Res<V> {
        let root = self.directory()?;
        let version = self.init["version"]
            .as_u64()
            .ok_or("Missing hook version")?;
        let mut hooks = json!({});
        let mut pre = vec![];
        if !ssh && p["office"] == true {
            let mut entry = decision("Execute", "deny", DENY_EXEC);
            entry["commandRegex"] = json!(EXEC_REGEX);
            pre.push(entry)
        }
        if ssh || p["deny"] == true {
            pre.push(decision(
                "Task",
                "deny",
                if ssh { SSH_TASK } else { DENY_TASK },
            ))
        }
        if p["allow"].is_object() {
            pre.push(decision(
                field(&p["allow"], "matcher"),
                "allow",
                field(&p["allow"], "reason"),
            ))
        }
        for event in values(&self.init["events"]) {
            if !event.bytes().all(|b| b.is_ascii_alphabetic()) {
                return Err("Invalid hook event".into());
            }
            let command = if ssh {
                portable(
                    &format!(
                        "node {}",
                        quote(&format!("{}/hook.cjs", field(&self.init, "marker")))
                    ),
                    event,
                    version,
                )
            } else if let Some(helper) = self.init["helper"].as_str() {
                format!(
                    "{} hook {} {} v={version}",
                    quote(helper),
                    quote(&root.join("hook-spool").to_string_lossy()),
                    quote(event)
                )
            } else {
                let node = format!(
                    "{} {}",
                    quote(field(&self.init, "node")),
                    quote(&root.join("hook.cjs").to_string_lossy())
                );
                portable(&node, event, version)
            };
            let mut entries = if event == "PreToolUse" {
                std::mem::take(&mut pre)
            } else {
                vec![]
            };
            entries.push(json!({"hooks":[{"type":"command","command":command}]}));
            hooks[event] = V::Array(entries)
        }
        Ok(hooks)
    }
    fn save(&mut self, name: &str, value: V) -> Res<V> {
        let file = self.directory()?.join(name);
        let text = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
        if self.saved.get(&file) != Some(&text) || file.is_symlink() || !file.exists() {
            write(&file, &text)?;
            if self.saved.len() > 64 {
                self.saved.clear()
            }
            self.saved.insert(file.clone(), text);
        }
        Ok(json!(file))
    }
    pub(super) fn call(&mut self, op: &str, p: V) -> Res<V> {
        match op {
            "roots" => Ok(roots(&p)),
            "prompt" => Ok(prompt(&p)),
            "system" => {
                let file = self
                    .directory()?
                    .join(format!("system-{}.md", safe_id(field(&p, "id"))?));
                if let Some(text) = p["text"].as_str().filter(|t| !t.is_empty()) {
                    if write(&file, &format!("{text}\n")).is_ok() {
                        return Ok(json!(file));
                    }
                } else {
                    let _ = fs::remove_file(file);
                }
                Ok(V::Null)
            }
            "local" | "ssh" => {
                let mut profile = Workers::new(json!({"kind":"profile"}))?;
                let hooks = self.hooks(&p, op == "ssh")?;
                let pinned = &p["pinned"];
                if op == "ssh" {
                    let merged = profile.call(
                        "ssh",
                        json!({"file":p["file"],"hooks":hooks,"pinned":pinned}),
                    )?;
                    return Ok(json!(
                        serde_json::to_string_pretty(&merged).map_err(|e| e.to_string())?
                    ));
                }
                let base = profile.call("local", json!({"hooks":hooks}))?;
                let file = self.save("droid-hooks.json", base)?;
                if pinned["model"].is_null() && pinned["effort"].is_null() {
                    return Ok(file);
                }
                let overlay = profile.call("local", json!({"hooks":hooks,"pinned":pinned}))?;
                self.save(
                    &format!("droid-{}.json", safe_id(field(&p, "id"))?),
                    overlay,
                )
            }
            _ => Err("Unknown launch settings action".into()),
        }
    }
}
