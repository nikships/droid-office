//! Managed skill synchronization. Preserve unmarked overrides and user edits
//! during retirement, and never traverse symlinks named in a manifest.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashSet};
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
const MANIFEST: &str = ".droid-office-managed.json";
const SKILL: &str = "SKILL.md";
const MARK: &str = "<!-- Managed by Droid Office (⚙️ Settings → Workers → Bundled skills). Edits here are overwritten on startup; turn Bundled skills off there to remove them, or keep your own copy in ~/.agents/skills/ to override. -->";
struct File {
    rel: String,
    content: Vec<u8>,
    executable: bool,
}
struct Skill {
    meta: Value,
    files: Vec<File>,
}
fn find(file: &Path) -> Option<PathBuf> {
    for dir in file.ancestors().skip(1).take(6) {
        if load(&dir.join("package.json"))["name"] == "droid-office" {
            let src = dir.join("skills");
            return src.is_dir().then_some(src);
        }
    }
    None
}
fn compat(dir: &Path) -> Vec<PathBuf> {
    if dir.ends_with(".factory/skills")
        && let Some(home) = dir.parent().and_then(Path::parent)
    {
        return vec![home.join(".agents/skills"), home.join(".agent/skills")];
    }
    vec![]
}
fn frontmatter(md: &str) -> Option<(Value, usize)> {
    static FRONT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?s)^---\r?\n(.*?)\r?\n---(?:\r?\n|$)").unwrap());
    let captures = FRONT.captures(md)?;
    let mut meta = json!({"userInvocable":true,"disableModelInvocation":false});
    for line in captures[1].lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let mut v = value.trim();
        if v.len() >= 2 && v.starts_with(['\'', '"']) && v.as_bytes().first() == v.as_bytes().last()
        {
            v = &v[1..v.len() - 1]
        }
        match key.trim().to_ascii_lowercase().as_str() {
            "name" => meta["name"] = json!(v),
            "description" => meta["description"] = json!(v),
            "user-invocable" => meta["userInvocable"] = json!(!v.eq_ignore_ascii_case("false")),
            "disable-model-invocation" => {
                meta["disableModelInvocation"] = json!(v.eq_ignore_ascii_case("true"))
            }
            _ => {}
        }
    }
    if text(&meta["name"]).is_empty() || text(&meta["description"]).is_empty() {
        return None;
    }
    Some((meta, captures[0].len()))
}
fn mark(md: &str) -> String {
    if md.contains(MARK) {
        return md.into();
    }
    if let Some((_, offset)) = frontmatter(md) {
        let (head, body) = md.split_at(offset);
        let rest = body
            .strip_prefix("\r\n")
            .or_else(|| body.strip_prefix('\n'))
            .unwrap_or(body);
        format!("{}\n{MARK}\n\n{rest}", head.trim_end_matches(['\r', '\n']))
    } else {
        format!("{MARK}\n\n{md}")
    }
}
fn entries(dir: &Path) -> io::Result<Vec<fs::DirEntry>> {
    let mut items = fs::read_dir(dir)?.collect::<Result<Vec<_>, _>>()?;
    items.sort_by_key(|e| e.file_name().to_ascii_lowercase());
    Ok(items)
}
fn collect(dir: &Path, prefix: &str, files: &mut Vec<File>) -> io::Result<()> {
    for entry in entries(dir)? {
        let name = entry.file_name().to_string_lossy().into_owned();
        if matches!(name.as_str(), MANIFEST | ".DS_Store") {
            continue;
        }
        let rel = format!("{prefix}{name}");
        let kind = entry.file_type()?;
        if kind.is_dir() {
            collect(&entry.path(), &format!("{rel}/"), files)?
        }
        if !kind.is_file() {
            continue;
        }
        let mut content = fs::read(entry.path())?;
        if rel == SKILL {
            content = mark(&String::from_utf8_lossy(&content)).into_bytes()
        }
        #[cfg(unix)]
        let executable = entry.metadata()?.permissions().mode() & 0o111 != 0;
        #[cfg(not(unix))]
        let executable = false;
        files.push(File {
            rel,
            content,
            executable,
        });
    }
    Ok(())
}
fn discover(options: &Value) -> io::Result<Vec<Skill>> {
    static NAME: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("^[A-Za-z0-9][A-Za-z0-9._-]*$").unwrap());
    let Some(src) = options["sourceDir"]
        .as_str()
        .map(Path::new)
        .filter(|d| d.exists())
    else {
        return Ok(vec![]);
    };
    let mut skills = vec![];
    let mut seen = HashSet::new();
    for entry in entries(src)? {
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let file = entry.path().join(SKILL);
        if !file.is_file() || file.is_symlink() {
            continue;
        }
        let Some((meta, _)) = frontmatter(&fs::read_to_string(file)?) else {
            continue;
        };
        let name = text(&meta["name"]);
        if !NAME.is_match(name) || !seen.insert(name.to_owned()) {
            continue;
        }
        let mut files = vec![];
        collect(&entry.path(), "", &mut files)?;
        skills.push(Skill { meta, files });
    }
    skills.sort_by_key(|s| text(&s.meta["name"]).to_ascii_lowercase());
    Ok(skills)
}

fn safe(dir: &Path, rel: &str) -> Option<PathBuf> {
    if dir.is_symlink() || rel.contains(['\0', '\\', ':']) {
        return None;
    }
    let mut path = dir.to_owned();
    for part in rel.split('/') {
        if matches!(part, "" | "." | "..") {
            return None;
        }
        path.push(part);
        if path.is_symlink() {
            return None;
        }
    }
    Some(path)
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn manifest(dir: &Path) -> Value {
    let Some(file) = safe(dir, MANIFEST) else {
        return Value::Null;
    };
    let mut m = load(&file);
    if m["version"] == 1 && m["files"].is_object() {
        m["files"].take()
    } else {
        Value::Null
    }
}
fn prune(dir: &Path, previous: &Value, keep: &Value) -> io::Result<()> {
    let Some(files) = previous.as_object() else {
        return Ok(());
    };
    for (rel, hash) in files {
        if rel == SKILL || keep.get(rel).is_some() {
            continue;
        }
        let Some(file) = safe(dir, rel).filter(|p| p.is_file()) else {
            continue;
        };
        if !hash.is_string() || digest(&fs::read(&file)?) != text(hash) {
            continue;
        }
        fs::remove_file(&file)?;
        for parent in file.ancestors().skip(1) {
            if parent == dir || fs::remove_dir(parent).is_err() {
                break;
            }
        }
    }
    Ok(())
}
fn marked(file: &Path, mark: &str) -> io::Result<bool> {
    match fs::read_to_string(file) {
        Ok(s) => Ok(s.contains(mark)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}
fn uninstall(dir: &Path) -> io::Result<()> {
    let Some(file) = safe(dir, SKILL) else {
        return Ok(());
    };
    if file.exists() && !marked(&file, MARK)? {
        return Ok(());
    }
    let previous = manifest(dir);
    if !file.exists() && previous.is_null() {
        return Ok(());
    }
    prune(dir, &previous, &Value::Null)?;
    if file.exists() {
        fs::remove_file(file)?
    }
    if !previous.is_null() {
        fs::remove_file(dir.join(MANIFEST))?
    }
    let _ = fs::remove_dir(dir);
    Ok(())
}
fn retire(dir: &Path, problems: &mut Vec<String>) -> Option<String> {
    uninstall(dir).err().map(|e| {
        let msg = format!("Couldn't remove bundled skill at {}: {e}", dir.display());
        problems.push(msg.clone());
        msg
    })
}
fn write(dir: &Path, rel: &str, bytes: &[u8], _executable: bool) -> io::Result<()> {
    let path = safe(dir, rel).ok_or_else(|| io::Error::other("unsafe skill path"))?;
    #[cfg(unix)]
    let mode = if _executable { 0o755 } else { 0o644 };
    #[cfg(unix)]
    let same_mode = path
        .metadata()
        .is_ok_and(|m| m.permissions().mode() & 0o777 == mode);
    #[cfg(not(unix))]
    let same_mode = true;
    if same_mode && fs::read(&path).is_ok_and(|old| old == bytes) {
        return Ok(());
    }
    let parent = path.parent().unwrap();
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(bytes)?;
    #[cfg(unix)]
    tmp.as_file()
        .set_permissions(fs::Permissions::from_mode(mode))?;
    tmp.persist(path)?;
    Ok(())
}
fn install(dir: &Path, skill: Skill, model: &Value) -> io::Result<()> {
    let previous = manifest(dir);
    let mut files = json!({});
    for mut file in skill.files {
        if skill.meta["name"] == "review-loop" && file.rel == "reviewer.json" && model.is_string() {
            file.content = format!("{}\n", json!({"model":model})).into_bytes();
        }
        write(dir, &file.rel, &file.content, file.executable)?;
        files[&file.rel] = json!(digest(&file.content));
    }
    prune(dir, &previous, &files)?;
    let mut body = serde_json::to_vec_pretty(&json!({"version":1,"files":files}))?;
    body.push(b'\n');
    write(dir, MANIFEST, &body, false)
}
fn sync(options: &Value, saved: &Value, dry: bool) -> Result<Value, String> {
    let mut problems = vec![];
    let mut results = vec![];
    let specs = discover(options).map_err(|e| e.to_string())?;
    let root = options["skillsDir"]
        .as_str()
        .filter(|s| !dry && !s.is_empty())
        .map(Path::new);
    let mut overrides = vec![];
    if let Some(root) = root {
        overrides = options["compatDirs"]
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(Value::as_str)
                    .map(PathBuf::from)
                    .collect()
            })
            .unwrap_or_else(|| compat(root));
        for retired in ["sol-loop", "modernize", "takeover"] {
            retire(&root.join(retired), &mut problems);
        }
    }
    for spec in specs {
        let name = spec.meta["name"].clone();
        let enabled = saved["on"] == true && !list(&saved["disabled"]).contains(&name);
        let mut entry = json!({"name":name,"description":spec.meta["description"],"userInvocable":spec.meta["userInvocable"],"enabled":enabled,"status":if enabled{"installed"}else{"disabled"}});
        if let Some(root) = root {
            let dir = root.join(text(&name));
            let skill = dir.join(SKILL);
            if let Some(other) = overrides
                .iter()
                .map(|d| d.join(text(&name)))
                .find(|d| d.join(SKILL).exists())
            {
                retire(&dir, &mut problems);
                entry["status"] = json!("overridden");
                entry["overriddenBy"] = json!(other);
            } else if dir.is_symlink()
                || skill.is_symlink()
                || (skill.exists() && !marked(&skill, MARK).unwrap_or(false))
            {
                if let Some(path) = safe(&dir, MANIFEST) {
                    let _ = fs::remove_file(path);
                }
                entry["status"] = json!("overridden");
                entry["overriddenBy"] = json!(dir);
            } else if !enabled {
                if let Some(error) = retire(&dir, &mut problems) {
                    entry["status"] = json!("error");
                    entry["error"] = json!(error);
                }
            } else if let Err(e) = install(&dir, spec, &saved["reviewModel"]) {
                let error = format!(
                    "Couldn't install bundled skill {} into {}: {e}",
                    text(&name),
                    dir.display()
                );
                entry["status"] = json!("error");
                entry["error"] = json!(error);
                problems.push(error);
            }
        }
        results.push(entry);
    }
    Ok(json!({"entries":results,"problems":problems}))
}
fn legacy(p: &Value) -> Value {
    let mut problems = vec![];
    if let Some(root) = p["skillsDir"].as_str().filter(|s| !s.is_empty()) {
        for (name, key) in [
            ("droid-office-subagents", "mark"),
            ("droid-office-whiteboard", "whiteboard"),
        ] {
            let dir = Path::new(root).join(name);
            let Some(file) = safe(&dir, SKILL) else {
                continue;
            };
            let Some(mark) = p[key].as_str().filter(|s| !s.is_empty()) else {
                continue;
            };
            let result = marked(&file, mark).and_then(|owned| {
                if owned {
                    fs::remove_file(&file)?;
                    let _ = fs::remove_dir(&dir);
                }
                Ok(())
            });
            if let Err(e) = result {
                problems.push(format!("Couldn't remove {}: {e}", file.display()))
            }
        }
    }
    json!(problems)
}
impl Setup {
    pub(super) fn restore_skills(&mut self) -> Result<(), String> {
        let raw = load(&self.data("bundled-skills.json"));
        let disabled = list(&raw["disabled"])
            .iter()
            .filter_map(Value::as_str)
            .filter_map(|s| match s {
                "sol-loop" => Some("review-loop"),
                "modernize" | "takeover" => None,
                _ if s.trim().is_empty() => None,
                _ => Some(s),
            })
            .collect::<BTreeSet<_>>();
        self.state = json!({"on":raw["on"].as_bool().unwrap_or(true),"disabled":disabled});
        if valid_model(&raw["reviewModel"]) {
            self.state["reviewModel"] = raw["reviewModel"].clone()
        }
        metadata(&mut self.state, &raw);
        self.state["skills"] = sync(&self.config, &self.state, true)?["entries"].take();
        Ok(())
    }
    pub(super) fn skills(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match action{
            "skills.find"=>Ok(json!(find(Path::new(text(&p))))),
            "skills.compat"=>Ok(json!(compat(Path::new(text(&p))))),
            "skills.mark"=>Ok(json!(MARK)),
            "skills.markdown"=>Ok(json!(mark(text(&p)))),
            "skills.parse"=>Ok(json!(frontmatter(text(&p)).map(|(mut meta,offset)|{
                meta["bodyOffset"]=json!(text(&p)[..offset].encode_utf16().count());meta
            }))),
            "skills.discover"=>Ok(Value::Array(discover(&p).map_err(|e|e.to_string())?.into_iter().map(|mut spec|{
                spec.meta["files"]=Value::Array(spec.files.into_iter().map(|f|json!({"relPath":f.rel,"content":STANDARD.encode(f.content),"executable":f.executable})).collect());spec.meta
            }).collect())),
            "skills.legacy"=>Ok(legacy(&p)),
            "skills.remove"=>Ok(json!(retire(Path::new(text(&p)),&mut vec![]))),
            "skills.apply"=>sync(&p,&p,false),
            "skills.state"=>Ok(self.state.clone()),
            "skills.on"=>Ok(self.state["on"].clone()),
            "skills.sync"|"skills.set" if self.config["mode"]=="skills"=>{
                if action=="skills.set"{
                    let raw=&p["raw"];
                    if let Some(model)=raw.get("reviewModel"){
                        if model.is_null(){remove(&mut self.state,"reviewModel")}
                        else if valid_model(model){self.state["reviewModel"]=model.clone()}
                        else{return Ok(json!({"problems":["Invalid review model ID."]}))}
                    }
                    if raw["on"].is_boolean(){self.state["on"]=raw["on"].clone()}
                    if let Some(disabled)=raw["disabled"].as_array(){
                        let known=list(&self.state["skills"]);
                        let names=disabled.iter().filter_map(Value::as_str).filter(|name|known.iter().any(|s|s["name"]==*name)).collect::<BTreeSet<_>>();
                        self.state["disabled"]=json!(names);
                    }
                    metadata(&mut self.state,&p);
                    let mut saved=self.state.clone();
                    remove(&mut saved,"skills");
                    let _=save(&self.data("bundled-skills.json"),&saved);
                }
                let mut result=sync(&self.config,&self.state,false)?;
                self.state["skills"]=result["entries"].take();
                Ok(json!({"problems":result["problems"],"changed":true}))
            }
            _=>Err("Unknown bundled skill action".into())
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retirement_preserves_edits_and_blocks_traversal() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("skill");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join(SKILL), MARK).unwrap();
        fs::write(dir.join("edited"), "user").unwrap();
        let outside = tmp.path().join("outside");
        fs::write(&outside, "user").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(tmp.path(), dir.join("link")).unwrap();
        fs::write(dir.join(MANIFEST),json!({"version":1,"files":{"edited":digest(b"old"),"../outside":digest(b"user"),"link/outside":digest(b"user")}}).to_string()).unwrap();
        uninstall(&dir).unwrap();
        assert!(outside.exists() && dir.join("edited").exists() && !dir.join(SKILL).exists());
    }
}
