use super::*;

fn parse(v: &str) -> Option<([u64; 3], usize)> {
    let m = pattern!(r"^v?([0-9]+)(?:\.([0-9]+|x|\*))?(?:\.([0-9]+|x|\*))?").captures(v.trim())?;
    let mut out = [0; 3];
    let mut fixed = 0;
    for (i, slot) in out.iter_mut().enumerate() {
        if let Some(part) = m.get(i + 1)
            && !matches!(part.as_str(), "x" | "*")
        {
            *slot = part.as_str().parse().ok()?;
            fixed += 1;
        }
    }
    Some((out, fixed))
}

fn accepts(version: [u64; 3], part: &str) -> bool {
    let op = [">=", "<=", ">", "<", "^", "~", "="]
        .into_iter()
        .find(|op| part.starts_with(op))
        .unwrap_or("");
    let Some((lo, fixed)) = parse(&part[op.len()..]) else {
        return false;
    };
    let at = match op {
        ">=" => return version >= lo,
        "<=" => return version <= lo,
        ">" => return version > lo,
        "<" => return version < lo,
        "^" => lo.iter().position(|&n| n != 0).unwrap_or(2).min(fixed - 1),
        "~" => usize::from(fixed >= 2),
        _ if fixed == 3 => return version == lo,
        _ => fixed - 1,
    };
    let mut hi = lo;
    hi[at] = hi[at].saturating_add(1);
    hi[at + 1..].fill(0);
    version >= lo && version < hi
}

fn clean(raw: &str, max: usize) -> String {
    let text = pattern!(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]")
        .replace_all(raw, "");
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let text = pattern!(r"[\x00-\x08\x0b-\x1f\x7f]").replace_all(&text, "");
    let text = pattern!(r"\n{3,}").replace_all(&text, "\n\n");
    let text = text.trim();
    let mut units = 0;
    let start = text
        .char_indices()
        .rev()
        .find(|(_, ch)| {
            units += ch.len_utf16();
            units > max
        })
        .map_or(0, |(i, c)| i + c.len_utf8());
    text[start..].into()
}
pub(super) fn call(action: &str, p: &Value) -> Result<Value, String> {
    if action == "errorLine" {
        let mut lines = text(p, "log")?.split('\n').map(str::trim);
        let first = lines
            .clone()
            .find(|line| pattern!(r"(?i)\berror\b|\bERR!|✘|failed").is_match(line))
            .or_else(|| lines.find(|line| !line.is_empty()))
            .unwrap_or_default();
        return Ok(json!(summary(first)));
    }
    if action == "vite" {
        let data = fs::read(path(p, "template")?.join("template-lock.json"))
            .ok()
            .and_then(|raw| serde_json::from_slice::<Value>(&raw).ok())
            .unwrap_or_default();
        return Ok(json!(
            data["packages"]["node_modules/vite"]["engines"]["node"].as_str()
        ));
    }
    if action == "cleanLog" {
        return Ok(json!(clean(
            text(p, "raw")?,
            p["max"].as_u64().unwrap_or(4096) as usize
        )));
    }
    let parsed = parse(text(p, "version")?);
    if action == "version" {
        return Ok(json!(parsed.is_some()));
    }
    let Some((v, 3)) = parsed else {
        return Ok(json!(false));
    };
    Ok(json!(text(p, "range")?.split("||").any(|set| {
        set.split_whitespace().all(|part| accepts(v, part))
    })))
}
fn summary(s: &str) -> String {
    let mut n = 0;
    s.chars()
        .take_while(|ch| {
            n += ch.len_utf16();
            n <= 300
        })
        .collect()
}

pub(super) fn probe(token: &process::Cancellation, p: &Value) -> Result<Value, String> {
    let range = text(p, "range")?;
    let node=p["node"].as_str().ok_or_else(||format!("App cards need Node.js {range} and npm, and the office can't find `node` on its PATH or the login shell's. Install Node.js (https://nodejs.org) and try again."))?;
    let npm=p["npm"].as_str().ok_or_else(||format!("App cards need npm, and the office can't find `npm` on its PATH or the login shell's (node is {node}). Install npm with Node.js (https://nodejs.org) and try again."))?;
    let capture = |cmd: &str, args: &[&str]| {
        let result = token.run(&json!({"cmd":cmd,"args":args,"env":p["env"],"timeoutMs":15000}));
        let output = result["error"]
            .as_str()
            .or_else(|| result["output"].as_str())
            .unwrap_or_default()
            .trim();
        let reason = if output.is_empty() {
            format!("exit {}", result["code"])
        } else {
            summary(output)
        };
        (
            result["code"] == 0 && result["timedOut"] == false,
            output.to_owned(),
            reason,
        )
    };
    let (ok, v, reason) = capture(node, &["-v"]);
    let version = v.strip_prefix('v').unwrap_or(&v);
    if !ok || parse(version).is_none() {
        return Err(format!("{node} -v failed: {reason}"));
    }
    if call("range", &json!({"range":range,"version":version}))? != true {
        return Err(format!(
            "App cards build with Vite, which needs Node.js {range}; {node} is v{version}. Install a newer Node.js and try again."
        ));
    }
    let (ok, v, reason) = capture(npm, &["version", "--json"]);
    let parsed = serde_json::from_str::<Value>(&v).unwrap_or_default();
    let npm_node = parsed["node"]
        .as_str()
        .filter(|_| ok)
        .ok_or_else(|| format!("`{npm} version --json` failed: {reason}"))?;
    if npm_node != version {
        return Err(format!(
            "{npm} runs on Node.js v{npm_node}, not the v{version} at {node}. Put one Node.js install first on your PATH and try again."
        ));
    }
    Ok(json!({"code":0,"output":version}))
}
