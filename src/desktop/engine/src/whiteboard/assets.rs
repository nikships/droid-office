//! Check card assets before the caller reads bytes. Return the file identity
//! with the canonical path so the caller can verify the open handle as well.
use super::*;

fn bytes(n: u64) -> String {
    for (unit, name) in [(1024 * 1024, "MB"), (1024, "KB")] {
        if n >= unit {
            return format!("{} {name}", (n as f64 * 10.0 / unit as f64).round() / 10.0);
        }
    }
    format!("{n} bytes")
}

fn check(p: &Value) -> Result<Value, String> {
    let file = path(p, "file")?;
    let limit = p["limit"].as_u64().ok_or("Missing asset limit")?;
    let real = file.canonicalize().map_err(|_| "not found")?;
    let meta = real.metadata().map_err(|_| "not found")?;
    if !meta.is_file() {
        return Err("not a file".into());
    }
    if let Some(root) = p["root"].as_str() {
        let base = Path::new(root).canonicalize().map_err(|_| "not found")?;
        if !real.starts_with(&base) {
            return Err("a link to a file outside the folder".into());
        }
    }
    if meta.len() > limit {
        return Err(format!(
            "{}, over the {} limit per {}",
            bytes(meta.len()),
            bytes(limit),
            text(p, "what")?
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(
            json!({"real":real,"size":meta.len(),"dev":meta.dev().to_string(),"ino":meta.ino().to_string()}),
        )
    }
    #[cfg(not(unix))]
    Ok(json!({"real":real,"size":meta.len()}))
}
fn package(root: &Path, limit: usize) -> io::Result<Vec<String>> {
    // Use an explicit stack so arbitrarily deep inputs cannot overflow the stack.
    let mut todo = vec![PathBuf::new()];
    let mut files = Vec::new();
    let base = root.canonicalize()?;
    while let Some(relative) = todo.pop() {
        let file = base.join(&relative);
        let kind = file.symlink_metadata()?.file_type();
        if kind.is_dir() {
            for name in names(&file)?.into_iter().rev() {
                if !name.starts_with('.') && name != "node_modules" {
                    todo.push(relative.join(name));
                }
            }
        } else if kind.is_file() || kind.is_symlink() {
            if kind.is_symlink() && file.is_dir() {
                continue;
            }
            files.push(
                relative
                    .to_string_lossy()
                    .replace(std::path::MAIN_SEPARATOR, "/"),
            );
            // Include the first overflow entry to name it in the load error.
            if files.len() > limit {
                break;
            }
        }
    }
    Ok(files)
}
pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    if action == "asset" {
        return Ok(check(p).unwrap_or_else(Value::String));
    }
    let files = package(
        path(p, "root")?,
        p["limit"].as_u64().ok_or("Missing file count")? as usize,
    )
    .map_err(err)?;
    Ok(json!(files))
}
