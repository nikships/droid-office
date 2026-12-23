//! Wire-compatible with shared/thread-delta.ts. String lengths, key order
//! and traversal all follow JavaScript UTF-16 semantics.
use super::{Value, array, text};
struct Revision(u32, u32, u32);
impl Revision {
    fn mix(&mut self, n: u32) {
        self.0 = (self.0 ^ n).wrapping_mul(0x01000193);
        self.1 = (self.1 ^ n.wrapping_add(0x7f4a7c15)).wrapping_mul(0x85ebca77);
        self.2 = (self.2 ^ (n ^ (n >> 16))).wrapping_mul(0xc2b2ae3d);
    }
    fn string(&mut self, s: &str) {
        self.mix(s.encode_utf16().count() as u32);
        for c in s.encode_utf16() {
            self.mix(c as u32)
        }
    }
    fn value(&mut self, value: &Value) {
        match value {
            Value::Null => self.mix(1),
            Value::Bool(v) => self.mix(if *v { 3 } else { 4 }),
            Value::Number(n) => {
                self.mix(5);
                let x = n.as_f64().unwrap_or_default();
                if x == 0.0 {
                    self.string("0")
                } else if !(1e-6..1e21).contains(&x.abs()) {
                    let s = format!("{x:e}");
                    self.string(&if x.abs() >= 1e21 {
                        s.replace('e', "e+")
                    } else {
                        s
                    });
                } else {
                    self.string(&x.to_string());
                }
            }
            Value::String(s) => {
                self.mix(6);
                self.string(s)
            }
            Value::Array(items) => {
                self.mix(7);
                self.mix(items.len() as u32);
                for v in items {
                    self.value(v);
                }
            }
            Value::Object(obj) => {
                self.mix(8);
                let mut keys: Vec<_> = obj.keys().collect();
                keys.sort_unstable_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
                for key in keys {
                    self.string(key);
                    self.value(&obj[key]);
                }
            }
        }
    }
}
pub(super) fn revision(page: &Value) -> String {
    let mut h = Revision(0x811c9dc5, 0x9e3779b1, 0x85ebca6b);
    h.string(text(&page["sessionId"]));
    h.mix((page["hasMore"] == true) as u32);
    h.string(text(&page["error"]));
    let entries = array(&page["entries"]);
    h.mix(entries.len() as u32);
    for e in entries {
        h.value(e);
    }
    if let Some(p) = page.get("presentation") {
        h.value(p)
    } else {
        h.mix(2)
    }
    format!("{:08x}{:08x}{:08x}", h.0, h.1, h.2)
}
