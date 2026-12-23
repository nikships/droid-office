//! Translate live worker observations and messages into mission events.
//! Workers, model lookups and UI callbacks stay behind the caller interface.
use crate::mission::Mission;
use regex::Regex;
use serde_json::{Value, json};
use std::{collections::HashSet, sync::LazyLock};
mod limits;
mod prompt;
mod screen;
mod wake;

type Reply = Result<Value, String>;
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn num(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn first(s: &str, n: usize) -> &str {
    let mut len = 0;
    for (i, c) in s.char_indices() {
        len += c.len_utf16();
        if len > n {
            return &s[..i];
        }
    }
    s
}
fn clip(s: &str, n: usize) -> String {
    if s.encode_utf16().count() <= n {
        s.to_owned()
    } else {
        format!("{}…", first(s, n.saturating_sub(1)))
    }
}
pub struct Recovery {
    mission: Mission,
    core: HashSet<String>,
    timer: Option<i64>,
    stopped: bool,
    wake: bool,
}
impl Recovery {
    pub fn new(init: Value) -> Result<Self, String> {
        let core = rows(&init["core"])
            .iter()
            .map(|v| text(v).to_owned())
            .collect();
        Ok(Self {
            core,
            timer: None,
            stopped: false,
            wake: init["kind"] == "wake",
            mission: Mission::new(init)?,
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Reply {
        if self.wake {
            self.wake(action, p)
        } else {
            self.limits(action, p)
        }
    }
}
