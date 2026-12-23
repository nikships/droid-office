//! Read image headers only. Never decode pixel buffers from untrusted uploads.
pub(crate) fn picture(data: &[u8]) -> Option<(&'static str, &'static str)> {
    if data.len() > 8 && data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image/png", ".png"))
    } else if data.len() > 3 && data.starts_with(&[0xff, 0xd8, 0xff]) {
        Some(("image/jpeg", ".jpg"))
    } else if data.len() > 6 && (data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a")) {
        Some(("image/gif", ".gif"))
    } else if data.len() > 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP" {
        Some(("image/webp", ".webp"))
    } else {
        None
    }
}

fn bytes<const N: usize>(data: &[u8], at: usize) -> Option<[u8; N]> {
    data.get(at..at.checked_add(N)?)?.try_into().ok()
}
fn exif_turned(segment: &[u8]) -> Option<bool> {
    let tiff = segment.strip_prefix(b"Exif\0\0")?;
    let little = match tiff.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let short = |at| -> Option<u16> {
        let pair = bytes(tiff, at)?;
        Some(if little {
            u16::from_le_bytes(pair)
        } else {
            u16::from_be_bytes(pair)
        })
    };
    let offset = bytes(tiff, 4)?;
    let ifd = if little {
        u32::from_le_bytes(offset)
    } else {
        u32::from_be_bytes(offset)
    } as usize;
    let count = short(ifd)?;
    for k in 0..usize::from(count) {
        let at = ifd.checked_add(2 + 12 * k)?;
        tiff.get(at..at.checked_add(12)?)?;
        if short(at)? == 0x112 {
            return Some((5..=8).contains(&short(at + 8)?));
        }
    }
    None
}
fn jpeg(data: &[u8]) -> Option<(u32, u32)> {
    let mut pos = 2;
    let mut turned = false;
    while pos + 9 < data.len() && data[pos] == 0xff {
        let marker = data[pos + 1];
        if marker == 0xff {
            pos += 1;
            continue;
        }
        if matches!(marker, 1 | 0xd0..=0xd9) {
            pos += 2;
            continue;
        }
        if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
            let h = u16::from_be_bytes(bytes(data, pos + 5)?) as u32;
            let w = u16::from_be_bytes(bytes(data, pos + 7)?) as u32;
            return Some(if turned { (h, w) } else { (w, h) });
        }
        let end = pos + 2 + usize::from(u16::from_be_bytes(bytes(data, pos + 2)?));
        if marker == 0xe1 && !turned {
            turned = data
                .get(pos + 4..end)
                .and_then(exif_turned)
                .unwrap_or(false)
        }
        pos = end;
    }
    None
}

pub(crate) fn dimensions(mime: &str, data: &[u8]) -> Option<(u32, u32)> {
    let le = |at| Some(u16::from_le_bytes(bytes(data, at)?) as u32);
    let u24 = |at| {
        let [a, b, c] = bytes(data, at)?;
        Some(u32::from_le_bytes([a, b, c, 0]))
    };
    let (width, height) = match mime {
        "image/png" if data.get(12..16)? == b"IHDR" => (
            u32::from_be_bytes(bytes(data, 16)?),
            u32::from_be_bytes(bytes(data, 20)?),
        ),
        "image/jpeg" => jpeg(data)?,
        "image/gif" => (le(6)?, le(8)?),
        "image/webp" => match data.get(12..16)? {
            b"VP8 " => (le(26)? & 0x3fff, le(28)? & 0x3fff),
            b"VP8X" => (1 + u24(24)?, 1 + u24(27)?),
            b"VP8L" => {
                let packed = u32::from_le_bytes(bytes(data, 21)?);
                (1 + (packed & 0x3fff), 1 + ((packed >> 14) & 0x3fff))
            }
            _ => return None,
        },
        _ => return None,
    };
    ((1..=65535).contains(&width) && (1..=65535).contains(&height)).then_some((width, height))
}
