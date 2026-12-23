//! The detached terminal owns a complete Ghostty state, including unfinished
//! escape sequences and the Kitty resources held outside the WASM module.
//! Keep the checkpoint wire shape in sync with src/server/screen.ts.
use super::{
    ghostty::Ghostty,
    kitty::{Effect, Kitty},
    scanner::{Event, Scanner},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::io;

const CELL_W: u32 = 18;
const CELL_H: u32 = 36;
const MAX_ANCHORS: usize = 60;

pub struct Screen {
    scanner: Scanner,
    display: Display,
}

struct Display {
    core: Ghostty,
    cols: u16,
    rows: u16,
    kitty: Kitty,
    placements: Vec<Placement>,
    saved_history: Option<u32>,
    returning: bool,
    region: bool,
    horizontal_margins: bool,
}

struct Placement {
    anchor: Anchor,
    fields: Value,
}

// Ghostty tracked positions follow scrollback and reflow. On entering the
// alternate screen the primary positions are frozen until a matching return.
enum Anchor {
    Live(u32),
    Saved(u32),
}

impl Screen {
    pub fn new(cols: u16, rows: u16, prelude: Option<&str>) -> io::Result<Self> {
        let mut screen = Self {
            scanner: Scanner::default(),
            display: Display {
                core: Ghostty::new(cols, rows)?,
                cols,
                rows,
                kitty: Kitty::default(),
                placements: Vec::new(),
                saved_history: None,
                returning: false,
                region: false,
                horizontal_margins: false,
            },
        };
        // Historical data should not answer terminal queries in the new shell.
        if let Some(data) = prelude {
            screen.write(data)?;
        }
        Ok(screen)
    }

    pub(super) fn core(&mut self) -> &mut Ghostty {
        &mut self.display.core
    }

    pub(super) fn restore(snapshot: &Value, limit: u32) -> io::Result<Self> {
        if snapshot["format"] != "ghostty-v1" {
            return Err(io::Error::other("Unsupported terminal checkpoint format"));
        }
        let dim = |k: &str| {
            snapshot[k]
                .as_u64()
                .and_then(|n| u16::try_from(n).ok())
                .filter(|n| *n != 0)
                .ok_or_else(|| io::Error::other("Invalid checkpoint dimensions"))
        };
        let (cols, rows) = (dim("cols")?, dim("rows")?);
        let data = STANDARD
            .decode(snapshot["data"].as_str().unwrap_or_default())
            .map_err(io::Error::other)?;
        let mut screen = Self::new(cols, rows, None)?;
        let d = &mut screen.display;
        d.core.restore(&data, limit, true)?;
        screen.scanner.restore(&snapshot["continuation"])?;
        if let Some(raw) = snapshot["graphics"].as_str()
            && let Ok(v) = serde_json::from_str::<Value>(raw)
        {
            d.kitty.restore(&v["store"]);
            d.region = v["region"] == true;
            d.horizontal_margins = v["horizontalMargins"] == true;
            let alt = d.core.alt()?;
            if alt {
                d.saved_history = v["normalHistory"]
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok());
            }
            if let Some(placements) = v["placements"].as_array() {
                for p in placements.iter().take(MAX_ANCHORS) {
                    let Some(row) = p["row"].as_u64().and_then(|n| u32::try_from(n).ok()) else {
                        continue;
                    };
                    if !p["imageId"].as_i64().is_some_and(|i| d.kitty.contains(i)) {
                        continue;
                    }
                    let anchor = if alt {
                        if d.saved_history.is_none() {
                            continue;
                        }
                        Anchor::Saved(row)
                    } else if let Some(handle) = d.core.track(row)? {
                        Anchor::Live(handle)
                    } else {
                        continue;
                    };
                    d.placements.push(Placement {
                        anchor,
                        fields: p.clone(),
                    });
                }
            }
        }
        Ok(screen)
    }
    pub(super) fn graphics(&mut self) -> io::Result<Option<String>> {
        self.display.prune()?;
        self.display.graphics()
    }

    pub fn write(&mut self, input: &str) -> io::Result<String> {
        let mut reply = String::new();
        let display = &mut self.display;
        self.scanner.write(input, |event| match event {
            Event::Text(text) => display.native(text, &mut reply),
            Event::Apc { body, raw } => match body.strip_prefix('G') {
                Some(body) => display.graphic(body, &mut reply),
                None => display.native(raw, &mut reply),
            },
            Event::Esc { key, raw } => {
                match key {
                    "c" => {
                        display.kitty.reset();
                        display.discard_saved();
                        display.clear(|_| true)?;
                        display.region = false;
                        display.horizontal_margins = false;
                    }
                    "M" if display.core.cursor()?.0 == 0 => display.drop_live(0)?,
                    _ => (),
                }
                display.native(raw, &mut reply)
            }
            Event::Csi { key, params, raw } => {
                if !display.csi(key, &params, &mut reply)? {
                    display.native(raw, &mut reply)?;
                }
                Ok(())
            }
        })?;
        Ok(reply)
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> io::Result<String> {
        let display = &mut self.display;
        if (cols, rows) == (display.cols, display.rows) {
            return Ok(String::new());
        }
        display.discard_saved();
        display.prune()?;
        let reply = display.core.resize(cols, rows)?;
        display.cols = cols;
        display.rows = rows;
        Ok(reply)
    }

    pub fn checkpoint(&mut self) -> io::Result<Value> {
        let display = &mut self.display;
        display.prune()?;
        let bytes = display.core.checkpoint()?;
        let mut snapshot = json!({"format":"ghostty-v1","data":STANDARD.encode(bytes)});
        if let Some(graphics) = display.graphics()? {
            snapshot["graphics"] = graphics.into();
        }
        if let Some(continuation) = self.scanner.checkpoint() {
            snapshot["continuation"] = continuation;
        }
        snapshot["cols"] = display.cols.into();
        snapshot["rows"] = display.rows.into();
        Ok(json!({"title":display.core.title()?, "snapshot":snapshot}))
    }
}

impl Display {
    fn clear(&mut self, matches: impl Fn(&Value) -> bool) -> io::Result<()> {
        for index in (0..self.placements.len()).rev() {
            if matches(&self.placements[index].fields) {
                self.remove(index)?;
            }
        }
        Ok(())
    }

    fn remove(&mut self, index: usize) -> io::Result<()> {
        if let Anchor::Live(id) = self.placements.remove(index).anchor {
            self.core.release(id)?;
        }
        if self.placements.is_empty() {
            self.saved_history = None;
        }
        Ok(())
    }

    fn drop_live(&mut self, start: u32) -> io::Result<()> {
        if self.saved_history.is_some() || self.placements.is_empty() {
            return Ok(());
        }
        let first = self.core.history()? + start;
        for index in (0..self.placements.len()).rev() {
            if let Anchor::Live(id) = self.placements[index].anchor
                && self.core.resolve(id)?.is_none_or(|line| line >= first)
            {
                self.remove(index)?;
            }
        }
        Ok(())
    }

    fn prune(&mut self) -> io::Result<()> {
        if !self.placements.is_empty() && !self.core.alt()? {
            for index in (0..self.placements.len()).rev() {
                if let Anchor::Live(id) = self.placements[index].anchor
                    && self.core.resolve(id)?.is_none()
                {
                    self.remove(index)?;
                }
            }
        }
        Ok(())
    }

    fn discard_saved(&mut self) {
        self.placements
            .retain(|p| matches!(p.anchor, Anchor::Live(_)));
        self.saved_history = None;
        self.returning = false;
    }

    fn save(&mut self) -> io::Result<()> {
        self.prune()?;
        let history = self.core.history()?;
        for p in &mut self.placements {
            if let Anchor::Live(id) = p.anchor {
                let Some(line) = self.core.resolve(id)? else {
                    continue;
                };
                self.core.release(id)?;
                p.anchor = Anchor::Saved(line);
            }
        }
        self.saved_history = (!self.placements.is_empty()).then_some(history);
        Ok(())
    }

    fn native(&mut self, chunk: &str, reply: &mut String) -> io::Result<()> {
        reply.push_str(&self.core.write(chunk)?);
        if let Some(history) = self.saved_history
            && !self.core.alt()?
        {
            if !self.returning || self.core.history()? != history {
                self.discard_saved();
                return Ok(());
            }
            self.returning = false;
            self.saved_history = None;
            for index in (0..self.placements.len()).rev() {
                if let Anchor::Saved(line) = self.placements[index].anchor {
                    if (line < history || (!self.region && !self.horizontal_margins))
                        && let Some(id) = self.core.track(line)?
                    {
                        self.placements[index].anchor = Anchor::Live(id);
                    } else {
                        self.remove(index)?;
                    }
                }
            }
        }
        Ok(())
    }

    fn csi(&mut self, key: &str, params: &[i64], reply: &mut String) -> io::Result<bool> {
        let first = params.first().copied().unwrap_or(0);
        match key {
            "t" => {
                let (cols, rows) = (u32::from(self.cols), u32::from(self.rows));
                match first {
                    16 => reply.push_str(&format!("\x1b[6;{CELL_H};{CELL_W}t")),
                    14 => reply.push_str(&format!("\x1b[4;{};{}t", rows * CELL_H, cols * CELL_W)),
                    18 => reply.push_str(&format!("\x1b[8;{rows};{cols}t")),
                    _ => return Ok(false),
                }
                return Ok(true);
            }
            ">q" if first == 0 => {
                reply.push_str("\x1bP>|droid-office(1.0)\x1b\\");
                return Ok(true);
            }
            "L" | "M" if !self.placements.is_empty() => {
                let row = self.core.cursor()?.0;
                self.drop_live(row)?;
            }
            "S" | "T" => self.drop_live(0)?,
            "J" | "?J" if !self.placements.is_empty() && self.saved_history.is_none() => {
                let history = self.core.history()?;
                let (row, col) = self.core.cursor()?;
                let erased = row + u32::from(col + 1 != u32::from(self.cols));
                for index in (0..self.placements.len()).rev() {
                    if let Anchor::Live(id) = self.placements[index].anchor
                        && let Some(line) = self
                            .core
                            .resolve(id)?
                            .and_then(|line| line.checked_sub(history))
                        && (first == 2
                            || (first == 0 && line >= erased)
                            || (first == 1 && line < row))
                    {
                        self.remove(index)?;
                    }
                }
            }
            "r" => {
                let bottom = params.get(1).copied().unwrap_or(0);
                self.region = first > 1 || (bottom > 0 && bottom != i64::from(self.rows));
                if self.region {
                    self.drop_live(0)?;
                }
            }
            "?r" if params.iter().any(|p| matches!(p, 3 | 47 | 1047 | 1049)) => {
                self.discard_saved()
            }
            "?h" | "?l" => {
                let enable = key == "?h";
                if params.contains(&3) {
                    self.discard_saved();
                }
                if params.iter().any(|p| matches!(p, 47 | 1047 | 1049))
                    && !self.placements.is_empty()
                {
                    if enable
                        && self.saved_history.is_none()
                        && !params.contains(&3)
                        && !self.core.alt()?
                    {
                        self.save()?;
                    } else if !enable && self.core.alt()? {
                        self.returning = true;
                    }
                }
                if params.contains(&69) && self.horizontal_margins != enable {
                    self.horizontal_margins = enable;
                    self.drop_live(0)?;
                }
            }
            _ => (),
        }
        Ok(false)
    }

    fn graphic(&mut self, body: &str, reply: &mut String) -> io::Result<()> {
        let (response, effect) = self.kitty.process(body);
        reply.push_str(&response);
        let (width, height, request) = match effect {
            Effect::None => return Ok(()),
            Effect::Delete {
                selector,
                image_id,
                placement_id,
            } => {
                return self.clear(|fields| {
                    selector.eq_ignore_ascii_case("a")
                        || (image_id.is_some()
                            && fields["imageId"].as_i64() == image_id
                            && (placement_id.unwrap_or(0) == 0
                                || fields["placementId"].as_i64() == placement_id))
                });
            }
            Effect::Place {
                width,
                height,
                request,
            } => (width, height, request),
        };
        if request["unicode"] == true {
            return Ok(());
        }
        self.prune()?;
        let dimension = |key: &str, pixels: u32, cell: u32, fallback: i64| {
            request[key]
                .as_i64()
                .unwrap_or_else(|| {
                    if pixels > 0 {
                        i64::from(pixels.div_ceil(cell))
                    } else {
                        fallback
                    }
                })
                .max(1)
        };
        let cols = dimension("cols", width, CELL_W, 10);
        let rows = dimension("rows", height, CELL_H, 5);
        if request["placementId"].as_i64().is_some_and(|p| p > 0) {
            self.clear(|fields| {
                fields["imageId"] == request["imageId"]
                    && fields["placementId"] == request["placementId"]
            })?;
        }
        let (row, col) = self.core.cursor()?;
        if !self.region
            && !self.horizontal_margins
            && !self.core.alt()?
            && self.placements.len() < MAX_ANCHORS
        {
            let line = self.core.history()? + row;
            if let Some(id) = self.core.track(line)? {
                let mut fields = json!({"imageId":request["imageId"],"placementId":request["placementId"],"row":line,"col":col,"cols":cols,"rows":rows,"z":request["z"]});
                for key in ["srcX", "srcY", "srcW", "srcH", "offsetX", "offsetY"] {
                    if let Some(v) = request.get(key) {
                        fields[key] = v.clone();
                    }
                }
                self.placements.push(Placement {
                    anchor: Anchor::Live(id),
                    fields,
                });
            }
        }
        if request["noCursorMove"] != true {
            // Never allocate an escape-provided number of bytes. Enough
            // newlines to displace all retained history has the same effect.
            let down = (rows - 1).min(i64::from(self.rows) + 3000) as usize;
            let target = cols
                .saturating_add(i64::from(col) + 1)
                .min(i64::from(self.cols));
            self.native(&format!("{}\x1b[{target}G", "\n".repeat(down)), reply)?;
        }
        Ok(())
    }

    fn graphics(&mut self) -> io::Result<Option<String>> {
        let mut placements = Vec::new();
        for p in &self.placements {
            if !p.fields["imageId"]
                .as_i64()
                .is_some_and(|id| self.kitty.contains(id))
            {
                continue;
            }
            let row = match p.anchor {
                Anchor::Live(id) => self.core.resolve(id)?,
                Anchor::Saved(line) => Some(line),
            };
            if let Some(line) = row {
                let mut fields = p.fields.clone();
                fields["row"] = line.into();
                placements.push(fields);
            }
        }
        let mut cp = json!({});
        if let Some(store) = self.kitty.checkpoint() {
            cp["store"] = store;
        } else if placements.is_empty() && !self.region && !self.horizontal_margins {
            return Ok(None);
        }
        let saved = (!placements.is_empty())
            .then_some(self.saved_history)
            .flatten();
        cp["placements"] = Value::Array(placements);
        if let Some(history) = saved {
            cp["normalHistory"] = history.into();
        }
        if self.region {
            cp["region"] = true.into();
        }
        if self.horizontal_margins {
            cp["horizontalMargins"] = true.into();
        }
        Ok(Some(cp.to_string()))
    }
}

// Exercise the exact binary in a signed bundle from a fixed stream of
// terminal operations. No shell, worker environment or socket is involved.
pub fn verify() -> io::Result<()> {
    use std::io::BufRead;
    #[derive(serde::Deserialize)]
    #[serde(tag = "t", rename_all = "lowercase")]
    enum Op {
        Open {
            cols: u16,
            rows: u16,
            prelude: Option<String>,
        },
        Data {
            data: String,
        },
        Resize {
            cols: u16,
            rows: u16,
        },
        Checkpoint,
        Close,
    }
    let mut screen = None;
    for line in io::stdin().lock().lines() {
        let op = serde_json::from_str::<Op>(&line?)?;
        let mut response = json!({});
        let mut reply = String::new();
        match op {
            Op::Open {
                cols,
                rows,
                prelude,
            } => {
                if cols == 0 || rows == 0 || usize::from(cols) * usize::from(rows) > 1_000_000 {
                    return Err(io::Error::other("invalid terminal size"));
                }
                screen = Some(Screen::new(cols, rows, prelude.as_deref())?);
            }
            Op::Close => screen = None,
            op => {
                let term = screen
                    .as_mut()
                    .ok_or_else(|| io::Error::other("missing terminal"))?;
                match op {
                    Op::Data { data } => reply = term.write(&data)?,
                    Op::Resize { cols, rows } => reply = term.resize(cols, rows)?,
                    Op::Checkpoint => response = term.checkpoint()?,
                    _ => unreachable!(),
                }
            }
        }
        response["reply"] = reply.into();
        println!("{response}");
    }
    Ok(())
}
