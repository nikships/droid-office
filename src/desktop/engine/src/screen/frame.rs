//! Wire runs for the low-bandwidth worker preview. Preserve graphemes and
//! contextual shaping; only fixed-width, single-scalar clusters share stride.
use super::ghostty::grid::Cell;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;
use unicode_segmentation::UnicodeSegmentation;

const INVERSE: u32 = 2;
const INVISIBLE: u32 = 64;
const DECORATIONS: u32 = 16 | 32 | 128;
fn flags(f: u32) -> u32 {
    let reversed = if f & 32 != 0 { INVERSE } else { 0 };
    if f & 64 != 0 {
        return INVISIBLE | reversed;
    }
    f & 1 | reversed | (f & 6) << 1 | (f & 8) << 2 | (f & 128) >> 3 | (f & 256) >> 1
}

#[derive(Default)]
struct Runs {
    runs: Vec<Value>,
    text: String,
    widths: Vec<u32>,
    style: (i32, i32, u32),
}
impl Runs {
    fn push(&mut self, raw: &str, width: u32, style: (i32, i32, u32)) {
        let concealed = style.2 & INVISIBLE != 0;
        let complex = !concealed && (width != 1 || raw.len() != 1 || !raw.is_ascii());
        if !self.text.is_empty() && (self.style != style || complex == self.widths.is_empty()) {
            self.flush();
        }
        self.style = style;
        if complex {
            self.widths.push(width);
            self.widths.resize(self.text.len() + raw.len(), 0);
        }
        if concealed {
            self.text.extend(std::iter::repeat_n(' ', width as usize));
        } else {
            self.text.push_str(raw);
        }
    }
    fn flush(&mut self) {
        if self.text.is_empty() {
            return;
        }
        let (fg, bg, f) = self.style;
        if self.widths.is_empty() {
            self.runs.push(json!([self.text, fg, bg, f]));
        } else {
            static SCRIPT: LazyLock<Regex> = LazyLock::new(|| {
                Regex::new(r"[\p{Arabic}\p{Hebrew}\p{Syriac}\p{Thaana}\p{Nko}\p{Mandaic}\p{Adlam}\p{Mongolian}]").unwrap()
            });
            let mut batch = String::new();
            let mut total = 0;
            let mut stride = None;
            let mut word = false;
            let emit = |runs: &mut Vec<Value>, s: &mut String, n: u32, step: Option<u32>| {
                if s.is_empty() {
                    return;
                }
                if let Some(k) = step
                    && n > k
                {
                    runs.push(json!([s, fg, bg, f, n, k]));
                } else {
                    runs.push(json!([s, fg, bg, f, n]));
                }
                s.clear();
            };
            for (index, segment) in self.text.grapheme_indices(true) {
                let cols = self.widths[index..index + segment.len()]
                    .iter()
                    .sum::<u32>();
                let contextual = SCRIPT.is_match(segment);
                let next = (!contextual
                    && cols > 0
                    && self.widths[index] == cols
                    && segment.chars().count() == 1
                    && !segment.trim().is_empty())
                .then_some(cols);
                if !(contextual && word || next.is_some() && next == stride) {
                    emit(&mut self.runs, &mut batch, total, stride);
                    total = 0;
                }
                batch.push_str(segment);
                total += cols;
                stride = next;
                word = contextual;
            }
            emit(&mut self.runs, &mut batch, total, stride);
            self.widths.clear();
        }
        self.text.clear();
    }
    fn finish(mut self) -> Value {
        self.flush();
        while let Some(last) = self.runs.last_mut() {
            if last[2] != -1
                || last[3].as_u64().unwrap_or_default() as u32 & (INVERSE | DECORATIONS) != 0
            {
                break;
            }
            let text = last[0].as_str().unwrap_or_default().trim_end();
            if !text.is_empty() {
                if last.get(4).is_none() {
                    last[0] = json!(text);
                }
                break;
            }
            self.runs.pop();
        }
        Value::Array(self.runs)
    }
}
struct Ink<'a> {
    x: usize,
    width: u32,
    glyph: &'a str,
    style: (i32, i32, u32),
    placeholder: Option<i32>,
}
impl Ink<'_> {
    fn visible(&self) -> bool {
        self.style.2 & INVISIBLE == 0 && !self.glyph.trim().is_empty()
    }
    fn painted(&self) -> bool {
        self.style.2 & (INVERSE | DECORATIONS) != 0
            || self.style.2 & INVISIBLE != 0 && self.style.1 != -1
    }
}
pub(super) fn runs(cells: &[Cell]) -> Value {
    let mut out = Runs::default();
    let mut glyphs = vec![[0; 4]; cells.len()];
    let mut row = Vec::with_capacity(cells.len());
    let mut first = usize::MAX;
    let mut last = 0;
    for (x, (cell, buf)) in cells.iter().zip(&mut glyphs).enumerate() {
        if cell.width == 0 || cell.spacer_head {
            continue;
        }
        let (fg, bg, bits) = cell.packed();
        let f = flags(bits);
        let glyph = cell
            .chars
            .as_deref()
            .unwrap_or_else(|| char::from_u32(cell.code).unwrap_or(' ').encode_utf8(buf));
        let mut ink = Ink {
            x,
            width: cell.width,
            glyph,
            style: (fg, bg, f),
            placeholder: None,
        };
        if glyph.starts_with('\u{10eeee}') {
            if bg != -1 && f & INVERSE == 0 {
                ink.placeholder = Some(bg);
            }
            ink.style = (-1, -1, 0);
            ink.glyph = " ";
            first = first.min(x);
        }
        if ink.visible() {
            last = x + ink.width as usize;
        }
        row.push(ink);
    }
    if first != usize::MAX {
        for i in 0..row.len() {
            if let Some(bg) = row[i].placeholder {
                for left in row[..i].iter_mut().rev() {
                    if left.visible() || left.painted() || left.style.1 != bg {
                        break;
                    }
                    left.style.1 = -1;
                }
            }
        }
        for cell in &mut row {
            if cell.x >= first.max(last) && !cell.painted() {
                cell.style.1 = -1;
            }
        }
    }
    for cell in row {
        out.push(cell.glyph, cell.width, cell.style);
    }
    out.finish()
}
