//! Kitty graphics APCs, matching src/shared/kitty/{graphics-wire,graphics-store}.ts.
//! Payloads stay encoded. Only the client decodes images, including animations.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;

const FIRST_AUTO_ID: i64 = 0x7f000001;
const MAX_IMAGES: usize = 64;
const MAX_PAYLOAD: usize = 32 * 1024 * 1024;
const MAX_STORE: usize = 48 * 1024 * 1024;
const MAX_FRAMES: usize = 120;
const TOO_LARGE: &str = "ENOMEM:Image payload too large";
const DIRECT_ONLY: &str = "EINVAL:Direct transmission only";

#[derive(Debug, PartialEq)]
pub enum Effect {
    None,
    Place {
        width: u32,
        height: u32,
        request: Value,
    },
    Delete {
        selector: String,
        image_id: Option<i64>,
        placement_id: Option<i64>,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Frame {
    format: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    compression: Option<String>,
    width: i64,
    height: i64,
    delay_ms: i64,
    data: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Image {
    id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    number: Option<i64>,
    format: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    compression: Option<String>,
    width: i64,
    height: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    cols: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rows: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unicode: Option<bool>,
    data: String,
    frames: Vec<Frame>,
    // Animation commands can set either key first. Preserve arrival order
    // in serialized checkpoint strings, just like the shared store.
    #[serde(flatten)]
    animation: serde_json::Map<String, Value>,
}

impl Image {
    fn bytes(&self) -> usize {
        self.data.len()
            + self
                .frames
                .iter()
                .map(|frame| frame.data.len())
                .sum::<usize>()
    }

    fn place(&self, p: &Value) -> Effect {
        let unicode = p["U"] == 1;
        let mut request = json!({
            "imageId":self.id, "placementId":p["p"].as_i64().unwrap_or(0), "unicode":unicode
        });
        for (key, field) in [
            ("c", "cols"),
            ("r", "rows"),
            ("x", "srcX"),
            ("y", "srcY"),
            ("w", "srcW"),
            ("h", "srcH"),
            ("X", "offsetX"),
            ("Y", "offsetY"),
        ] {
            if let Some(value) = p.get(key) {
                request[field] = value.clone();
            }
        }
        request["noCursorMove"] = json!(p["C"] == 1 || unicode);
        request["z"] = json!(p["z"].as_i64().unwrap_or(0));
        let pixels = |n: i64| n.clamp(0, u32::MAX as i64) as u32;
        Effect::Place {
            width: pixels(self.width),
            height: pixels(self.height),
            request,
        }
    }
}

// Only m and q on continuation chunks override the original parameters.
// Keep the first chunk's keys (including unknown controls) in wire order so
// a browser can resume the same pending transmission from the checkpoint.
#[derive(Serialize, Deserialize)]
struct Pending {
    params: Value,
    keys: Vec<String>,
    data: String,
}

fn integer(raw: &str) -> Option<i64> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Some(0);
    }
    for (prefix, uppercase, radix) in [("0x", "0X", 16), ("0o", "0O", 8), ("0b", "0B", 2)] {
        if let Some(rest) = raw
            .strip_prefix(prefix)
            .or_else(|| raw.strip_prefix(uppercase))
        {
            return i64::from_str_radix(rest, radix).ok();
        }
    }
    let number = raw.parse::<f64>().ok()?;
    number.is_finite().then_some(number as i64)
}

fn control(head: &str) -> Pending {
    let mut params = json!({});
    let mut keys = Vec::new();
    let mut seen = HashSet::new();
    for part in head.split(',') {
        let Some((key, raw)) = part.split_once('=') else {
            continue;
        };
        if key.is_empty() {
            continue;
        }
        if seen.insert(key) {
            keys.push(key.to_owned());
        }
        if key.len() == 1 && "fiIpqmsvcrxywhXYCzU".contains(key) {
            if let Some(n) = integer(raw) {
                params[key] = json!(n);
            }
        } else if key != "rawKeys" && key != "__proto__" {
            params[key] = json!(raw);
        }
    }
    Pending {
        params,
        keys,
        data: String::new(),
    }
}

fn nonzero(p: &Value, key: &str) -> Option<i64> {
    p[key].as_i64().filter(|&v| v != 0)
}
fn image_id(id: i64) -> i64 {
    i64::from(id as u32)
}
fn valid_format(f: i64) -> bool {
    matches!(f, 24 | 32 | 100)
}

fn reply(p: &Value, message: &str) -> String {
    let ok = message == "OK";
    if p["q"] == 2 || (p["q"] == 1 && ok) {
        return String::new();
    }
    let query = p["a"] == "q";
    if nonzero(p, "i").is_none() && nonzero(p, "I").is_none() && !query {
        return String::new();
    }
    let mut fields = Vec::new();
    for key in ["i", "I", "p"] {
        if let Some(n) = nonzero(p, key) {
            fields.push(format!("{key}={n}"));
        }
    }
    if ok && query && p["U"] == 1 {
        fields.push("U=1".into());
    }
    format!("\x1b_G{};{message}\x1b\\", fields.join(","))
}

pub struct Kitty {
    // At most 64 entries, in least-to-most recently placed order. This is
    // also the order used to resolve a non-unique Kitty image number.
    images: Vec<Image>,
    next_auto_id: i64,
    pending: Option<Pending>,
}

impl Default for Kitty {
    fn default() -> Self {
        Self {
            images: Vec::new(),
            next_auto_id: FIRST_AUTO_ID,
            pending: None,
        }
    }
}

impl Kitty {
    pub fn reset(&mut self) {
        self.images.clear();
        self.pending = None;
    }

    pub(super) fn restore(&mut self, v: &Value) {
        *self = Self::default();
        if let Some(n) = v["nextAutoId"].as_i64() {
            self.next_auto_id = n;
        }
        if let Some(images) = v["images"].as_array() {
            for item in images.iter().rev().take(MAX_IMAGES).rev() {
                if let Ok(image) = serde_json::from_value::<Image>(item.clone())
                    && image.frames.len() <= MAX_FRAMES
                    && image.bytes() <= MAX_STORE
                {
                    self.images.push(image);
                }
            }
            if let Some(last) = self.images.last() {
                self.evict(last.id);
            }
        }
        self.pending = serde_json::from_value::<Pending>(v["pending"].clone())
            .ok()
            .filter(|p| p.params.is_object() && p.data.len() <= MAX_PAYLOAD);
    }

    pub fn checkpoint(&self) -> Option<Value> {
        if self.images.is_empty() && self.pending.is_none() && self.next_auto_id == FIRST_AUTO_ID {
            return None;
        }
        let mut state = json!({"images":self.images,"nextAutoId":self.next_auto_id});
        if let Some(pending) = &self.pending {
            state["pending"] = json!(pending);
        }
        Some(state)
    }

    pub fn contains(&self, id: i64) -> bool {
        self.images.iter().any(|image| image.id == image_id(id))
    }

    fn by_number(&self, number: i64) -> Option<usize> {
        self.images
            .iter()
            .rposition(|img| img.number == Some(number))
    }

    fn find(&self, p: &Value) -> Option<usize> {
        if let Some(id) = nonzero(p, "i") {
            self.images.iter().position(|img| img.id == image_id(id))
        } else {
            self.by_number(nonzero(p, "I")?)
        }
    }

    fn evict(&mut self, keep: i64) {
        let mut total = self.images.iter().map(Image::bytes).sum::<usize>();
        while self.images.len() > MAX_IMAGES || total > MAX_STORE {
            let Some(index) = self.images.iter().position(|img| img.id != keep) else {
                break;
            };
            total -= self.images.remove(index).bytes();
        }
    }

    pub fn process(&mut self, body: &str) -> (String, Effect) {
        let (head, payload) = body.split_once(';').unwrap_or((body, ""));
        let current = control(head);
        let more = current.params["m"] == 1;
        let mut packet = if let Some(mut pending) = self.pending.take() {
            for key in ["q", "m"] {
                if let Some(value) = current.params.get(key) {
                    pending.params[key] = value.clone();
                }
            }
            pending
        } else {
            current
        };
        // Bound continuation data before growing its buffer. Base64 is
        // ASCII. Line breaks inserted by transports aren't payload bytes.
        for part in payload.split(['\r', '\n']) {
            if packet.data.len() + part.len() > MAX_PAYLOAD {
                return (reply(&packet.params, TOO_LARGE), Effect::None);
            }
            packet.data.push_str(part);
        }
        if more {
            self.pending = Some(packet);
            return (String::new(), Effect::None);
        }
        self.execute(packet.params, packet.data)
    }

    fn execute(&mut self, mut p: Value, data: String) -> (String, Effect) {
        let action = p["a"].as_str().unwrap_or("t");
        let direct = matches!(p["t"].as_str(), None | Some("" | "d"));
        let format = p["f"].as_i64().unwrap_or(32);
        let compression = (p["o"] == "z").then(|| "z".to_owned());
        let fail = |reason: &str| (reply(&p, reason), Effect::None);
        match action {
            "d" => (String::new(), self.delete(&p)),
            "q" | "t" | "T" => {
                if !direct {
                    return fail(DIRECT_ONLY);
                }
                if !valid_format(format) {
                    return fail("EINVAL:Unsupported format");
                }
                if !matches!(p["o"].as_str(), None | Some("" | "z")) {
                    return fail("EINVAL:Unsupported compression");
                }
                if action == "q" {
                    return (reply(&p, "OK"), Effect::None);
                }
                let width = p["s"].as_i64().unwrap_or(0);
                let height = p["v"].as_i64().unwrap_or(0);
                if format != 100 && (width <= 0 || height <= 0) {
                    return fail("EINVAL:Missing dimensions");
                }
                let id = match p["i"].as_i64() {
                    Some(n) if n > 0 => image_id(n),
                    _ => {
                        let id = self.next_auto_id;
                        self.next_auto_id += 1;
                        id
                    }
                };
                let image = Image {
                    id,
                    number: p["I"].as_i64(),
                    format,
                    compression,
                    width,
                    height,
                    cols: p["c"].as_i64(),
                    rows: p["r"].as_i64(),
                    unicode: (action == "T" && p["U"] == 1).then_some(true),
                    data,
                    frames: Vec::new(),
                    animation: serde_json::Map::new(),
                };
                let effect = if action == "T" {
                    image.place(&p)
                } else {
                    Effect::None
                };
                self.images.retain(|img| img.id != id);
                self.images.push(image);
                self.evict(id);
                if p.get("i").is_none() && nonzero(&p, "I").is_some() {
                    p["i"] = json!(id);
                }
                (reply(&p, "OK"), effect)
            }
            "p" | "f" | "a" => {
                let Some(index) = self.find(&p) else {
                    return if action == "a" {
                        (String::new(), Effect::None)
                    } else {
                        fail("ENOENT:Image not found")
                    };
                };
                let mut effect = Effect::None;
                if action == "p" {
                    let mut image = self.images.remove(index);
                    if p["U"] == 1 {
                        image.unicode = Some(true);
                        image.cols = nonzero(&p, "c").or(image.cols);
                        image.rows = nonzero(&p, "r").or(image.rows);
                    }
                    effect = image.place(&p);
                    self.images.push(image);
                } else if action == "f" {
                    if !direct {
                        return fail(DIRECT_ONLY);
                    }
                    let img = &mut self.images[index];
                    if img.frames.len() < MAX_FRAMES && !data.is_empty() {
                        // Eviction protects the image being updated. Bound even
                        // one animation to the entire 48 MiB store budget.
                        if img.bytes() + data.len() > MAX_STORE {
                            return fail(TOO_LARGE);
                        }
                        img.frames.push(Frame {
                            format: if valid_format(format) { format } else { 32 },
                            compression,
                            width: p["s"].as_i64().unwrap_or(img.width),
                            height: p["v"].as_i64().unwrap_or(img.height),
                            delay_ms: p["z"].as_i64().unwrap_or(100).max(10),
                            data,
                        });
                        let id = img.id;
                        self.evict(id);
                    }
                } else {
                    let img = &mut self.images[index];
                    if p["r"] == 1
                        && let Some(delay) = p["z"].as_i64()
                    {
                        img.animation
                            .insert("rootDelayMs".into(), json!(delay.max(10)));
                    }
                    if let Some(state) = p["s"].as_i64() {
                        img.animation.insert("animState".into(), json!(state));
                    }
                }
                (reply(&p, "OK"), effect)
            }
            _ => (String::new(), Effect::None),
        }
    }

    fn delete(&mut self, p: &Value) -> Effect {
        let selector = p["d"].as_str().unwrap_or("a");
        let mut id = p["i"].as_i64();
        let mut placement = p["p"].as_i64();
        match selector {
            "a" | "A" => {
                if selector == "A" {
                    self.images.clear();
                }
                id = None;
                placement = None;
            }
            "i" | "I" if nonzero(p, "i").is_some() => {
                id = id.map(image_id);
                if selector == "I" || nonzero(p, "p").is_none() {
                    self.images.retain(|img| Some(img.id) != id);
                }
            }
            "n" | "N" if nonzero(p, "I").is_some() => {
                id = self.by_number(p["I"].as_i64().unwrap()).map(|index| {
                    let found = self.images[index].id;
                    if selector == "N" || nonzero(p, "p").is_none() {
                        self.images.remove(index);
                    }
                    found
                });
            }
            _ => (),
        }
        Effect::Delete {
            selector: selector.to_owned(),
            image_id: id,
            placement_id: placement,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capability_queries_never_store_images_and_quiet_modes_differ() {
        let mut store = Kitty::default();
        assert_eq!(
            store.process("i=31,s=1,v=1,a=q,t=d,f=24;AAAA").0,
            "\x1b_Gi=31;OK\x1b\\"
        );
        assert_eq!(
            store.process("a=q,i=32,e=T,U=1").0,
            "\x1b_Gi=32,U=1;OK\x1b\\"
        );
        assert_eq!(store.process("a=q,U=1").0, "\x1b_GU=1;OK\x1b\\");
        assert_eq!(
            store.process("a=t,t=f,f=100,i=9,q=1;L3RtcC9hLnBuZw==").0,
            "\x1b_Gi=9;EINVAL:Direct transmission only\x1b\\"
        );
        assert_eq!(
            store.process("a=t,i=2,q=1").0,
            "\x1b_Gi=2;EINVAL:Missing dimensions\x1b\\"
        );
        assert_eq!(
            store.process("a=p,i=2,p=4").0,
            "\x1b_Gi=2,p=4;ENOENT:Image not found\x1b\\"
        );
        assert_eq!(store.process("a=q,f=77,q=2").0, "");
        assert_eq!(store.process("a=q,q=1").0, "");
        assert!(store.checkpoint().is_none());
    }

    #[test]
    fn checkpoint_mid_transfer_preserves_first_header_and_wire_order() {
        let mut store = Kitty::default();
        let first = store.process("a=T,f=24,s=1,v=1,f=24,e=T,m=1;A\r\nQ");
        assert_eq!(first, (String::new(), Effect::None));
        store.process("m=1,q=1,i=88,s=2;I");
        assert_eq!(
            store.checkpoint().unwrap(),
            json!({
                "images":[],"nextAutoId":FIRST_AUTO_ID,
                "pending":{"params":{"a":"T","f":24,"s":1,"v":1,"e":"T","m":1,"q":1},
                    "keys":["a","f","s","v","e","m"], "data":"AQI"}
            })
        );
        let (_, place) = store.process("m=0;D");
        assert_eq!(
            place,
            Effect::Place {
                width: 1,
                height: 1,
                request: json!({"imageId":FIRST_AUTO_ID,"placementId":0,"unicode":false,"noCursorMove":false,"z":0})
            }
        );
        assert_eq!(
            store.checkpoint().unwrap(),
            json!({
                "images":[{"id":FIRST_AUTO_ID,"format":24,"width":1,"height":1,"data":"AQID","frames":[]}],"nextAutoId":FIRST_AUTO_ID+1
            })
        );
        store.reset();
        assert!(!store.contains(FIRST_AUTO_ID));
        assert_eq!(
            store.process("a=t,f=100,I=5;x").0,
            format!("\x1b_Gi={},I=5;OK\x1b\\", FIRST_AUTO_ID + 1)
        );
    }

    #[test]
    fn placement_projection_and_animation_frames_match_the_web_store() {
        let mut store = Kitty::default();
        store.process("a=t,f=32,s=16,v=12,i=42,o=z;AQID");
        let (reply, place) = store.process("a=p,i=42,p=9,U=1,c=3,r=2,x=1,y=4,w=6,h=5,X=7,Y=8,z=-1");
        assert_eq!(reply, "\x1b_Gi=42,p=9;OK\x1b\\");
        assert_eq!(
            place,
            Effect::Place {
                width: 16,
                height: 12,
                request: json!({
                    "imageId":42,"placementId":9,"unicode":true,"cols":3,"rows":2,
                    "srcX":1,"srcY":4,"srcW":6,"srcH":5,"offsetX":7,"offsetY":8,
                    "noCursorMove":true,"z":-1
                })
            }
        );
        store.process("a=f,i=42,f=99,z=-1,o=z;BAUG");
        store.process("a=a,i=42,s=3");
        store.process("a=a,i=42,r=1,z=80");
        let state = store.checkpoint().unwrap();
        assert_eq!(
            state["images"][0],
            json!({"id":42,"format":32,"compression":"z","width":16,"height":12,"cols":3,"rows":2,"unicode":true,"data":"AQID","frames":[{"format":32,"compression":"z","width":16,"height":12,"delayMs":10,"data":"BAUG"}],"animState":3,"rootDelayMs":80})
        );
        for _ in 0..MAX_FRAMES {
            store.process("a=f,i=42;AA");
        }
        assert_eq!(store.images[0].frames.len(), MAX_FRAMES);
    }

    #[test]
    fn deletes_resolve_most_recent_number_and_distinguish_placements() {
        let mut store = Kitty::default();
        store.process("f=100,i=1,I=4;A");
        store.process("f=100,i=2,I=4;B");
        store.process("a=p,i=1");
        assert_eq!(
            store.process("a=d,d=n,I=4,p=2").1,
            Effect::Delete {
                selector: "n".into(),
                image_id: Some(1),
                placement_id: Some(2)
            }
        );
        assert!(store.contains(1));
        store.process("a=d,d=N,I=4,p=2");
        assert!(!store.contains(1));
        store.process("a=d,d=a");
        assert!(store.contains(2));
        store.process("a=d,d=A");
        assert!(store.checkpoint().is_none());
    }

    #[test]
    fn image_eviction_honors_placement_recency_and_unsigned_identifiers() {
        let mut store = Kitty::default();
        for n in 1..=MAX_IMAGES {
            store.process(&format!("f=100,i={n};A"));
        }
        store.process("a=p,i=1");
        store.process("f=100,i=4294967295;B");
        assert!(store.contains(1) && store.contains(-1));
        assert!(!store.contains(2));
        assert_eq!(store.images.len(), MAX_IMAGES);
    }

    #[test]
    fn oversized_chunks_clear_pending_and_one_animation_cannot_exhaust_memory() {
        let mut store = Kitty::default();
        store.process("a=t,i=4,f=100,m=1;");
        store.pending.as_mut().unwrap().data = "A".repeat(MAX_PAYLOAD);
        assert_eq!(
            store.process("m=0;A").0,
            "\x1b_Gi=4;ENOMEM:Image payload too large\x1b\\"
        );
        assert!(store.checkpoint().is_none());
        store.process("f=100,i=1;A");
        store.execute(json!({"i":2,"f":100}), "B".repeat(MAX_PAYLOAD));
        store.execute(json!({"a":"f","i":2}), "C".repeat(MAX_STORE - MAX_PAYLOAD));
        assert!(!store.contains(1));
        assert_eq!(
            store.process("a=f,i=2;X").0,
            "\x1b_Gi=2;ENOMEM:Image payload too large\x1b\\"
        );
        assert_eq!(store.images[0].bytes(), MAX_STORE);
    }
}
