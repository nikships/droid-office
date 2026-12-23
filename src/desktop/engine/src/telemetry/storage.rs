//! Private append-only JSONL. A restart always begins a fresh segment, so
//! even a torn final line from the previous process cannot consume a new row.
use super::*;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};

const DAY: i64 = 86400000;

#[derive(Clone)]
struct Segment {
    path: PathBuf,
    start: i64,
    bytes: u64,
}
pub(super) fn directory(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)?;
    if !path.symlink_metadata()?.is_dir() {
        return Err(io::ErrorKind::NotADirectory.into());
    }
    Ok(())
}
fn segments(dir: &Path) -> io::Result<VecDeque<Segment>> {
    let files = match fs::read_dir(dir) {
        Ok(files) => files,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(VecDeque::new()),
        Err(e) => return Err(e),
    };
    if !dir.symlink_metadata()?.is_dir() {
        return Err(io::ErrorKind::NotADirectory.into());
    }
    let mut result = VecDeque::new();
    for entry in files {
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let Some((time, part)) = name.strip_suffix(".jsonl").and_then(|s| s.split_once('-')) else {
            continue;
        };
        if time.len() != 13
            || !time.bytes().all(|b| b.is_ascii_digit())
            || part.is_empty()
            || !part
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            continue;
        }
        match entry.metadata() {
            Ok(m) if m.is_file() => result.push_back(Segment {
                path: entry.path(),
                start: time.parse().unwrap(),
                bytes: m.len(),
            }),
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
    }
    result.make_contiguous().sort_by(|a, b| a.path.cmp(&b.path));
    Ok(result)
}
fn totals(files: &VecDeque<Segment>) -> Value {
    let mut out = json!({"bytes":files.iter().map(|s|s.bytes).sum::<u64>()});
    if let Some(s) = files.iter().find(|s| s.bytes > 0) {
        out["oldest"] = json!(iso(s.start));
    }
    out
}
pub(super) fn status(dir: &Path, p: &Value) -> Value {
    let locked = p["override"].as_bool();
    let on = locked.unwrap_or_else(|| {
        fs::read(dir.join("telemetry.json"))
            .ok()
            .and_then(|data| serde_json::from_slice::<Value>(&data).ok())
            .is_some_and(|v| v["on"] == true)
    });
    let path = dir.join("telemetry");
    let mut state = match segments(&path) {
        Ok(files) => {
            let mut v = totals(&files);
            v["on"] = json!(on);
            v
        }
        Err(e) => json!({"on":false,"bytes":0,"error":message(e)}),
    };
    state["path"] = json!(path);
    state["locked"] = json!(locked.is_some());
    state
}
pub(super) fn set(dir: &Path, p: &Value) -> io::Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut tmp, &json!({"on":p["on"],"by":p["by"],"at":now()}))?;
    tmp.persist(dir.join("telemetry.json"))?;
    Ok(())
}
fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}
pub(super) fn clear(dir: &Path) -> io::Result<()> {
    for file in segments(dir)? {
        remove(&file.path)?;
    }
    Ok(())
}
fn failure(event: &Value) -> bool {
    let kind = text(event, "type");
    let d = &event["d"];
    if kind.ends_with(".error")
        || !matches!(&d["error"], Value::Null | Value::Bool(false))
            && d["error"] != ""
            && d["error"] != 0
        || d["level"] == "error"
        || d["ok"] == false
    {
        return true;
    }
    match kind {
        "worker.lifecycle" if d["event"] == "nudge" => d["outcome"] == "failed",
        "worker.lifecycle" => {
            d["event"] == "setup"
                && d["phase"] == "done"
                && d["failures"].as_f64().is_some_and(|n| n > 0.)
        }
        "mcp.tool_call" => d["outcome"].is_string() && d["outcome"] != "ok",
        "mcp.request" if d["method"] == "GET" && d["status"] == 405 && d["code"] == -32000 => false,
        _ => d["status"].as_f64().is_some_and(|n| n >= 400.),
    }
}
fn matches_query(event: &Value, q: &Value) -> bool {
    if event["v"] != 1 || text(event, "id").is_empty() || !event["d"].is_object() {
        return false;
    }
    let Ok(at) = time::OffsetDateTime::parse(
        text(event, "at"),
        &time::format_description::well_known::Rfc3339,
    ) else {
        return false;
    };
    let at = (at.unix_timestamp_nanos() / 1000000) as i64;
    if at < q["since"].as_i64().unwrap_or_default() || q["until"].as_i64().is_some_and(|n| at > n) {
        return false;
    }
    for (arg, key) in [
        ("worker", "worker"),
        ("aid", "aid"),
        ("session", "sessionId"),
        ("type", "type"),
    ] {
        if !text(q, arg).is_empty() && q[arg] != event[key] {
            return false;
        }
    }
    match text(q, "command") {
        "mcp" => text(event, "type").starts_with("mcp."),
        "clicks" => event["type"] == "ui.click",
        "errors" => failure(event),
        _ => true,
    }
}
pub(super) struct Reader {
    files: VecDeque<Segment>,
    stream: Option<BufReader<fs::File>>,
    query: Value,
}
impl Reader {
    pub fn new(path: &Path, query: Value) -> io::Result<Self> {
        let mut files = segments(path)?;
        while files
            .get(1)
            .is_some_and(|s| s.start < query["since"].as_i64().unwrap_or_default())
        {
            files.pop_front();
        }
        Ok(Self {
            files,
            query,
            stream: None,
        })
    }
    pub fn next(&mut self) -> io::Result<Value> {
        let mut buf = Vec::new();
        loop {
            let Some(stream) = &mut self.stream else {
                let Some(seg) = self.files.pop_front() else {
                    return Ok(Value::Null);
                };
                let mut opts = fs::OpenOptions::new();
                opts.read(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    opts.custom_flags(libc::O_NOFOLLOW);
                }
                match opts.open(seg.path) {
                    Ok(file) => self.stream = Some(BufReader::new(file)),
                    Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                    Err(e) => return Err(e),
                }
                continue;
            };
            buf.clear();
            if stream.read_until(b'\n', &mut buf)? == 0 {
                self.stream = None;
                continue;
            }
            if let Ok(event) = serde_json::from_slice::<Value>(&buf)
                && matches_query(&event, &self.query)
            {
                return Ok(event);
            }
        }
    }
}

pub(super) struct Writer {
    path: PathBuf,
    files: Option<VecDeque<Segment>>,
    current: Option<Segment>,
    segment_bytes: u64,
    max_bytes: u64,
    days: i64,
}
fn write_segment(seg: &Segment, buf: &[u8], new: bool) -> io::Result<()> {
    let mut opts = fs::OpenOptions::new();
    opts.append(true).create_new(new);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    opts.open(&seg.path)?.write_all(buf)
}
fn segment(dir: &Path, row: &Row, part: u64) -> Segment {
    let file = format!("{}-{}{part:010x}.jsonl", row.at, text(&row.value, "boot"));
    Segment {
        path: dir.join(file),
        start: row.at,
        bytes: 0,
    }
}
pub(super) fn fatal(dir: &Path, row: Row, part: u64, secrets: &Secrets) -> io::Result<()> {
    let seg = segment(dir, &row, part);
    write_segment(&seg, &row.line(secrets), true)
}
impl Writer {
    pub fn new(path: PathBuf, limits: &Value) -> Self {
        Self {
            path,
            files: None,
            current: None,
            segment_bytes: limits["segmentBytes"].as_u64().unwrap_or(16 << 20),
            max_bytes: limits["maxBytes"].as_u64().unwrap_or(512 << 20),
            days: limits["days"].as_i64().unwrap_or(21),
        }
    }
    pub fn append(
        &mut self,
        mut batch: VecDeque<Row>,
        mut rotation: Row,
        mut part: u64,
        secrets: &Secrets,
        dropped: &mut u64,
    ) -> io::Result<Value> {
        directory(&self.path)?;
        if self.files.is_none() {
            self.files = Some(segments(&self.path)?);
        }
        let files = self.files.as_mut().unwrap();
        let mut buf = Vec::new();
        let mut count = 0;
        let mut fresh = false;
        loop {
            let meta = batch.is_empty();
            let row = if let Some(row) = batch.pop_front() {
                row
            } else if count > 0 {
                rotation.value["d"]["count"] = json!(count);
                count = 0;
                rotation.clone()
            } else {
                break;
            };
            let start = row.at;
            let next = segment(&self.path, &row, part);
            let line = row.line(secrets);
            let size = line.len() as u64;
            if size > self.max_bytes {
                *dropped += 1;
                continue;
            }
            if self.current.as_ref().is_none_or(|s| {
                s.bytes + size > self.segment_bytes.min(self.max_bytes) || start - s.start >= DAY
            }) {
                if let Some(seg) = self.current.take() {
                    if !buf.is_empty() {
                        write_segment(&seg, &buf, fresh)?;
                        buf.clear();
                    }
                    if !meta {
                        count += 1;
                    }
                    files.push_back(seg);
                }
                self.current = Some(next);
                fresh = true;
                part += 1;
            }
            self.current.as_mut().unwrap().bytes += size;
            buf.extend(line);
        }
        if let Some(seg) = &self.current
            && !buf.is_empty()
        {
            write_segment(seg, &buf, fresh)?;
        }
        let mut bytes = files.iter().map(|s| s.bytes).sum::<u64>()
            + self.current.as_ref().map_or(0, |s| s.bytes);
        let cutoff = now().saturating_sub(self.days.saturating_mul(DAY));
        while files
            .front()
            .is_some_and(|s| s.start < cutoff || bytes > self.max_bytes)
        {
            let seg = files.pop_front().unwrap();
            remove(&seg.path)?;
            bytes -= seg.bytes;
        }
        let mut stats = json!({"bytes":bytes});
        if let Some(s) = files.iter().find(|s| s.bytes > 0).or(self.current.as_ref()) {
            stats["oldest"] = json!(iso(s.start));
        }
        Ok(stats)
    }
}
