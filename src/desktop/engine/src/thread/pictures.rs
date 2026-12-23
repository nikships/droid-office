//! Stable dashboard image addresses refer to a bounded, complete JSONL line,
//! an index and a content hash. Never expose a raw base64 string in a page.
use super::*;
use crate::images::format::{dimensions, picture};
use base64::{
    alphabet,
    engine::{
        DecodePaddingMode,
        general_purpose::{GeneralPurpose, GeneralPurposeConfig},
    },
};
use regex::Regex;
use std::{io::Read, path::Path, sync::LazyLock};

pub(super) fn address(id: &str) -> Option<Value> {
    static ID: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^([0-9]{1,15})\.([0-9]{1,4})\.([0-9]{1,4}|x)\.([0-9a-f]{8})$").unwrap()
    });
    let m = ID.captures(id)?;
    let mut a =
        json!({"offset":m[1].parse::<u64>().ok()?,"part":m[2].parse::<usize>().ok()?,"hash":&m[4]});
    if &m[3] != "x" {
        a["sub"] = json!(m[3].parse::<usize>().ok()?)
    }
    Some(a)
}
fn hash(raw: &str) -> String {
    format!(
        "{:08x}",
        raw.bytes().fold(2166136261u32, |v, b| (v ^ u32::from(b))
            .wrapping_mul(16777619))
    )
}
fn decode(part: &Value) -> Option<(&str, Vec<u8>, String)> {
    let source = &part["source"];
    if part["type"] != "image" || source["type"] != "base64" {
        return None;
    }
    let raw = source["data"].as_str()?;
    if raw.len() > super::reader::LINE {
        return None;
    }
    const DECODER: GeneralPurpose = GeneralPurpose::new(
        &alphabet::STANDARD,
        GeneralPurposeConfig::new()
            .with_decode_padding_mode(DecodePaddingMode::Indifferent)
            .with_decode_allow_trailing_bits(true),
    );
    let bytes = DECODER.decode(raw).ok()?;
    let mime = source["media_type"].as_str()?;
    if picture(&bytes)?.0 != mime {
        return None;
    }
    Some((mime, bytes, hash(raw)))
}
pub(super) fn size(mime: &str, data: &[u8]) -> Option<Value> {
    dimensions(mime, data).map(|(width, height)| json!({"width":width,"height":height}))
}
fn info(id: String, mime: &str, data: &[u8]) -> Value {
    let mut out = size(mime, data).unwrap_or_else(|| json!({}));
    out["id"] = json!(id);
    out["type"] = json!(mime);
    out
}
pub(super) fn reference(part: &Value, at: &str) -> Option<Value> {
    let (mime, data, hash) = decode(part)?;
    Some(info(format!("{at}.{hash}"), mime, &data))
}
pub(super) fn refs(row: &Value, offset: u64) -> Value {
    let mut out = json!({});
    for (i, part) in list(&row["message"]["content"])
        .iter()
        .take(1024)
        .enumerate()
    {
        match text(part, "type") {
            "image" => {
                if let Some(image) = reference(part, &format!("{offset}.{i}.x")) {
                    out[i.to_string()] = json!([image])
                }
            }
            "tool_result" => {
                let images: Vec<_> = list(&part["content"])
                    .iter()
                    .take(1024)
                    .enumerate()
                    .filter_map(|(j, block)| reference(block, &format!("{offset}.{i}.{j}")))
                    .take(16)
                    .collect();
                if !images.is_empty() {
                    out[i.to_string()] = Value::Array(images)
                }
            }
            _ => {}
        }
    }
    out
}
pub(super) fn image(row: &Value, a: &Value) -> Option<(Value, Vec<u8>)> {
    if !visible(row) {
        return None;
    }
    let mut part = list(&row["message"]["content"])
        .iter()
        .take(1024)
        .nth(a["part"].as_u64()? as usize)?;
    if let Some(sub) = a["sub"].as_u64() {
        if part["type"] != "tool_result" {
            return None;
        }
        part = list(&part["content"]).iter().take(1024).nth(sub as usize)?;
    }
    let (mime, data, hash) = decode(part)?;
    if a["hash"] != hash {
        return None;
    }
    Some((json!(mime), data))
}
fn drop_image(file: &Path, drops: &Path) -> Option<Value> {
    static NAME: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[0-9a-f]{8}-[a-zA-Z0-9_.-]{1,120}$").unwrap());
    let name = file.file_name()?.to_str()?;
    if !file.is_absolute() || file.parent()? != drops || !NAME.is_match(name) {
        return None;
    }
    let mut header = Vec::new();
    reader::open(drops, file)?
        .take(256 * 1024)
        .read_to_end(&mut header)
        .ok()?;
    Some(info(format!("drop.{name}"), picture(&header)?.0, &header))
}
pub(super) fn prompts(body: &str, drops: &Path) -> Option<Value> {
    if drops.as_os_str().is_empty() {
        return None;
    }
    let mut lines: Vec<_> = body.split('\n').collect();
    let mut files = vec![];
    while let Some(line) = lines.last() {
        let Some((n, path)) = line.strip_prefix("Image ").and_then(|s| s.split_once(": ")) else {
            break;
        };
        if path.starts_with(char::is_whitespace)
            || path.is_empty()
            || !n.bytes().all(|b| b.is_ascii_digit())
        {
            break;
        }
        if files.len() >= 16 {
            return None;
        }
        files.push((n.parse::<usize>().ok()?, path));
        lines.pop();
    }
    if files.is_empty() || lines.last().is_some_and(|s| !s.is_empty()) {
        return None;
    }
    let mut images = vec![];
    for (i, (n, path)) in files.into_iter().rev().enumerate() {
        if n != i + 1 {
            return None;
        }
        images.push(drop_image(Path::new(path), drops)?)
    }
    Some(json!({"images":images,"text":lines.join("\n").trim()}))
}
