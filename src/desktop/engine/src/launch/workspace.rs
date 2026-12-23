use super::*;
use crate::checkout::Checkout;
use std::path::Component;

fn basename(file: &str) -> &str {
    Path::new(file)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
}
fn names(dirs: impl Iterator<Item = impl AsRef<str>>) -> Vec<String> {
    let mut used = HashSet::new();
    dirs.map(|dir| {
        let mut base = String::new();
        let mut bad = false;
        for c in basename(dir.as_ref()).chars() {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') {
                base.push(c);
                bad = false
            } else if !bad {
                base.push('-');
                bad = true
            }
        }
        let mut base = base.trim_start_matches(['.', '-']).to_owned();
        if base.is_empty() {
            base = "project".into()
        }
        if base.eq_ignore_ascii_case("AGENTS.md") {
            base += "-repo"
        }
        let mut name = base.clone();
        for n in 2.. {
            if used.insert(name.to_ascii_lowercase()) {
                break;
            }
            name = format!("{base}-{n}")
        }
        name
    })
    .collect()
}
fn clear(dir: &Path) {
    if dir.is_symlink() || dir.join(".git").exists() {
        return;
    }
    let office = dir.join(".droid-office");
    if !office.is_symlink() {
        let cards = office.join("cards");
        if !cards.is_symlink() {
            let _ = fs::remove_dir_all(cards);
        }
        let _ = fs::remove_dir(office);
    }
    let _ = fs::remove_file(dir.join("AGENTS.md"));
    // Only empty workspace directories are disposable. User files survive.
    let _ = fs::remove_dir(dir);
}
fn home(root: &Path, primary: &V) -> Res<PathBuf> {
    let rel = Path::new(field(primary, "path"));
    if !rel.starts_with(".droid-office/worktrees")
        || rel.components().count() != 4
        || rel.components().any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("Invalid workspace path".into());
    }
    let mut dir = root.to_owned();
    for part in rel.components().take(3) {
        dir.push(part);
        if dir.is_symlink() {
            return Err("Refusing redirected workspace".into());
        }
    }
    Ok(dir)
}
fn brief(p: &V) -> V {
    let primary = &p["primary"];
    let home = p["home"]
        .as_str()
        .unwrap_or_else(|| basename(field(p, "dir")));
    let line = |folder: &str, repo: &str, wt: &V| {
        let from = wt["from"]
            .as_str()
            .map(|branch| format!(", cut from {branch}"))
            .unwrap_or_default();
        format!("- `{folder}/`: {repo}{from}")
    };
    let mut lines =
        vec![line(basename(field(primary, "path")), home, primary) + " (this floor's project)"];
    for r in rows(&p["others"]) {
        lines.push(line(field(r, "name"), field(r, "project"), r))
    }
    json!({"branch":primary["branch"],"home":home,"repos":lines.join("\n")})
}
fn write_brief(p: &V) -> Res<V> {
    let dir = home(Path::new(field(p, "dir")), &p["primary"])?;
    let mut file = fs::File::create_new(dir.join("AGENTS.md")).map_err(err)?;
    writeln!(file, "{}", field(p, "brief").trim()).map_err(err)?;
    Ok(V::Null)
}
fn tree(dir: &str) -> Res<Checkout> {
    Checkout::new(json!({"dir":dir}))
}
fn rollback(root: &Path, made: &mut Vec<(Checkout, V)>) -> Vec<String> {
    let mut errors = vec![];
    while let Some((mut checkout, mut wt)) = made.pop() {
        wt["path"] = json!(root.join(field(&wt, "path")));
        let result = checkout.call(
            "removeClean",
            json!({"wt":wt,"keepBranch":false,"home":root,"ownership":wt["ownership"]}),
        );
        match result {
            Err(e) => errors.push(e),
            Ok(v) if v["error"].is_string() => errors.push(field(&v, "error").to_owned()),
            _ => {}
        }
    }
    errors
}
fn create(p: &V) -> Res<V> {
    let dir = field(p, "dir");
    let root = Path::new(dir);
    let repos = rows(&p["repos"]);
    let mut seen = HashMap::new();
    let mut sources = vec![];
    let dirs = std::iter::once(dir).chain(repos.iter().map(|r| field(r, "dir")));
    let folders = names(dirs.clone());
    for (i, d) in dirs.enumerate() {
        let mut checkout = tree(d)?;
        let common = checkout.call("commonDir", V::Null)?;
        let label = if i == 0 {
            "this floor's project"
        } else {
            field(&repos[i - 1], "name")
        };
        if common.is_null() {
            return Err(if i == 0 {
                "This floor's project isn't a git checkout".into()
            } else {
                format!("{label} isn't a git checkout")
            });
        }
        if let Some(other) = seen.insert(s(&common).to_owned(), label) {
            return Err(format!("{label} is the same repository as {other}"));
        }
        sources.push(checkout)
    }
    let mut made = vec![];
    let mut others = vec![];
    let mut notes = vec![];
    let mut primary = V::Null;
    for (i, mut checkout) in sources.into_iter().enumerate() {
        let start = if i > 0 && p["start"].is_object() {
            json!("checkout")
        } else {
            p["start"].clone()
        };
        let folder = &folders[i];
        let mut wt = checkout.call(
            "create",
            json!({"slug":p["slug"],"root":dir,"sub":folder,"start":start}),
        )?;
        if let Some(error) = wt.as_str() {
            let mut reason = if i == 0 {
                error.to_owned()
            } else {
                format!("{}: {error}", field(&repos[i - 1], "name"))
            };
            let errors = rollback(root, &mut made);
            if !errors.is_empty() {
                reason += &format!("; incomplete workspace cleanup: {}", errors.join("; "))
            }
            if let Ok(dir) = home(root, &primary) {
                let _ = fs::remove_dir(dir);
            }
            return Err(reason);
        }
        made.push((checkout, wt.clone()));
        if let Some(note) = wt["note"].as_str() {
            notes.push(format!("{folder} {note}"))
        }
        if let Some(obj) = wt.as_object_mut() {
            obj.remove("note");
            obj.remove("ownership");
        }
        if i == 0 {
            primary = wt
        } else {
            let source = &repos[i - 1];
            wt["name"] = json!(folder);
            for key in ["floor", "repo", "dir"] {
                if !source[key].is_null() {
                    wt[key] = source[key].clone()
                }
            }
            others.push(wt);
        }
    }
    Ok(json!({"worktree":primary,"repos":others,"notes":notes}))
}
fn plans(p: &V) -> Res<V> {
    if !Path::new(field(p, "script")).is_file() {
        return Err("The setup script is unavailable. Restart the office to recreate it.".into());
    }
    let dir = Path::new(field(p, "dir"));
    let source = &p["source"];
    let wt = &p["wt"];
    let repos = rows(&p["others"]);
    let mut first = json!({"root":source["worktree"]["path"].as_str().map(|f|dir.join(f)).unwrap_or_else(||dir.into()),"dir":dir.join(field(wt,"path")),"dataDir":p["dataDir"]});
    if !repos.is_empty() {
        first["label"] = json!(basename(field(wt, "path")))
    }
    let mut out = vec![first];
    for (i, r) in repos.iter().enumerate() {
        let root = source["repos"][i]["path"]
            .as_str()
            .map(|f| dir.join(f))
            .unwrap_or_else(|| field(r, "dir").into());
        out.push(json!({"root":root,"dir":dir.join(field(r,"path")),"dataDir":Path::new(field(r,"dir")).join(".droid-office"),"label":r["name"]}))
    }
    Ok(V::Array(out))
}
fn inspect(repos: &V) -> V {
    let repos = rows(repos);
    let sum = |key: &str| {
        repos
            .iter()
            .filter_map(|r| r["state"][key].as_u64())
            .sum::<u64>()
    };
    let errors = repos
        .iter()
        .filter_map(|r| {
            r["state"]["error"]
                .as_str()
                .map(|e| format!("{}: {e}", field(r, "name")))
        })
        .collect::<Vec<_>>();
    let mut state = json!({"repos":repos,"exists":repos.iter().all(|r|r["state"]["exists"]==true),"dirty":sum("dirty"),"ahead":sum("ahead"),"unpushed":sum("unpushed")});
    if !errors.is_empty() {
        state["error"] = json!(errors.join("; "))
    }
    state
}
fn note(p: &V) -> String {
    let sent = rows(&p["sent"]);
    let name = field(p, "name");
    let b = field(p, "branch");
    let place = field(p, "where");
    if sent
        .iter()
        .all(|t| t["note"] == format!("worktree and branch {b}"))
    {
        return format!("Deleted {name}'s worktrees and branch {b} in {place}");
    }
    if sent
        .iter()
        .all(|t| t["note"] == format!("worktree and kept branch {b}"))
    {
        return format!("Deleted {name}'s worktrees in {place} and kept branch {b}");
    }
    let details = sent
        .iter()
        .map(|t| format!("{} {}", field(t, "name"), field(t, "note")))
        .collect::<Vec<_>>();
    format!(
        "Deleted {name}'s worktrees in {place}: {}",
        details.join("; ")
    )
}
fn clear_repos(p: &V) -> Res<V> {
    let name = field(p, "name");
    let branch = field(&p["primary"], "branch");
    let trees = rows(&p["trees"]);
    let place = trees
        .iter()
        .map(|t| field(t, "name"))
        .collect::<Vec<_>>()
        .join(", ");
    let keep = format!("Kept {name}'s worktrees and branch {branch} in {place}");
    if p["cleanup"] == "keep" {
        return Ok(json!({"note":keep}));
    }
    let mut held = vec![];
    if p["cleanup"].is_null() {
        for t in trees {
            let mut c = tree(field(t, "dir"))?;
            let state = c.call("inspect", json!({"wt":t["ref"],"landed":t["landed"]}))?;
            let work = c.call("describe", state)?;
            if !s(&work).is_empty() {
                held.push(format!("{} has {}", field(t, "name"), s(&work)))
            }
        }
    }
    if !held.is_empty() {
        return Ok(json!({"note":format!("{keep} — {}",held.join("; "))}));
    }
    let home = home(Path::new(field(p, "dir")), &p["primary"])?;
    let mut errors = vec![];
    let mut sent = vec![];
    for t in trees {
        let mut c = tree(field(t, "dir"))?;
        let mut result = c.call(
            "sendHome",
            json!({"wt":t["ref"],"cleanup":p["cleanup"].as_str().unwrap_or("all")}),
        )?;
        if let Some(e) = result["error"].as_str() {
            errors.push(format!("{}: {e}", field(t, "name")))
        }
        result["name"] = t["name"].clone();
        sent.push(result)
    }
    if !errors.is_empty() {
        return Ok(
            json!({"error":format!("Couldn't delete all of {name}'s worktrees: {}",errors.join("; "))}),
        );
    }
    clear(&home);
    Ok(json!({"note":note(&json!({"sent":sent,"name":name,"branch":branch,"where":place}))}))
}
pub(super) fn call(op: &str, p: &V) -> Res<V> {
    Ok(match op {
        "names" => json!(names(values(p))),
        "create" => create(p).unwrap_or_else(V::String),
        "failed" => {
            let root = Path::new(field(p, "dir"));
            let mut made = vec![(tree(field(p, "dir"))?, p["worktree"].clone())];
            for r in rows(&p["repos"]) {
                made.push((tree(field(r, "dir"))?, r.clone()))
            }
            let errors = rollback(root, &mut made);
            if let Ok(dir) = home(root, &p["worktree"]) {
                let _ = fs::remove_dir(dir);
            }
            json!(errors.join("; "))
        }
        "brief" => brief(p),
        "write" => write_brief(p)?,
        "plan" => plans(p)?,
        "note" => json!(note(p)),
        "inspect" => inspect(p),
        "clearRepos" => clear_repos(p).unwrap_or_else(|e| json!({"error":e})),
        "clear" => {
            clear(Path::new(s(p)));
            V::Null
        }
        "lost" => {
            let dir = Path::new(field(p, "dir"));
            let exists = |r: &V| dir.join(field(r, "path")).exists();
            if p["wt"].is_null() || (exists(&p["wt"]) && rows(&p["repos"]).iter().all(exists)) {
                V::Null
            } else if p["lost"].is_object() && p["recheck"] != true {
                p["lost"]["branch"].clone()
            } else {
                tree(field(p, "dir"))?.call("branchState", p["wt"].clone())?
            }
        }
        _ => return Err("Unknown workspace operation".into()),
    })
}
