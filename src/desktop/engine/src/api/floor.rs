//! Route only requests admitted by the floor allowlist. A negative decision
//! must precede worker lookup, body reads, or opening a host application.
use super::*;
pub(super) fn route(dispatch: &mut Dispatch, p: &Value) -> Reply {
    if dispatch.call("floorPath", json!({"path":p["path"],"method":p["method"]}))? != true {
        return Ok(json!({"kind":"skip"}));
    }
    let path = s(&p["path"]);
    let kind = match path {
        "/api/chat/attachment" => "attachment",
        "/api/term/paths" => "paths",
        "/api/term/path/open" => "open",
        "/api/term/file" => "preview",
        "/api/thread/image" => "image",
        "/api/thread/files" => "files",
        "/api/thread/file" => "file",
        "/api/term/drop" => "drop",
        "/api/prompt/image" => "prompt",
        "/api/changes/file" => "changes",
        s if s.starts_with("/api/factory/") => {
            return Ok(json!({"kind":"factory","rest":&s["/api/factory".len()..]}));
        }
        "/api/jira/ticket" => "ticket",
        s if s.starts_with("/api/whiteboard/") => "whiteboard",
        s if s.starts_with("/api/gh/") => {
            let number = p["number"].as_u64().unwrap_or(0);
            if path != "/api/gh/labels" && !(1..=9007199254740991).contains(&number) {
                return Ok(json!({"kind":"send","reply":error(400,"Bad number")}));
            }
            if p["floor"] != true {
                return Ok(json!({"kind":"send","reply":error(404,"No such floor")}));
            }
            let command = match path {
                "/api/gh/labels" => "labels",
                "/api/gh/pull" => "pull",
                "/api/gh/issue" => "issue",
                "/api/gh/pull/diff" => "diff",
                _ => return Ok(json!({"kind":"send","reply":error(404,"Not found")})),
            };
            return Ok(json!({"kind":"github","command":command,"number":number}));
        }
        _ => "skip",
    };
    Ok(json!({"kind":kind,"delete":p["method"]=="DELETE","image":p["raw"]=="image"}))
}
pub(super) fn call(action: &str, p: &Value) -> Reply {
    Ok(match action {
        "upload" => match s(&p["result"]) {
            "busy" => error(
                429,
                "This floor is uploading other attachments. Try sending again.",
            ),
            "empty" => error(400, "Choose at least one attachment."),
            "limit" => error(413, s(&p["limitsText"])),
            _ => error(400, "Could not read the attachments."),
        },
        "attachment" => json!({
            "content-type":p["type"],
            "content-disposition":format!("{}; filename=\"{}\"",if p["image"]==true{"inline"}else{"attachment"},s(&p["name"])),
            "content-length":p["length"],
            "cache-control":"no-store",
            "content-security-policy":"default-src 'none'; sandbox",
            "x-content-type-options":"nosniff",
            "cross-origin-resource-policy":"same-origin"
        }),
        "attachmentGone" => error(404, "This attachment is no longer available."),
        "terminalMissing" => error(404, "No local terminal workspace."),
        "terminalBody" => {
            if p == "too large" {
                error(413, "That request is too large.")
            } else {
                error(400, "Send JSON with paths.")
            }
        }
        "fileMissing" => error(404, "File not found in the terminal workspace."),
        "opened" => ok(if p == true {
            json!({"ok":true,"revealed":true})
        } else {
            json!({"ok":true})
        }),
        "openFailed" => error(500, "The default application could not open that file."),
        "private" => error(403, "Private files cannot be previewed."),
        "pictureGone" => error(404, "That picture is no longer in the conversation."),
        "notLocal" => error(
            404,
            "Workspace files are available only for local Droid workers.",
        ),
        "threadError" => {
            let mut result = error(p["status"].as_u64().unwrap_or(500) as u16, s(&p["error"]));
            if p["binary"] == true {
                result["body"]["binary"] = json!(true);
            }
            result
        }
        "uploadLimit" => {
            let mb = p["max"].as_f64().unwrap_or_default() / 1048576.;
            if p["drop"] == true {
                json!(format!(
                    "That file is too big to drop into a terminal ({mb} MB at most)"
                ))
            } else {
                json!(format!(
                    "That picture is too big to send with a prompt ({mb} MB at most)"
                ))
            }
        }
        "drop" => {
            if s(p).is_empty() {
                error(500, "The office could not keep that file")
            } else {
                ok(json!({"path":p}))
            }
        }
        "dropFailed" => error(
            502,
            "The office could not transfer that file to the SSH worker",
        ),
        "stage" => {
            if s(p).is_empty() {
                error(
                    415,
                    "Only PNG, JPEG, GIF and WebP pictures can be sent with a prompt",
                )
            } else {
                ok(json!({"id":p}))
            }
        }
        "jira" => {
            let code = match p["status"].as_u64() {
                Some(code @ (400 | 403 | 404)) => code as u16,
                _ => 502,
            };
            error(code, s(&p["error"]))
        }
        "diff" => {
            json!({"content-type":"text/plain; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"})
        }
        "github" => error(502, s(p)),
        _ => return Err(format!("Unknown floor response {action}")),
    })
}
