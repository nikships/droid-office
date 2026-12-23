//! Only examine headers, without allocating a decoded image or starting a codec.
use super::*;

fn picture(data: &[u8]) -> Option<&'static str> {
    match data {
        [0x89, 80, 78, 71, ..] if data.len() >= 8 => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        _ if data.len() >= 6 && data.starts_with(b"GIF8") => Some("image/gif"),
        _ if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") => Some("image/webp"),
        _ => None,
    }
}
fn image(data: &[u8], ext: &str) -> Option<&'static str> {
    picture(data).or_else(|| {
        let head = String::from_utf8_lossy(&data[..data.len().min(4096)]);
        ((ext == "svg"
            || pattern!(r"(?is)^\s*(?:<\?xml[^>]*>\s*)?(?:<!--.*?-->\s*)*<svg\b").is_match(&head))
            && pattern!(r"(?i)<svg\b").is_match(&head))
        .then_some("image/svg+xml")
    })
}
fn video(data: &[u8], ext: &str) -> Option<&'static str> {
    if data.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        return Some("video/webm");
    }
    if data.starts_with(b"OggS") {
        return Some("video/ogg");
    }
    if data.get(4..8) == Some(b"ftyp") && data.len() >= 12 {
        return Some(if &data[8..12] == b"qt  " || ext == "mov" {
            "video/quicktime"
        } else {
            "video/mp4"
        });
    }
    match ext {
        "mp4" | "m4v" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        "mov" => Some("video/quicktime"),
        "ogg" | "ogv" => Some("video/ogg"),
        _ => None,
    }
}
fn svg(b: &[u8]) -> Option<(u32, u32)> {
    let head = String::from_utf8_lossy(&b[..b.len().min(4096)]);
    let tag = pattern!(r"(?i)<svg\b[^>]*>").find(&head)?.as_str();
    let size = |x: &str, y: &str| {
        let w = x.parse::<f64>().ok()?.round() as u32;
        let h = y.parse::<f64>().ok()?.round() as u32;
        (w > 0 && h > 0).then_some((w, h))
    };
    if let Some(v)=pattern!(r#"(?i)\bviewBox\s*=\s*["']\s*[-+]?\d*\.?\d+[\s,]+[-+]?\d*\.?\d+[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*["']"#).captures(tag) && let Some(pair)=size(&v[1],&v[2]){return Some(pair)}
    let w = pattern!(r#"(?i)\bwidth\s*=\s*["']\s*(\d+(?:\.\d+)?)(?:px)?\s*["']"#).captures(tag)?;
    let h = pattern!(r#"(?i)\bheight\s*=\s*["']\s*(\d+(?:\.\d+)?)(?:px)?\s*["']"#).captures(tag)?;
    size(&w[1], &h[1])
}
fn raster(b: &[u8]) -> Option<(u32, u32)> {
    let be = |at: usize| u32::from(u16::from_be_bytes([b[at], b[at + 1]]));
    let le = |at: usize| u32::from(u16::from_le_bytes([b[at], b[at + 1]]));
    match picture(b)? {
        "image/png" if b.len() >= 24 => Some(((be(16) << 16) | be(18), (be(20) << 16) | be(22))),
        "image/gif" if b.len() >= 10 => Some((le(6), le(8))),
        "image/webp" if b.len() >= 30 => match &b[12..16] {
            b"VP8X" => Some((
                1 + le(24) + (u32::from(b[26]) << 16),
                1 + le(27) + (u32::from(b[29]) << 16),
            )),
            b"VP8 " => Some((le(26) & 0x3fff, le(28) & 0x3fff)),
            b"VP8L" => {
                let bits = le(21) | (le(23) << 16);
                Some(((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1))
            }
            _ => None,
        },
        "image/jpeg" => {
            let mut i = 2;
            while i + 9 < b.len() && b[i] == 0xff {
                let marker = b[i + 1];
                if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
                    return Some((be(i + 7), be(i + 5)));
                }
                i += 2 + be(i + 2) as usize;
            }
            None
        }
        _ => None,
    }
}
pub(super) fn inspect(action: &str, p: &Value, data: &[u8]) -> Value {
    let ext = path(p, "file")
        .ok()
        .and_then(Path::extension)
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match action {
        "image" => json!(image(data, &ext)),
        "picture" => json!(picture(data)),
        "video" => json!(video(data, &ext)),
        _ => json!(
            if action == "svgSize" {
                svg(data)
            } else {
                raster(data)
            }
            .map(|(w, h)| json!({"w":w,"h":h}))
        ),
    }
}

fn ext(file: &Path) -> String {
    file.extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}
fn file_ref(data: &[u8], mime: &str) -> Value {
    json!({"hash":format!("{:x}",Sha256::digest(data)),"size":data.len(),"mime":mime})
}
fn suffix(mime: &str) -> &str {
    match mime {
        "image/jpeg" => "jpg",
        "image/svg+xml" => "svg",
        "video/quicktime" => "mov",
        _ => mime.split_once('/').map_or("", |s| s.1),
    }
}
fn extract(
    path: &Path,
    name: &str,
    description: &str,
    post: Option<u64>,
) -> Result<Vec<u8>, String> {
    use assets::{LIMIT, bytes};
    let info = path
        .metadata()
        .map_err(|_| format!("{name} doesn't exist"))?;
    if !info.is_file() {
        return Err(format!("{name} is not a file"));
    }
    let limit = if let Some(video) = post {
        let space = (LIMIT - 64 * 1024).checked_sub(video);
        if space.is_none_or(|remaining| info.len() > remaining) {
            return Err(format!("{name} exceeds the card size limit"));
        }
        space.unwrap_or_default()
    } else {
        if info.len() > LIMIT {
            return Err(format!(
                "{name} is {}; the limit for {description} is {}",
                bytes(info.len()),
                bytes(LIMIT)
            ));
        }
        LIMIT
    };
    let raw = assets::read(&json!({"file":path,"limit":limit,"what":"file"}))?;
    if description == "a video" && raw.is_empty() {
        return Err(format!("{name} is empty"));
    }
    Ok(raw)
}
fn poster(path: &Path, label: &str, video: u64) -> Result<(&'static str, Vec<u8>), String> {
    let name = format!("Poster {label}");
    let data = extract(path, &name, "a poster", Some(video))?;
    let mime = image(&data, &ext(path))
        .ok_or_else(|| format!("{name} isn't a PNG, JPEG, WebP, GIF or SVG image"))?;
    Ok((mime, data))
}
pub(super) fn load(
    action: &str,
    p: &Value,
    blobs: &mut std::collections::HashMap<String, Vec<u8>>,
) -> Result<Value, String> {
    blobs.clear();
    let abs = path(p, "abs")?;
    let name = text(p, "file")?;
    let kind = match action {
        "loadImage" => "an image",
        "loadVideo" => "a video",
        _ => "a picture",
    };
    let data = extract(abs, name, kind, None)?;
    let mime = match action {
        "loadImage" => image(&data, &ext(abs))
            .ok_or_else(|| format!("{name} isn't a PNG, JPEG, WebP, GIF or SVG image"))?,
        "loadVideo" => video(&data, &ext(abs))
            .ok_or_else(|| format!("{name} isn't an MP4, WebM, MOV or Ogg video"))?,
        _ => picture(&data)
            .ok_or_else(|| format!("{name} isn't a PNG, JPEG, WebP or GIF picture"))?,
    };
    let mut out = json!({"ref":file_ref(&data,mime),"root":abs.parent(),"files":[abs]});
    if action == "loadVideo" {
        out["name"] = json!(format!("video.{}", suffix(mime)));
        let explicit = p["poster"].as_str();
        let mut candidates = if explicit.is_some() {
            vec![path(p, "posterAbs")?.to_owned()]
        } else {
            ["jpg", "jpeg", "png", "webp"]
                .iter()
                .map(|ext| abs.with_extension(format!("poster.{ext}")))
                .collect()
        };
        for candidate in &candidates {
            let label = explicit.or_else(|| candidate.to_str()).unwrap_or_default();
            let (format, pic) = match poster(candidate, label, data.len() as u64) {
                Ok(result) => result,
                Err(reason) if explicit.is_some() => return Err(reason),
                Err(_) => continue,
            };
            out["posterName"] = json!(format!("poster.{}", suffix(format)));
            out["posterRef"] = file_ref(&pic, format);
            out["files"] = json!([abs, candidate]);
            blobs.insert("poster".into(), pic);
            break;
        }
        if explicit.is_none() {
            candidates
                .retain(|file| Some(file.as_path()) != out["files"][1].as_str().map(Path::new));
            out["watch"] = json!(candidates);
        }
    } else {
        out["name"] = json!(format!("image.{}", suffix(mime)));
        if let Some((w, h)) = if mime == "image/svg+xml" {
            svg(&data)
        } else {
            raster(&data)
        } {
            out["size"] = json!({"w":w,"h":h});
        }
    }
    blobs.insert("body".into(), data);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn truncated_headers_do_not_read_past_end() {
        for b in [
            b"GIF89a".as_slice(),
            b"RIFF0000WEBP",
            b"\xff\xd8\xff",
            b"\x89PNG\r\n\x1a\n",
        ] {
            assert!(picture(b).is_some());
            assert_eq!(raster(b), None);
        }
        let doc = br#"<svg width="21px" height="19px" viewBox="0 0 61.6 70"></svg>"#;
        assert_eq!(image(doc, ""), Some("image/svg+xml"));
        assert_eq!(svg(doc), Some((62, 70)));
        assert_eq!(
            video(b"\x00\x00\x00\x20ftypqt  ", "mp4"),
            Some("video/quicktime")
        );
    }
}
