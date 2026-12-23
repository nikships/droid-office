//! Ghostty 1.0.2 wasm32 row ABI. Fetch viewport rows as contiguous cell
//! slices; only styled cells, graphemes and links need extra ABI calls.
use super::*;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;

#[derive(Default)]
pub(crate) struct Grid {
    iter: u32,
    pub rows: Vec<Row>,
    pub cursor: Value,
    pub fresh: bool,
    palette: Vec<u32>,
    overrides: Vec<bool>,
}
pub(crate) struct Row {
    id: [u8; 16],
    pub cells: Vec<Cell>,
    pub meta: Value,
    pub runs: Value,
    pub key: String,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct Style {
    fg: u32,
    bg: u32,
    flags: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    fg_rgb: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bg_rgb: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    underline_color_index: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    underline_rgb: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    underline_style: Option<&'static str>,
}
impl Default for Style {
    fn default() -> Self {
        Self {
            fg: 256,
            bg: 256,
            flags: 0,
            fg_rgb: None,
            bg_rgb: None,
            underline_color_index: None,
            underline_rgb: None,
            underline_style: None,
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Cell {
    #[serde(rename = "char")]
    pub code: u32,
    pub width: u32,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub spacer_head: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    overline: bool,
    #[serde(flatten)]
    style: Style,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chars: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    link_uri: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    link_key: Option<String>,
}
impl Cell {
    pub fn packed(&self) -> (i32, i32, u32) {
        fn color(index: u32, rgb: Option<u32>) -> i32 {
            if index < 256 {
                index as i32
            } else {
                rgb.map_or(-1, |c| (c | 0x1000000) as i32)
            }
        }
        let s = self.style;
        (color(s.fg, s.fg_rgb), color(s.bg, s.bg_rgb), s.flags)
    }
}
fn rgb(data: &[u8]) -> u32 {
    u32::from_be_bytes([0, data[0], data[1], data[2]])
}
impl Grid {
    fn color(&self, data: &[u8]) -> (u32, Option<u32>) {
        match data[0] {
            1 => {
                let idx = data[1] as usize;
                (idx as u32, self.overrides[idx].then_some(self.palette[idx]))
            }
            2 => (256, Some(rgb(&data[1..]))),
            _ => (256, None),
        }
    }
    fn style(&self, bytes: &[u8]) -> Style {
        let (fg, fg_rgb) = self.color(bytes);
        let (bg, bg_rgb) = self.color(&bytes[4..]);
        let ul = (bytes[13] & 7) as usize;
        let attr = bytes[12] as u32;
        let flags = attr & 1
            | (attr & 2) << 1
            | (attr & 4) >> 1
            | (attr & 248) << 1
            | if ul > 0 { 8 } else { 0 };
        let underline_color_index = (bytes[8] == 1).then_some(bytes[9]);
        let underline_rgb = if let Some(i) = underline_color_index {
            Some(self.palette[i as usize])
        } else {
            self.color(&bytes[8..]).1
        };
        let underline_style = ["none", "single", "double", "curly", "dotted", "dashed"]
            .get(ul)
            .copied()
            .filter(|s| *s != "none");
        Style {
            fg,
            bg,
            fg_rgb,
            bg_rgb,
            underline_style,
            underline_color_index,
            underline_rgb,
            flags,
        }
    }
    fn update_palette(&mut self, g: &mut Ghostty) -> io::Result<()> {
        g.ok("ghostty_terminal_get", (g.term, 21u32, g.scratch))?;
        g.ok("ghostty_terminal_get", (g.term, 25u32, g.scratch + 768))?;
        let mut changed = self.palette.is_empty();
        self.palette.resize(256, 0);
        self.overrides.resize(256, false);
        let bytes = g.bytes(g.scratch, 1536)?;
        for i in 0..256 {
            let value = rgb(&bytes[i * 3..]);
            let custom = value != rgb(&bytes[768 + i * 3..]);
            changed |= self.palette[i] != value || self.overrides[i] != custom;
            self.palette[i] = value;
            self.overrides[i] = custom;
        }
        if changed {
            self.rows.clear();
        }
        Ok(())
    }
    pub fn update(&mut self, g: &mut Ghostty) -> io::Result<()> {
        if self.fresh {
            return Ok(());
        }
        if self.iter == 0 {
            g.ok("ghostty_render_state_row_iterator_new", (0, g.scratch))?;
            self.iter = g.word(0)?;
        }
        self.update_palette(g)?;
        self.cursor = g.position()?;
        g.put(0, &self.iter.to_le_bytes())?;
        g.ok("ghostty_render_state_get", (g.render, 4, g.scratch))?;
        let mut old = self
            .rows
            .drain(..)
            .map(|r| (r.id, r))
            .collect::<HashMap<_, _>>();
        while g.call::<_, u32>("ghostty_render_state_row_iterator_next", self.iter)? != 0 {
            g.ok("ghostty_render_state_row_get", (self.iter, 7, g.scratch))?;
            let id: [u8; 16] = g.bytes(g.scratch, 16)?.try_into().map_err(|_| bounds())?;
            g.ok("ghostty_render_state_row_get", (self.iter, 1, g.scratch))?;
            if g.word(0)? & 255 == 0
                && let Some(row) = old.remove(&id)
            {
                self.rows.push(row);
                continue;
            }
            g.ok("ghostty_render_state_row_get", (self.iter, 5, g.scratch))?;
            let n = g.word(4)?.min(g.store.data().cols as u32);
            let raw = g.bytes(g.word(0)?, n * 8)?.to_vec();
            let (cells, meta) = self.read(g, 0, self.rows.len() as u32, Some(&raw))?;
            let runs = crate::screen::frame::runs(&cells);
            let key = runs.to_string();
            self.rows.push(Row {
                id,
                cells,
                meta,
                runs,
                key,
            });
        }
        g.ok("ghostty_render_state_clean", g.render)?;
        self.fresh = true;
        Ok(())
    }
    pub fn history(&mut self, g: &mut Ghostty, off: u32) -> io::Result<Value> {
        let physical = g.physical()?;
        if off >= physical.min(g.limit) {
            return Ok(Value::Null);
        }
        if self.palette.is_empty() || !self.fresh {
            self.update_palette(g)?;
        }
        let (cells, meta) = self.read(g, 3, physical - 1 - off, None)?;
        Ok(json!({"cells":cells,"meta":meta}))
    }
    fn read(
        &self,
        g: &mut Ghostty,
        tag: u32,
        y: u32,
        raw: Option<&[u8]>,
    ) -> io::Result<(Vec<Cell>, Value)> {
        let cols = g.store.data().cols as usize;
        let r = g.scratch + 32;
        g.put(0, &[0; 24])?;
        g.put(0, &tag.to_le_bytes())?;
        g.put(12, &y.to_le_bytes())?;
        if g.call::<_, i32>("ghostty_terminal_grid_ref", (g.term, g.scratch, r))? != 0 {
            return Ok((vec![], Value::Null));
        }
        g.ok("ghostty_grid_ref_row", (r, g.scratch + 48))?;
        let row = g.word(48)? as u64 | (g.word(52)? as u64) << 32;
        g.ok("ghostty_row_get", (row, 1, g.scratch + 56))?;
        g.ok("ghostty_row_get", (row, 2, g.scratch + 57))?;
        let meta = g.word(56)?;
        let mut styles = HashMap::<u16, Style>::new();
        let mut cells = Vec::with_capacity(cols);
        for x in 0..cols {
            let point = |g: &mut Ghostty| g.put(36, &(x as u16).to_le_bytes());
            let bits = if let Some(bytes) = raw {
                let Some(data) = bytes.get(x * 8..x * 8 + 8) else {
                    break;
                };
                u64::from_le_bytes(data.try_into().unwrap())
            } else {
                point(g)?;
                g.ok("ghostty_grid_ref_cell", (r, g.scratch + 48))?;
                g.word(48)? as u64 | (g.word(52)? as u64) << 32
            };
            let tag = bits & 3;
            let p = (bits >> 2) as u32 & 0xffffff;
            let style_id = (bits >> 26) as u16;
            let wide = (bits >> 42) & 3;
            let link = bits & (1 << 45) != 0;
            let mut style = if style_id == 0 {
                Style::default()
            } else if let Some(s) = styles.get(&style_id) {
                *s
            } else {
                point(g)?;
                g.ok("ghostty_grid_ref_style", (r, g.scratch + 64))?;
                let s = self.style(g.bytes(g.scratch + 64, 14)?);
                styles.insert(style_id, s);
                s
            };
            if tag == 2 {
                (style.bg, style.bg_rgb) = self.color(&[1, p as u8]);
            }
            if tag == 3 {
                style.bg = 256;
                style.bg_rgb = Some(rgb(&p.to_le_bytes()));
            }
            let code = if tag < 2 { p & 0x1fffff } else { 0 };
            if tag == 1 || link {
                point(g)?;
            }
            let link_uri = if link { g.extra(r, false)? } else { None };
            cells.push(Cell {
                code: if code == 0 { 32 } else { code },
                width: match wide {
                    1 => 2,
                    2 => 0,
                    _ => 1,
                },
                spacer_head: wide == 3,
                style,
                chars: if tag == 1 { g.extra(r, true)? } else { None },
                link_key: link_uri.as_ref().map(|s| format!("u\0{s}")),
                link_uri,
                overline: style.flags & 256 != 0,
            });
        }
        Ok((
            cells,
            json!({"wrapsToNext":meta&255!=0,"continuesPrevious":meta&0xff00!=0}),
        ))
    }
}
impl Ghostty {
    fn extra(&mut self, r: u32, grapheme: bool) -> io::Result<Option<String>> {
        let (name, size, cap) = if grapheme {
            ("ghostty_grid_ref_graphemes", 4, 64u32)
        } else {
            ("ghostty_grid_ref_hyperlink_uri", 1, 512u32)
        };
        let mut ptr = self.scratch + 128;
        let rc = self.call::<_, i32>(name, (r, ptr, cap, self.scratch + 112))?;
        let n = self.word(112)?;
        if n == 0 || n > 1 << 24 {
            return Ok(None);
        }
        if rc == -3 {
            ptr = self.alloc(n * size)?;
            self.ok(name, (r, ptr, n, self.scratch + 112))?;
        } else if rc != 0 {
            return Ok(None);
        }
        let bytes = self.bytes(ptr, n * size)?;
        let s = if grapheme {
            bytes
                .as_chunks::<4>()
                .0
                .iter()
                .filter_map(|b| char::from_u32(u32::from_le_bytes(*b)))
                .collect()
        } else {
            String::from_utf8_lossy(bytes).into_owned()
        };
        if rc == -3 {
            self.call::<_, ()>("ghostty_wasm_free", (ptr, n * size))?;
        }
        Ok(Some(s))
    }
    pub(crate) fn position(&mut self) -> io::Result<Value> {
        let (row, col) = self.cursor()?;
        let data = self.bytes(self.scratch, 20)?;
        Ok(
            json!({"row":row,"col":col,"visible":data[4]!=0&&data[11]!=0,"shape":match data[16]{2=>"underline",0=>"bar",_=>"block"},"blinking":data[12]!=0}),
        )
    }
    pub(crate) fn mode(&mut self, mode: u32) -> io::Result<bool> {
        self.put(0, &(mode & 0xffff).to_le_bytes())?;
        let rc = self.call::<_, i32>(
            "ghostty_terminal_get",
            (self.term, Data::Mode as u32, self.scratch),
        )?;
        Ok(rc == 0 && self.word(0)? & 0xff0000 != 0)
    }
    pub(crate) fn limit(&mut self, n: u32) -> io::Result<()> {
        if self.limit != n {
            self.limit = n;
            self.scrollback()?;
        }
        Ok(())
    }
    // Decode into a fresh instance. On any validation failure the original
    // terminal, its tracked anchors and its unfinished scanner stay intact.
    pub(crate) fn restore(&mut self, data: &[u8], limit: u32, retain: bool) -> io::Result<()> {
        let len = u32::try_from(data.len()).map_err(io::Error::other)?;
        let ptr = self.alloc(len)?;
        self.memory
            .write(&mut self.store, ptr as usize, data)
            .map_err(io::Error::other)?;
        self.ok(
            "ghostty_snapshot_decoder_new_buf",
            (0, self.scratch, ptr, len),
        )?;
        let decoder = self.word(0)?;
        for (key, value) in [(1u32, 1024u32 * 1024), (2, u32::from(retain))] {
            self.put(0, &value.to_le_bytes())?;
            self.ok("ghostty_snapshot_decoder_set", (decoder, key, self.scratch))?;
        }
        self.ok("ghostty_snapshot_decoder_decode", (decoder, self.scratch))?;
        let term = self.word(0)?;
        self.call::<_, ()>("ghostty_snapshot_decoder_free", decoder)?;
        self.call::<_, ()>("ghostty_wasm_free", (ptr, len))?;
        for (key, want) in [(1, self.store.data().cols), (2, self.store.data().rows)] {
            self.ok("ghostty_terminal_get", (term, key, self.scratch))?;
            if self.word(0)? as u16 != want {
                return Err(io::Error::other("Checkpoint dimensions do not match"));
            }
        }
        self.call::<_, ()>("ghostty_terminal_free", self.term)?;
        self.term = term;
        self.limit = limit;
        self.configure()?;
        self.store.data_mut().title_changed = true;
        self.poll_title()?;
        Ok(())
    }
}
