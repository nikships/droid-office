//! Streaming VT framing for the server screen. Keep the hook set in sync with
//! server/screen.ts and the continuation format with shared/vt-scanner.ts.
use serde_json::{Value, json};
use std::io;

const ESC: char = '\x1b';
const SEQUENCE_LIMIT: usize = 8 * 1024 * 1024;
const MAX_KITTY_APC_BODY: usize = 16 * 1024 * 1024;

pub enum Event<'a> {
    Text(&'a str),
    Esc {
        key: &'a str,
        raw: &'a str,
    },
    Csi {
        key: &'a str,
        params: Vec<i64>,
        raw: &'a str,
    },
    Apc {
        body: &'a str,
        raw: &'a str,
    },
}

#[derive(Default, Clone, Copy, PartialEq)]
enum State {
    #[default]
    Text,
    Esc,
    Csi,
    Dcs,
    Osc,
    Apc,
    Opaque,
}

impl State {
    fn introduce(ch: char) -> Self {
        match ch {
            '[' | '\u{9b}' => Self::Csi,
            'P' | '\u{90}' => Self::Dcs,
            ']' | '\u{9d}' => Self::Osc,
            '_' | '\u{9f}' => Self::Apc,
            'X' | '^' | '\u{98}' | '\u{9e}' => Self::Opaque,
            _ => Self::Text,
        }
    }
}

#[derive(Default)]
pub struct Scanner {
    state: State,
    sequence: String,
    // JavaScript limits count UTF-16 code units, including the introducer.
    units: usize,
    oversized: bool,
    st_pending: bool,
    kitty_limit: usize,
}

impl Scanner {
    pub fn checkpoint(&self) -> Option<Value> {
        let state = match self.state {
            State::Text => return None,
            State::Esc => "esc",
            State::Csi => "csi",
            State::Dcs => "dcs",
            State::Osc => "osc",
            State::Apc => "apc",
            State::Opaque => "opaque",
        };
        Some(json!({
            "state": state, "sequence": self.sequence, "oversized": self.oversized,
            "stPending": self.st_pending, "kittyLimit": self.kitty_limit
        }))
    }

    pub(super) fn restore(&mut self, v: &Value) -> io::Result<()> {
        let Some(seq) = v["sequence"].as_str() else {
            return Ok(());
        };
        if v["oversized"] != true {
            // Reconstruct only unfinished control sequences. Never replay
            // completed commands or text from an untrusted continuation.
            let mut next = Self::default();
            next.write(seq, |_| Ok(()))?;
            if next.sequence == seq {
                *self = next;
            }
            return Ok(());
        }
        self.state = match v["state"].as_str() {
            Some("esc") => State::Esc,
            Some("csi") => State::Csi,
            Some("dcs") => State::Dcs,
            Some("osc") => State::Osc,
            Some("apc") => State::Apc,
            Some("opaque") => State::Opaque,
            _ => return Ok(()),
        };
        self.oversized = true;
        self.st_pending = v["stPending"] == true;
        self.kitty_limit =
            (v["kittyLimit"].as_u64().unwrap_or_default() as usize).min(MAX_KITTY_APC_BODY + 4);
        Ok(())
    }

    fn reset(&mut self) {
        // Reuse the buffer for frequent short CSI sequences, release large images.
        let mut sequence = std::mem::take(&mut self.sequence);
        sequence.clear();
        *self = Self::default();
        if sequence.capacity() <= 4096 {
            self.sequence = sequence;
        }
    }

    fn append(&mut self, ch: char, limit: usize) {
        if self.oversized {
            return;
        }
        self.units += ch.len_utf16();
        if self.units > limit {
            self.oversized = true;
            self.sequence = String::new();
        } else {
            self.sequence.push(ch);
        }
    }

    fn event(&self, terminator_bytes: usize) -> Option<Event<'_>> {
        let raw = self.sequence.as_str();
        if self.oversized {
            return None;
        }
        if self.state == State::Esc {
            let key = &raw[1..];
            return matches!(key, "M" | "c").then_some(Event::Esc { key, raw });
        }
        // Both ESC + ASCII and a UTF-8 C1 introducer occupy two bytes.
        let body = &raw[2..raw.len() - terminator_bytes];
        match self.state {
            State::Apc => Some(Event::Apc { body, raw }),
            State::Csi => {
                // None of the server hooks has intermediates. A malformed
                // header or unregistered prefix must pass through untouched.
                let (head, final_char) = body.split_at(body.len() - 1);
                let (key, numbers) = if let Some(n) = head.strip_prefix('?') {
                    (
                        match final_char {
                            "J" => "?J",
                            "r" => "?r",
                            "h" => "?h",
                            "l" => "?l",
                            _ => return None,
                        },
                        n,
                    )
                } else if let Some(n) = head.strip_prefix('>') {
                    if final_char != "q" {
                        return None;
                    }
                    (">q", n)
                } else if matches!(final_char, "J" | "L" | "M" | "S" | "T" | "r" | "t") {
                    (final_char, head)
                } else {
                    return None;
                };
                if !numbers
                    .bytes()
                    .all(|b| matches!(b, b'0'..=b'9' | b';' | b':'))
                {
                    return None;
                }
                let mut params = Vec::new();
                for part in numbers.split(';') {
                    let (main, sub) = part
                        .split_once(':')
                        .map_or((part, false), |(n, _)| (n, true));
                    params.push(if main.is_empty() {
                        0
                    } else {
                        main.parse().unwrap_or(i64::MAX)
                    });
                    if sub {
                        // TS inserts an array here, which matches no numeric mode.
                        params.push(-1);
                    }
                }
                Some(Event::Csi { key, params, raw })
            }
            _ => None,
        }
    }

    /// A hook sees all preceding text already committed. The caller writes
    /// the event's raw sequence separately if the hook does not consume it.
    pub fn write(
        &mut self,
        input: &str,
        mut emit: impl FnMut(Event<'_>) -> io::Result<()>,
    ) -> io::Result<()> {
        let mut output = String::new();
        let mut start = 0;
        for (i, ch) in input.char_indices() {
            let next = i + ch.len_utf8();
            if self.state == State::Text {
                let state = match ch {
                    ESC => State::Esc,
                    '\u{90}'..='\u{9f}' => State::introduce(ch),
                    _ => continue,
                };
                if state == State::Text {
                    continue;
                }
                output.push_str(&input[start..i]);
                self.state = state;
                self.append(ch, SEQUENCE_LIMIT);
                start = next;
                continue;
            }

            start = next;
            let mut string = !matches!(self.state, State::Csi | State::Esc);
            if (!string && ch == ESC) || (self.st_pending && ch != '\\') {
                // A non-ST escape cancels the original sequence. Replay the
                // pending ESC so the current char can introduce a new one.
                let replay = self.st_pending;
                if !self.oversized {
                    if replay {
                        self.sequence.pop();
                    }
                    output.push_str(&self.sequence);
                    output.push('\x18');
                }
                self.reset();
                self.state = State::Esc;
                self.append(ESC, SEQUENCE_LIMIT);
                if !replay {
                    continue;
                }
                if ch == ESC {
                    output.push_str("\x1b\x18");
                    continue;
                }
                string = false;
            }
            if !string && (ch < ' ' || ch == '\x7f') && !matches!(ch, '\x18' | '\x1a') {
                if ch != '\x7f' {
                    output.push(ch);
                }
                continue;
            }
            if self.state == State::Apc
                && ch == 'G'
                && matches!(self.sequence.as_str(), "\x1b_" | "\u{9f}")
            {
                self.kitty_limit = self.units + 1 + MAX_KITTY_APC_BODY;
            }
            let bell = ch == '\x07' && (self.state == State::Osc || self.kitty_limit != 0);
            let cancel = matches!(ch, '\x18' | '\x1a');
            let st = self.st_pending && ch == '\\';
            let terminator = st || ch == '\u{9c}' || bell;
            let limit = if self.kitty_limit == 0 {
                SEQUENCE_LIMIT
            } else if cancel || terminator || ch == ESC {
                // Kitty's bound excludes both bytes of a split ESC-ST.
                usize::MAX
            } else {
                self.kitty_limit
            };
            self.append(ch, limit);
            if cancel {
                if !self.oversized {
                    output.push_str(&self.sequence);
                }
                self.reset();
                continue;
            }
            if self.state == State::Esc && self.units == 2 && ch.is_ascii() {
                let intro = State::introduce(ch);
                if intro != State::Text {
                    self.state = intro;
                    continue;
                }
            }
            let end = match self.state {
                State::Esc => ('0'..='~').contains(&ch),
                State::Csi => ('@'..='~').contains(&ch),
                _ => terminator,
            };
            if end {
                let bytes = if st {
                    2
                } else if string {
                    ch.len_utf8()
                } else {
                    0
                };
                if let Some(event) = self.event(bytes) {
                    if !output.is_empty() {
                        emit(Event::Text(&output))?;
                        output.clear();
                    }
                    emit(event)?;
                } else {
                    output.push_str(&self.sequence);
                }
                self.reset();
            } else {
                self.st_pending = ch == ESC;
            }
        }
        if output.is_empty() {
            if start < input.len() {
                emit(Event::Text(&input[start..]))?;
            }
        } else {
            output.push_str(&input[start..]);
            emit(Event::Text(&output))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn events(parts: &[&str]) -> Vec<Value> {
        let mut scanner = Scanner::default();
        let mut result = Vec::new();
        for part in parts {
            scanner
                .write(part, |event| {
                    result.push(match event {
                        Event::Text(s) => json!(s),
                        Event::Esc { key, raw } => json!([key, raw]),
                        Event::Csi { key, params, raw } => json!([key, params, raw]),
                        Event::Apc { body, raw } => json!([body, raw]),
                    });
                    Ok(())
                })
                .unwrap();
        }
        assert_eq!(scanner.checkpoint(), None);
        result
    }

    #[test]
    fn only_server_hooks_split_writes() {
        let pass = "before\x1b[31m\x1b]0;title\x07\x1bP1$qhello\x1b\\\x1b(B\x1b[2$t\x1b[?3t";
        assert_eq!(
            events(&[&format!(
                "{pass}\x1bM\x1bc\u{9b}>q\x1b[?1;2:3::4;1049;hafter"
            )]),
            vec![
                json!(pass),
                json!(["M", "\x1bM"]),
                json!(["c", "\x1bc"]),
                json!([">q", [0], "\u{9b}>q"]),
                json!(["?h", [1, 2, -1, 1049, 0], "\x1b[?1;2:3::4;1049;h"]),
                json!("after"),
            ]
        );
        for key in [
            "J", "L", "M", "S", "T", "r", "t", "?J", "?r", "?h", "?l", ">q",
        ] {
            let seq = format!("\x1b[{key}");
            for i in 0..=seq.len() {
                assert_eq!(
                    events(&[&seq[..i], &seq[i..]]),
                    vec![json!([key, [0], seq])]
                );
            }
        }
    }

    #[test]
    fn c0_and_replayed_escapes_preserve_order() {
        for cancel in ['\x18', '\x1a'] {
            assert_eq!(
                events(&["x\x1b[?20\r", &format!("27{cancel}\x1b[?20\x072\x7f7h")]),
                vec![
                    json!("x\r"),
                    json!(format!("\x1b[?2027{cancel}\x07")),
                    json!(["?h", [2027], "\x1b[?2027h"]),
                ]
            );
        }
        assert_eq!(
            events(&["\x1b]0;title\x1b", "[18t"]),
            vec![json!("\x1b]0;title\x18"), json!(["t", [18], "\x1b[18t"])]
        );
        assert_eq!(
            events(&["\x1b[123\x1bc"]),
            vec![json!("\x1b[123\x18"), json!(["c", "\x1bc"])]
        );
    }

    #[test]
    fn apc_terminators_and_continuations() {
        for intro in ["\x1b_", "\u{9f}"] {
            let partial = format!("{intro}G😀\x1b");
            let mut scanner = Scanner::default();
            scanner
                .write(&partial, |_| panic!("premature emission"))
                .unwrap();
            assert_eq!(
                scanner.checkpoint(),
                Some(json!({
                    "state":"apc","sequence":partial,"oversized":false,"stPending":true,
                    "kittyLimit":MAX_KITTY_APC_BODY + intro.encode_utf16().count() + 1,
                }))
            );
            for end in ["\x07", "\u{9c}", "\x1b\\"] {
                let first = format!("{intro}G😀{end}");
                let second = format!("{intro}other\x07stuff\x1b\\");
                let stream = format!("{first}{second}");
                for (i, _) in stream.char_indices() {
                    assert_eq!(
                        events(&[&stream[..i], &stream[i..]]),
                        vec![json!(["G😀", first]), json!(["other\x07stuff", second])]
                    );
                }
            }
        }
    }

    #[test]
    fn kitty_budget_counts_utf16_body_only_and_discards_through_st() {
        let mut scanner = Scanner::default();
        let mut body = "x".repeat(MAX_KITTY_APC_BODY - 2);
        body.push('😀');
        for part in ["\x1b_G", &body, "\x1b"] {
            scanner
                .write(part, |_| panic!("premature emission"))
                .unwrap();
        }
        let mut count = 0;
        scanner
            .write("\\", |event| {
                let Event::Apc { body: payload, .. } = event else {
                    panic!()
                };
                assert_eq!(&payload[1..], body);
                count += 1;
                Ok(())
            })
            .unwrap();
        assert_eq!(count, 1);
        for part in ["\x1b_G", &body, "x", "\x1b"] {
            scanner
                .write(part, |_| panic!("oversized emission"))
                .unwrap();
        }
        assert_eq!(
            scanner.checkpoint(),
            Some(
                json!({"state":"apc","sequence":"","oversized":true,"stPending":true,"kittyLimit":MAX_KITTY_APC_BODY+3})
            )
        );
        let mut output = String::new();
        scanner
            .write("\\recovered", |event| {
                let Event::Text(s) = event else { panic!() };
                output.push_str(s);
                Ok(())
            })
            .unwrap();
        assert_eq!(output, "recovered");
        assert_eq!(scanner.checkpoint(), None);
    }
}
