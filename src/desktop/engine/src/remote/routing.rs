use super::*;
use std::path::{Component, PathBuf};

fn normalized(path: &str) -> PathBuf {
    let mut out = PathBuf::new();
    for part in Path::new(path).components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            _ => out.push(part),
        }
    }
    out
}
fn floor<'a>(floors: &[&'a V], reference: &str) -> Res<&'a V> {
    let want = reference.trim();
    if let Some(f) = floors.iter().find(|f| f["id"] == want) {
        return Ok(f);
    }
    if Path::new(want).is_absolute()
        && let Some(f) = floors
            .iter()
            .find(|f| normalized(field(f, "dir")) == normalized(want))
    {
        return Ok(f);
    }
    let names = floors
        .iter()
        .filter(|f| field(f, "name").to_lowercase() == want.to_lowercase())
        .collect::<Vec<_>>();
    match names.as_slice() {
        [only] => Ok(only),
        [] => {
            let list = floors
                .iter()
                .map(|f| format!("{} ({})", field(f, "name"), field(f, "id")))
                .collect::<Vec<_>>()
                .join(", ");
            Err(format!(
                "No open floor {want}. office_floors lists them: {}.",
                if list.is_empty() { "none open" } else { &list }
            ))
        }
        _ => Err(format!(
            "Several open floors are called {want}. Use the floor id: {}.",
            names
                .iter()
                .map(|f| field(f, "id"))
                .collect::<Vec<_>>()
                .join(", ")
        )),
    }
}
fn error(status: u16, message: &str) -> V {
    json!({"reply":{"status":status,"body":{"error":message}}})
}
fn matches(w: &V, wanted: &str) -> bool {
    let name = field(w, "name");
    field(w, "id").to_lowercase() == wanted
        || name.to_lowercase() == wanted
        || name.trim_end_matches(" 🐚").to_lowercase() == wanted
}
fn task(f: &V, args: V) -> V {
    json!({"floor":f["id"],"args":args})
}
fn step(f: &V, args: &V, worker: Option<&str>) -> V {
    let mut params = args.clone();
    if let Some(worker) = worker {
        params["worker"] = json!(worker)
    }
    if let Some(map) = args["since"].as_object() {
        if let Some(v) = map.get(field(f, "id")) {
            params["since"] = v.clone()
        } else if let Some(obj) = params.as_object_mut() {
            obj.remove("since");
        }
    }
    task(f, params)
}
const AMBIGUOUS: &str = "That name occurs on several floors; use the worker id or specify floor";
const MISSING: &str = "No such subagent in your teams";
const CHOOSE: &str = "Choose exactly one of worker, workers, or all: true.";
fn route(p: &V) -> V {
    let args = &p["args"];
    let action = field(args, "action");
    if action == "send" && field(args, "text").trim().is_empty() {
        return error(400, "Provide text for team_message.");
    }
    let mut floors = rows(&p["floors"]).iter().collect::<Vec<_>>();
    let named = match args["floor"]
        .as_str()
        .map(|r| floor(&floors, r))
        .transpose()
    {
        Ok(v) => v,
        Err(e) => return error(404, &e),
    };
    if action == "hire" {
        let repo = match args["repo"].as_str().map(|r| floor(&floors, r)).transpose() {
            Ok(v) => v,
            Err(e) => return error(404, &e),
        };
        if let (Some(a), Some(b)) = (named, repo)
            && a["id"] != b["id"]
        {
            return error(
                400,
                &format!(
                    "floor and task.repo name different floors ({} and {}). Name one floor.",
                    field(a, "name"),
                    field(b, "name")
                ),
            );
        }
        let Some(target) = repo.or(named) else {
            return error(
                400,
                "Name the floor to hire on: floor or task.repo takes an open floor’s id, name or path (office_floors lists them).",
            );
        };
        let mut input = args.clone();
        if repo.is_some() {
            input["repo"] = target["dir"].clone()
        }
        return json!({"mode":"single","calls":[task(target,input)]});
    }
    if let Some(f) = named {
        floors = vec![f]
    }
    if floors.is_empty() {
        return error(404, "No floor is open.");
    }
    let watch = action == "watch";
    let enable = args["watch"] != false;
    let all = args["all"] == true;
    let ids = floors.iter().map(|f| &f["id"]).collect::<Vec<_>>();
    if watch && all {
        if args.get("worker").is_some() || args.get("workers").is_some() {
            return error(400, CHOOSE);
        }
        return json!({"mode":"watchAll","watch":enable,"parallel":true,"calls":floors.iter().map(|f|task(f,json!({"action":"watch","all":true,"watch":enable}))).collect::<Vec<_>>()});
    }
    let managed = |w: &V| w["lead"] == p["lead"] || w["watching"] == true;
    let find = |reference: &str| {
        let want = reference.trim().to_lowercase();
        floors
            .iter()
            .flat_map(|f| rows(&f["workers"]).iter().map(move |w| (*f, w)))
            .filter(|(_, w)| {
                matches(w, &want)
                    && if watch {
                        w["id"] != p["lead"] && w["remote"] != true
                    } else {
                        managed(w)
                    }
            })
            .collect::<Vec<_>>()
    };
    if watch || (action == "send" && (all || args["workers"].is_array())) {
        let refs = if all {
            floors
                .iter()
                .flat_map(|f| rows(&f["workers"]))
                .filter(|w| w["lead"] == p["lead"])
                .map(|w| field(w, "id"))
                .collect::<Vec<_>>()
        } else if args["workers"].is_array() {
            strings(&args["workers"]).collect()
        } else {
            args["worker"]
                .as_str()
                .filter(|s| !s.is_empty())
                .into_iter()
                .collect()
        };
        if watch
            && (refs.is_empty() || (args.get("worker").is_some() && args.get("workers").is_some()))
        {
            return error(400, CHOOSE);
        }
        if refs.is_empty() {
            return error(400, "No subagents selected for this broadcast.");
        }
        let mut calls = vec![];
        let mut seen = HashSet::new();
        for r in refs {
            let found = find(r);
            let [(f, w)] = found.as_slice() else {
                let reason = if !found.is_empty() {
                    AMBIGUOUS.into()
                } else if !watch {
                    MISSING.into()
                } else if let Some(f) = named {
                    format!("No worker called {r} on {}", field(f, "name"))
                } else {
                    format!("No worker called {r} in the building")
                };
                calls.push(json!({"failed":{"id":r,"error":reason}}));
                continue;
            };
            if !seen.insert(field(w, "id")) {
                continue;
            }
            let mut cmd = if watch {
                json!({"action":"watch","watch":enable})
            } else {
                select(args, &["action", "text", "images", "queue", "urgent"])
            };
            cmd["worker"] = w["id"].clone();
            calls.push(json!({"floor":f["id"],"name":w["name"],"args":cmd}));
        }
        return json!({"mode":if watch{"watch"}else{"send"},"calls":calls,"watch":enable,"floors":ids});
    }
    if let Some(r) = args["worker"].as_str().filter(|s| !s.is_empty()) {
        let found = find(r);
        if action == "diff" && found.is_empty() {
            let mut former = floors
                .iter()
                .flat_map(|f| rows(&f["former"]).iter().map(move |m| (*f, m)))
                .collect::<Vec<_>>();
            let exact =
                |(_, w): &(&V, &V)| field(w, "id").to_lowercase() == r.trim().to_lowercase();
            if former.iter().any(exact) {
                former.retain(exact)
            }
            if let [(f, m)] = former.as_slice() {
                let mut params = args.clone();
                params["worker"] = m["id"].clone();
                return json!({"mode":"single","calls":[task(f,params)]});
            }
            if former.len() > 1 {
                return error(
                    409,
                    &format!(
                        "{r} names more than one former subagent; use the worker id{}",
                        if floors.len() > 1 {
                            " or specify floor"
                        } else {
                            ""
                        }
                    ),
                );
            }
        }
        let [(f, w)] = found.as_slice() else {
            return if found.is_empty() {
                error(404, MISSING)
            } else {
                error(409, AMBIGUOUS)
            };
        };
        return json!({"mode":if action=="status"{"oneStatus"}else{"single"},"floors":ids,"calls":[step(f,args,w["id"].as_str())]});
    }
    if action != "status" {
        return error(400, "Name a subagent");
    }
    json!({"mode":"status","parallel":true,"calls":floors.iter().map(|f|step(f,args,None)).collect::<Vec<_>>()})
}

fn flattened(replies: &[V], key: &str) -> Vec<V> {
    let mut out = vec![];
    for r in replies {
        for entry in rows(&r["reply"]["body"][key]) {
            let mut entry = entry.clone();
            if entry.is_object() {
                entry["floor"] = r["floor"].clone();
                out.push(entry)
            }
        }
    }
    out
}
fn combine(p: &V) -> V {
    let mode = field(p, "mode");
    let replies = rows(&p["replies"]);
    let first = &p["replies"][0];
    let mut body = json!({});
    if matches!(mode, "single" | "oneStatus") {
        let mut reply = first["reply"].clone();
        if reply["status"].as_u64().unwrap_or(500) >= 400 {
            return reply;
        }
        if mode == "single" {
            if reply["body"].get("floor").is_none() {
                reply["body"]["floor"] = first["floor"].clone()
            }
            return reply;
        }
        body = reply["body"].take();
    }
    if matches!(mode, "status" | "oneStatus") {
        let mut latest = if p["latest"].is_object() {
            p["latest"].clone()
        } else {
            json!({})
        };
        for r in replies {
            latest[field(r, "floor")] = r["reply"]["body"]["latest"].clone()
        }
        body["latest"] = latest;
        for key in ["team", "events", "otherWorkers"] {
            let entries = flattened(replies, key);
            if !entries.is_empty() || key != "otherWorkers" {
                body[key] = V::Array(entries)
            }
        }
    } else if mode == "watchAll" {
        body = json!({"watch":p["watch"],"results":flattened(replies,"results"),"watching":flattened(replies,"watching")});
        if rows(&body["results"]).is_empty() {
            body["note"] = json!(if p["watch"] == true {
                "No independent workers on the selected floor(s) to watch."
            } else {
                "You were not watching any workers on the selected floor(s)."
            })
        }
    } else {
        let mut results = vec![];
        for r in replies {
            if let Some(failed) = r.get("failed") {
                results.push(failed.clone());
                continue;
            }
            let reply = &r["reply"];
            let mut entry = json!({"id":r["id"],"name":r["name"],"floor":r["floor"]});
            if mode == "send" {
                if let Some(obj) = reply["body"].as_object() {
                    for (k, v) in obj {
                        entry[k] = v.clone()
                    }
                }
            } else if reply["status"].as_u64().is_some_and(|s| s < 400)
                && reply["body"]["results"][0].is_object()
            {
                entry = reply["body"]["results"][0].clone();
                entry["floor"] = r["floor"].clone()
            } else {
                entry["error"] = json!(
                    reply["body"]["error"]
                        .as_str()
                        .unwrap_or("Could not update watch")
                )
            }
            results.push(entry)
        }
        if mode == "send" {
            return json!({"deliveries":results});
        }
        if results.iter().all(|r| r.get("error").is_some()) {
            let error = if results.len() == 1 {
                field(&results[0], "error").to_owned()
            } else {
                results
                    .iter()
                    .map(|r| {
                        format!(
                            "{}: {}",
                            r["name"].as_str().unwrap_or(field(r, "id")),
                            field(r, "error")
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            };
            return json!({"status":if results.len()==1&&error.starts_with("No worker called"){404}else{409},"body":{"error":error,"results":results}});
        }
        let mut watching = vec![];
        for f in rows(&p["rosters"]) {
            for m in rows(&f["members"]).iter().filter(|m| m["watched"] == true) {
                let mut member = m.clone();
                member["floor"] = f["floor"].clone();
                watching.push(member)
            }
        }
        body = json!({"results":results,"watch":p["watch"],"watching":watching})
    }
    json!({"status":200,"body":body})
}
pub(super) fn call(action: &str, p: &V) -> Res<V> {
    Ok(match action{
        "floor"=>{
            let floors=rows(&p["floors"]).iter().collect::<Vec<_>>();
            match floor(&floors,field(p,"ref")){Ok(f)=>json!({"id":f["id"]}),Err(e)=>json!({"error":e})}
        }
        "list"=>V::Array(rows(&p["floors"]).iter().map(|f|json!({"id":f["id"],"name":f["name"],"cwd":f["dir"],"unreadTeam":f["unreadTeam"],"subagents":rows(&f["leads"]).iter().filter(|v|**v==p["lead"]).count()})).collect()),
        "route"=>route(p),
        "combine"=>combine(p),
        _=>return Err("Unknown remote route".into())
    })
}
