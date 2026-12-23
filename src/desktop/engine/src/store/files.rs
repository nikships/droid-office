//! Canonical card folders and file change tracking. Watches wake the host;
//! signatures include inode/ctime so same-length saves and renames are seen.
use super::{list, text};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

fn safe(raw: &str, fallback: &str) -> String {
    let mut name = String::new();
    let mut dash = false;
    for c in raw.chars() {
        if c.is_ascii_alphanumeric() || "_.-".contains(c) {
            dash = false;
            name.push(c)
        } else if !dash {
            name.push('-');
            dash = true
        }
    }
    let name = name.trim_start_matches(['.', '-']);
    if name.is_empty() {
        fallback.into()
    } else {
        name.into()
    }
}
fn canonical(path: &Path) -> PathBuf {
    let mut missing = vec![];
    let mut at = path;
    loop {
        if let Ok(mut resolved) = fs::canonicalize(at) {
            for p in missing.into_iter().rev() {
                resolved.push(p)
            }
            return resolved;
        }
        let (Some(parent), Some(name)) = (at.parent(), at.file_name()) else {
            return path.to_owned();
        };
        missing.push(name);
        at = parent
    }
}
fn card(parts: &[&str]) -> bool {
    parts.len() >= 4
        && parts[0] == ".droid-office"
        && parts[1] == "cards"
        && !parts[2].starts_with('.')
        && !parts[2..].contains(&"..")
}
fn root(p: &Value) -> Value {
    let real = canonical(Path::new(text(&p["file"])));
    for base in list(&p["bases"]) {
        let parent = canonical(Path::new(text(base)));
        if let Ok(rel) = real.strip_prefix(&parent) {
            let parts: Vec<_> = rel.iter().map(|c| c.to_str().unwrap_or_default()).collect();
            if card(&parts) {
                return json!({"base":base,"worker":parts[2],"real":real});
            }
        }
    }
    Value::Null
}
fn place(parts: &[Value]) -> Value {
    let Some(index) = parts.iter().position(|v| v == ".droid-office") else {
        return json!({"in":"work"});
    };
    let mut tail = &parts[index..];
    loop {
        let next = tail[1..]
            .iter()
            .position(|v| v == ".droid-office")
            .map(|i| i + 1);
        match (tail.get(1).map(text), next) {
            (Some("worktrees"), None) if tail.len() >= 3 => return json!({"in":"work"}),
            (Some("worktrees"), Some(3)) => tail = &tail[3..],
            (Some("orchestrator"), Some(2)) => tail = &tail[2..],
            (_, None) => {
                return json!({"in":"state","sub":tail.get(1),"rest":tail.get(2..).unwrap_or_default()});
            }
            _ => return json!({"in":"unknown"}),
        }
    }
}
fn signature(path: &Path) -> String {
    let Ok(meta) = fs::metadata(path) else {
        return "-".into();
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        format!(
            "{}:{}:{}:{}",
            meta.len(),
            i128::from(meta.mtime()) * 1_000_000_000 + i128::from(meta.mtime_nsec()),
            i128::from(meta.ctime()) * 1_000_000_000 + i128::from(meta.ctime_nsec()),
            meta.ino()
        )
    }
    #[cfg(not(unix))]
    {
        format!(
            "{}:{:?}:{:?}",
            meta.len(),
            meta.modified().ok(),
            meta.created().ok()
        )
    }
}
fn walk(dir: &Path, out: &mut Vec<String>) {
    let Ok(children) = fs::read_dir(dir) else {
        out.push(format!("{}:-", dir.display()));
        return;
    };
    let mut paths: Vec<_> = children.flatten().map(|f| f.path()).collect();
    paths.sort();
    for path in paths {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        out.push(format!("{}:{}", path.display(), signature(&path)));
        if fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir()) {
            walk(&path, out)
        }
    }
}
fn ignored(name: &str, app: bool) -> bool {
    name.split(['/', '\\'])
        .filter(|s| !s.is_empty())
        .enumerate()
        .any(|(i, part)| {
            let env = app && i == 0 && (part == ".env" || part.starts_with(".env."));
            part == "node_modules"
                || app && i == 0 && part == "dist"
                || part.starts_with('.') && !env
        })
}
fn plan(card: &Value) -> Value {
    let id = text(&card["id"]);
    if card["kind"] == "canvas" {
        return json!(format!(
            "Card \"{id}\" is a canvas: there is no file to check out. Add marks to it instead."
        ));
    }
    let content = &card["content"];
    let Some(files) = content["files"].as_object() else {
        return json!(format!("Card \"{id}\" has no content to check out."));
    };
    let format = text(&content["format"]);
    let mut all: Vec<_> = files
        .iter()
        .map(|(name, file)| json!({"rel":name,"hash":file["hash"]}))
        .collect();
    if format == "markdown" {
        if !files.contains_key("document.md") {
            return json!(format!(
                "Card \"{id}\" lost its Markdown source, so there is nothing editable to export."
            ));
        }
        all.retain(|f| f["rel"] != "index.html");
        return json!({"files":all,"target":"document.md","dir":false,"notes":[]});
    }
    if matches!(format, "image" | "video") {
        let poster = all
            .iter()
            .find(|f| {
                format == "video" && text(&f["rel"]).to_ascii_lowercase().starts_with("poster.")
            })
            .cloned();
        all.retain(|f| {
            text(&f["rel"]).split_once('.').is_some_and(|(base, ext)| {
                base == format && !ext.is_empty() && ext.bytes().all(|b| b.is_ascii_alphanumeric())
            })
        });
        if all.is_empty() {
            return json!(format!(
                "Card \"{id}\" lost its {format} file, so there is nothing to export."
            ));
        }
        let mut render = card["link"]["render"]
            .as_object()
            .cloned()
            .unwrap_or_default();
        render.remove("poster");
        if let Some(pic) = poster {
            render.insert("poster".into(), pic["rel"].clone());
            all.push(pic)
        }
        let mut out = json!({"files":all,"target":all[0]["rel"],"dir":false,"notes":[]});
        if !render.is_empty() {
            out["render"] = Value::Object(render)
        }
        if card["link"].is_null() {
            out["notes"] = json!([format!(
                "This {format} card's caption and theme live only in its generated page, which can't be exported. Pass caption or theme on card.linkTo to set them again."
            )])
        }
        return out;
    }
    let notes = if format == "app" {
        vec![
            "This app card's source wasn't kept: the export is its stored build, as a plain folder card.",
        ]
    } else {
        vec![]
    };
    json!({"files":all,"target":"","dir":true,"entry":content["entry"],"notes":notes})
}
pub(super) fn call(action: &str, p: Value) -> Result<Value, String> {
    Ok(match action {
        "watches" => watches(&p),
        "folder" => json!(safe(text(&p), "worker")),
        "exportName" => json!(safe(text(&p), "card")),
        "export" => plan(&p),
        "root" => root(&p),
        "place" => place(list(&p)),
        "isCard" => json!(card(
            &text(&p)
                .split(['/', '\\'])
                .filter(|s| !s.is_empty() && *s != ".")
                .collect::<Vec<_>>()
        )),
        "ignored" => json!(ignored(text(&p["name"]), p["app"] == true)),
        "signature" => {
            let mut parts = vec![];
            if p["dir"] == true {
                walk(Path::new(text(&p["path"])), &mut parts)
            } else {
                let mut files: Vec<_> = list(&p["files"]).iter().map(text).collect();
                files.sort();
                for file in files {
                    parts.push(format!("{file}:{}", signature(Path::new(file))))
                }
            }
            json!(parts.join("|"))
        }
        "settled" => {
            let paths = |key: &str| list(&p[key]).iter().map(text).collect::<HashSet<_>>();
            if p["dir"] == true || paths("known") == paths("read") {
                p["before"].clone()
            } else {
                json!("")
            }
        }
        _ => return Err(format!("Unknown Whiteboard file action {action}")),
    })
}

fn watches(p: &Value) -> Value {
    let mut want = serde_json::Map::new();
    let mut required = vec![];
    let mut add_parent = |path: &str| {
        let path = Path::new(path);
        if let (Some(parent), Some(base)) = (path.parent(), path.file_name()) {
            let parent = parent.to_string_lossy().into_owned();
            if !want.contains_key(&parent) {
                required.push(parent.clone());
                want.insert(
                    parent.clone(),
                    json!({"recursive":false,"filter":{"kind":"names","names":[]}}),
                );
            }
            if let Some(entries) = want
                .get_mut(&parent)
                .and_then(|v| v["filter"]["names"].as_array_mut())
            {
                entries.push(json!(base.to_string_lossy()))
            }
        }
    };
    let files = list(&p["files"]);
    if p["dir"] == true {
        let path = text(&p["path"]);
        add_parent(path);
        want.insert(
            path.into(),
            json!({"recursive":true,"filter":{"kind":"dir","app":p["app"]==true}}),
        );
    } else {
        for file in files {
            add_parent(text(file))
        }
    }
    for file in files.iter().take(32) {
        want.entry(text(file))
            .or_insert_with(|| json!({"recursive":false,"filter":{"kind":"all"}}));
    }
    json!({"required":required,"want":want})
}
