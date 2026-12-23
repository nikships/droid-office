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
