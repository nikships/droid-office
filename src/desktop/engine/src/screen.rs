//! One Ghostty implementation serves both the independent PTY supervisor and
//! the office preview reader. Neither uses the browser JavaScript runtime.
#[path = "../../src/pty/checkpoint.rs"]
pub mod checkpoint;
mod frame;
#[path = "../../src/pty/ghostty.rs"]
mod ghostty;
#[path = "../../src/pty/kitty.rs"]
mod kitty;
#[path = "../../src/pty/scanner.rs"]
mod scanner;

use ghostty::{Ghostty, grid::Grid};
use serde_json::{Value, json};
use std::io;
pub struct Screen {
    terminal: checkpoint::Screen,
    grid: Grid,
    primary: Option<(Ghostty, Grid)>,
    cols: u16,
    rows: u16,
    limit: u32,
}
fn dimensions(p: &Value) -> io::Result<(u16, u16)> {
    let dim = |k: &str| {
        p[k].as_u64()
            .and_then(|n| u16::try_from(n).ok())
            .filter(|n| *n != 0)
            .ok_or_else(|| io::Error::other("Invalid terminal dimensions"))
    };
    Ok((dim("cols")?, dim("rows")?))
}
impl Screen {
    pub fn new(init: Value) -> Result<Self, String> {
        let (cols, rows) = dimensions(&init).map_err(|e| e.to_string())?;
        let limit = init["scrollback"]
            .as_u64()
            .unwrap_or(3000)
            .min(u32::MAX as u64) as u32;
        let mut terminal = checkpoint::Screen::new(cols, rows, None).map_err(|e| e.to_string())?;
        terminal.core().limit(limit).map_err(|e| e.to_string())?;
        Ok(Self {
            terminal,
            grid: Grid::default(),
            primary: None,
            cols,
            rows,
            limit,
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        self.inner(action, p).map_err(|e| e.to_string())
    }
    fn inner(&mut self, action: &str, p: Value) -> io::Result<Value> {
        let n = p.as_u64().unwrap_or_default() as u32;
        let reply = match action {
            "write" => self.terminal.write(p.as_str().unwrap_or_default())?,
            "resize" => {
                let (cols, rows) = dimensions(&p)?;
                let reply = self.terminal.resize(cols, rows)?;
                (self.cols, self.rows) = (cols, rows);
                self.grid.rows.clear();
                reply
            }
            "restore" => {
                self.terminal = checkpoint::Screen::restore(&p, self.limit)?;
                (self.cols, self.rows) = dimensions(&p)?;
                self.grid = Grid::default();
                String::new()
            }
            "checkpoint" => return Ok(self.terminal.checkpoint()?["snapshot"].take()),
            "mode" => return Ok(json!(self.terminal.core().mode(n)?)),
            "cursor" => return self.terminal.core().position(),
            "graphics" => return Ok(json!(self.terminal.graphics()?)),
            "track" => return Ok(json!(self.terminal.core().track(n)?)),
            "resolve" => return Ok(json!(self.terminal.core().resolve(n)?)),
            "release" => {
                self.terminal.core().release(n)?;
                return Ok(Value::Null);
            }
            "frame" => return self.frame(&p),
            "row" | "history" => return self.read(action, &p),
            _ => return Err(io::Error::other("Unknown screen operation")),
        };
        self.grid.fresh = false;
        self.primary = None;
        let core = self.terminal.core();
        Ok(json!({"title":core.title()?,"alt":core.alt()?,"reply":reply}))
    }
    fn read(&mut self, action: &str, p: &Value) -> io::Result<Value> {
        let alt = self.terminal.core().alt()?;
        if !alt && p["which"] == "alternate" {
            return Ok(if action == "history" {
                json!(0)
            } else {
                Value::Null
            });
        }
        // Switch an isolated clone to inspect the primary buffer behind an
        // active full-screen program. The live parser and anchors are untouched.
        let (g, grid) = if alt && p["which"] == "normal" {
            if self.primary.is_none() {
                let mut clone = Ghostty::new(self.cols, self.rows)?;
                clone.restore(&self.terminal.core().checkpoint()?, self.limit, false)?;
                clone.write("\x18\x1b\\\x18\x1b[?47l")?;
                self.primary = Some((clone, Grid::default()));
            }
            self.primary.as_mut().map(|(g, grid)| (g, grid)).unwrap()
        } else {
            (self.terminal.core(), &mut self.grid)
        };
        if action == "history" {
            return Ok(json!(g.history()?));
        }
        let Some(i) = p["row"].as_u64().and_then(|n| u32::try_from(n).ok()) else {
            return Ok(Value::Null);
        };
        grid.update(g)?;
        if p["history"] == true {
            return grid.history(g, i);
        }
        Ok(grid.rows.get(i as usize).map_or(
            Value::Null,
            |row| json!({"cells":row.cells,"meta":row.meta}),
        ))
    }
    fn frame(&mut self, last: &Value) -> io::Result<Value> {
        self.grid.update(self.terminal.core())?;
        let rows = self.rows as usize;
        let full = last.as_array().is_none_or(|a| a.len() != rows + 1)
            || last[rows].as_str().and_then(|s| s.parse::<u16>().ok()) != Some(self.cols);
        let mut lines = serde_json::Map::new();
        for (y, row) in self.grid.rows.iter().enumerate() {
            if full || last[y] != row.key {
                lines.insert(y.to_string(), row.runs.clone());
            }
        }
        if lines.is_empty() {
            return Ok(Value::Null);
        }
        let cursor = &self.grid.cursor;
        Ok(
            json!({"cols":self.cols,"rows":rows,"lines":lines,"full":full,"cursor":[cursor["col"],cursor["row"]]}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_delta_and_invalid_restore_leave_other_readers_intact() -> Result<(), String> {
        let mut screen = Screen::new(json!({"cols":10,"rows":2,"scrollback":1}))?;
        screen.call("write", json!("first\r\nsecond\r\nthird\r\n漢字"))?;
        assert_eq!(screen.call("history", Value::Null)?, 1);
        assert_eq!(
            screen.call("row", json!({"row":0,"history":true}))?["cells"][0]["char"],
            's' as u32
        );
        let first = screen.call("frame", json!([]))?;
        assert_eq!(first["lines"]["1"], json!([["漢字", -1, -1, 0, 4, 2]]));
        let last = json!([
            first["lines"]["0"].to_string(),
            first["lines"]["1"].to_string(),
            "10"
        ]);
        let saved = screen.call("checkpoint", Value::Null)?;
        screen.call("write", json!("!"))?;
        let mut bad = saved.clone();
        bad["rows"] = json!(8);
        assert!(screen.call("restore", bad).is_err());
        let delta = screen.call("frame", last.clone())?;
        assert!(delta["lines"]["0"].is_null());
        assert_eq!(delta["lines"]["1"][1][0], "!");
        screen.call("restore", saved)?;
        assert_eq!(screen.call("frame", last)?, Value::Null);
        Ok(())
    }
}
