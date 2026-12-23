//! Read configuration from the exact commit a worker will receive, or
//! inspect a real checkout. Only small regular files are accepted.
use super::*;
use sha2::{Digest, Sha256};
use std::io::{ErrorKind, Read, Write};

const LIMIT: usize = 64 * 1024;
const OVERRIDE: &str = "worktree-setup.json";
const FILE: &str = ".droid-office.json";
const INCLUDE: &str = ".worktreeinclude";
const CONFIG_ERROR: &str = "Could not read the worktree configuration. Check that .droid-office.json and .worktreeinclude are regular text files up to 64 KB.";

fn read(file: &Path) -> Res<Option<String>> {
    let st = match file.symlink_metadata() {
        Ok(meta) => meta,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(err(e)),
    };
    if !st.is_file() || st.len() > LIMIT as u64 {
        return Err(CONFIG_ERROR.into());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut content = String::new();
    options
        .open(file)
        .map_err(err)?
        .take((LIMIT + 1) as u64)
        .read_to_string(&mut content)
        .map_err(err)?;
    if content.len() > LIMIT {
        return Err(CONFIG_ERROR.into());
    }
    Ok(Some(content))
}
fn save(file: &Path, bytes: &[u8]) -> Res<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(file.parent().ok_or("Missing setup directory")?)
        .map_err(err)?;
    tmp.write_all(bytes).map_err(err)?;
    tmp.persist(file).map_err(|e| err(e.error))?;
    Ok(())
}
fn key(data: &V) -> String {
    format!("{:x}", Sha256::digest(data.to_string().as_bytes()))[..20].into()
}
fn plan_key(p: &V) -> String {
    key(&json!([p["setup"], p["copy"]]))
}

fn state(p: &V) -> V {
    let inputs = &p["inputs"];
    let saved = &p["saved"];
    let automatic = saved["automatic"] == true;
    let configured = !inputs["repo"]["setup"].is_null() || !inputs["repo"]["copy"].is_null();
    let error = p["overrideError"].as_str().or_else(|| {
        if saved.is_null() || automatic {
            inputs["error"].as_str()
        } else {
            None
        }
    });
    let fallback = &p["fallback"];
    let matches = !configured
        && error.is_none()
        && inputs["repo"]["error"].is_null()
        && saved["setup"]
            == inputs["suggestion"]["setup"]
                .as_str()
                .unwrap_or(text(fallback, "setup"))
        && saved["copy"] == fallback["copy"];
    let chosen = !saved.is_null() && (!automatic || matches);
    let mut out = json!({"chosen":chosen,"revision":key(&json!([p["floor"],p["branch"],inputs,saved,error]))});
    if let Some(why) = error {
        out["error"] = json!(why)
    }
    if p["git"] == true {
        if error.is_some() || (!chosen && !inputs["repo"]["error"].is_null()) {
            out["warning"] = json!("invalid")
        } else if !configured && !chosen {
            out["warning"] = json!("missing")
        }
    }
    out
}

impl Checkout {
    pub(super) fn setup(&self, action: &str, p: &V) -> Res<V> {
        let dir = Path::new(text(p, "dir"));
        let override_file = dir.join(OVERRIDE);
        match action {
            "readOverride" => Ok(json!(read(&override_file)?)),
            "writeOverride" => {
                if p["value"].is_null() {
                    if let Err(e) = fs::remove_file(override_file)
                        && e.kind() != ErrorKind::NotFound
                    {
                        return Err(err(e));
                    }
                } else {
                    let bytes =
                        serde_json::to_vec_pretty(&p["value"]).map_err(|e| e.to_string())?;
                    if bytes.len() > LIMIT {
                        return Err(
                            "This setup is too large. Use a script for long commands.".into()
                        );
                    }
                    save(&override_file, &bytes)?;
                }
                Ok(V::Null)
            }
            "setupInputs" => self.inputs(dir, p),
            "projects" => self.projects(dir, p),
            "setupState" => Ok(state(p)),
            "planKey" => Ok(json!(plan_key(p))),
            "setupStep" => self.step(p),
            "writePlan" => {
                let id = text(p, "workerId");
                if !single(id) {
                    return Err("Invalid setup plan id".into());
                }
                let folder = dir.join("setup");
                if folder.is_symlink() {
                    return Err("Invalid setup directory".into());
                }
                let mut builder = fs::DirBuilder::new();
                #[cfg(unix)]
                {
                    use std::os::unix::fs::DirBuilderExt;
                    builder.mode(0o700);
                }
                builder.recursive(true).create(&folder).map_err(err)?;
                let file = folder.join(format!("{id}.json"));
                let mut body = json!({"steps":p["steps"]});
                if let Some([step]) = p["steps"].as_array().map(Vec::as_slice) {
                    body["key"] = json!(plan_key(step))
                }
                save(&file, body.to_string().as_bytes())?;
                Ok(json!(file))
            }
            _ => Err(format!("unknown checkout action: {action}")),
        }
    }
    fn inputs(&self, dir: &Path, p: &V) -> Res<V> {
        let mut names = strings(&p["files"]);
        names.extend([FILE, INCLUDE, "pom.xml", "mvnw"]);
        if names.iter().any(|name| !single(name)) {
            return Err("Invalid project file".into());
        }
        let mut files = vec![];
        let mut out = json!({});
        if let Some(base) = p["base"].as_str() {
            if !valid(base) {
                return Err("invalid commit".into());
            }
            let mut args = vec!["ls-tree", "-z", base, "--"];
            args.extend(names);
            let bytes = self.raw(dir, &args, 5, 16 * MIB)?;
            for record in String::from_utf8_lossy(&bytes).split('\0') {
                let Some((mode, name)) = record.split_once('\t') else {
                    continue;
                };
                if mode.starts_with("100") {
                    files.push(name.to_owned())
                }
                if matches!(name, FILE | INCLUDE) {
                    let data = self.raw(
                        dir,
                        &["cat-file", "blob", &format!("{base}:{name}")],
                        5,
                        LIMIT,
                    );
                    if mode.starts_with("100")
                        && let Ok(data) = data
                        && let Ok(s) = String::from_utf8(data)
                    {
                        out[name] = json!(s)
                    } else {
                        out["error"] = json!(CONFIG_ERROR)
                    }
                }
            }
        } else {
            for name in names {
                let file = dir.join(name);
                if file.symlink_metadata().is_ok_and(|s| s.is_file()) {
                    files.push(name.to_owned())
                }
                if matches!(name, FILE | INCLUDE) {
                    match read(&file) {
                        Ok(Some(s)) => out[name] = json!(s),
                        Err(_) => out["error"] = json!(CONFIG_ERROR),
                        _ => {}
                    }
                }
            }
        }
        out["files"] = json!(files);
        Ok(out)
    }
    fn projects(&self, dir: &Path, p: &V) -> Res<V> {
        let base = text(p, "base");
        if !valid(base) {
            return Err("invalid commit".into());
        }
        let empty = self.raw(dir, &["hash-object", "-t", "tree", "--stdin"], 5, 1024)?;
        let empty = String::from_utf8_lossy(&empty);
        let mut args = vec![
            "diff-tree",
            "--no-renames",
            "--raw",
            "-r",
            "-z",
            empty.trim(),
            base,
            "--",
        ];
        let globs = strings(&p["files"])
            .iter()
            .map(|s| format!(":(glob)**/{s}"))
            .collect::<Vec<_>>();
        args.extend(globs.iter().map(String::as_str));
        let bytes = self.raw(dir, &args, 5, 16 * MIB)?;
        let names = String::from_utf8_lossy(&bytes);
        let mut entries = names.split('\0');
        let mut files = Vec::new();
        while let (Some(mode), Some(name)) = (entries.next(), entries.next()) {
            if mode.starts_with(":000000 100") {
                files.push(name)
            }
        }
        Ok(json!(files))
    }
    fn copies(&self, root: &Path, patterns: &V) -> Res<bool> {
        let flags = strings(patterns)
            .iter()
            .map(|p| format!("--exclude={p}"))
            .collect::<Vec<_>>();
        if flags.is_empty() {
            return Ok(false);
        }
        let mut args = vec!["ls-files", "-z", "--others", "--ignored"];
        args.extend(flags.iter().map(String::as_str));
        args.extend(["--", ".", ":(exclude).droid-office"]);
        let bytes = self.raw(root, &args, 5, 64 * MIB)?;
        Ok(String::from_utf8_lossy(&bytes).split('\0').any(|s| {
            !s.is_empty()
                && !s.ends_with('/')
                && !s.split('/').any(|n| matches!(n, ".git" | ".droid-office"))
        }))
    }
    fn step(&self, p: &V) -> Res<V> {
        let s = &p["state"];
        let r = &s["resolved"];
        let mut problem = s["error"].as_str().or_else(|| {
            if s["override"].is_null() {
                s["repo"]["error"].as_str()
            } else {
                None
            }
        });
        let setup = text(r, "setup");
        if setup.is_empty() && problem.is_none() {
            match self.copies(Path::new(text(p, "root")), &r["copy"]) {
                Ok(false) => return Ok(V::Null),
                Err(_) => problem = Some("Could not list the files to copy from the checkout."),
                _ => {}
            }
        }
        let mut out = json!({"root":p["root"],"dir":p["dir"],"copy":r["copy"]});
        if !text(p, "label").is_empty() {
            out["label"] = p["label"].clone()
        }
        if let Some(why) = problem {
            out["problem"] = json!(why)
        }
        if !setup.is_empty() {
            out["setup"] = json!(setup);
            out["from"] = match text(r, "setupFrom") {
                "office" => json!("set for this floor in Settings"),
                "repo" => json!(format!("from {FILE}")),
                "detected" => json!(format!(
                    "from {}",
                    strings(&r["detectedFrom"]).join(" and ")
                )),
                _ => V::Null,
            }
        }
        Ok(out)
    }
}
