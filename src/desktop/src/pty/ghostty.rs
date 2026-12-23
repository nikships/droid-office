//! Headless subset of shared/office-ghostty/{abi,core}.ts. The compiled
//! module is shared, but each PTY owns its own memory, callbacks and handles.
use std::{io, sync::OnceLock};
#[path = "../../engine/src/screen/grid.rs"]
pub(super) mod grid;
use wasmi::{Caller, Engine, Func, Instance, Memory, Module, Ref, Store, WasmParams, WasmResults};

const VT: &[u8] = include_bytes!("../../../client/public/terminal/ghostty-vt.wasm");
const HISTORY: u32 = 3000;
const CELL_WIDTH: u32 = 18;
const CELL_HEIGHT: u32 = 36;
const SCREEN: u32 = 2; // Point relative to the first physical scrollback row.
const SYNC: u32 = 2026;
const RENDER_CURSOR: u32 = 18;

// wasm32 libghostty-vt 1.0.2 uses different numeric namespaces for
// ghostty_terminal_set and ghostty_terminal_get (office-ghostty/abi.ts).
#[repr(u32)]
enum Opt {
    WritePty = 2,
    Title = 6,
    Size = 7,
    Scheme = 8,
    Foreground = 12,
    Background = 13,
    Cursor = 14,
    Palette = 15,
    ScrollbackBytes = 28,
    ScrollbackLines = 29,
    ContinuationBytes = 32,
    Mode = 35,
    Reset = 44,
}

#[repr(u32)]
enum Data {
    Screen = 6,
    Title = 12,
    ScrollbackRows = 15,
    Background = 19,
    PaletteDefault = 25,
    Mode = 37,
}

const PALETTE: [u32; 16] = [
    0x282a36, 0xff5c7a, 0x7cf29a, 0xffd166, 0x6cb6ff, 0xd69cff, 0x72ddf7, 0xe6e6f0, 0x6c7086,
    0xff8fa3, 0xa6f4b8, 0xffe29a, 0x9ccfff, 0xe5c1ff, 0xa5ecfb, 0xffffff,
];

fn module() -> io::Result<&'static Module> {
    static MODULE: OnceLock<Result<Module, String>> = OnceLock::new();
    MODULE
        .get_or_init(|| Module::new(&Engine::default(), VT).map_err(|e| e.to_string()))
        .as_ref()
        .map_err(|s| io::Error::other(s.clone()))
}

fn bounds() -> io::Error {
    io::Error::other("invalid Ghostty WASM pointer")
}

struct State {
    cols: u16,
    rows: u16,
    scratch: u32,
    replies: String,
    reset: bool,
    title_changed: bool,
}

fn write_pty(
    mut caller: Caller<State>,
    _: u32,
    _: u32,
    ptr: u32,
    len: u32,
) -> Result<(), wasmi::Error> {
    let memory = caller
        .get_export("memory")
        .and_then(|e| e.into_memory())
        .ok_or_else(|| wasmi::Error::new("missing Ghostty memory"))?;
    let (mem, state) = memory.data_and_store_mut(&mut caller);
    let bytes = mem
        .get(ptr as usize..)
        .and_then(|s| s.get(..len as usize))
        .ok_or_else(|| wasmi::Error::new("invalid Ghostty reply"))?;
    state.replies.push_str(&String::from_utf8_lossy(bytes));
    Ok(())
}

fn size(mut caller: Caller<State>, _: u32, _: u32, out: u32) -> u32 {
    if out == 0 {
        return 0;
    }
    let Some(memory) = caller.get_export("memory").and_then(|e| e.into_memory()) else {
        return 0;
    };
    let state = caller.data();
    let mut data = [0; 12];
    data[..2].copy_from_slice(&state.rows.to_le_bytes());
    data[2..4].copy_from_slice(&state.cols.to_le_bytes());
    data[4..8].copy_from_slice(&CELL_WIDTH.to_le_bytes());
    data[8..].copy_from_slice(&CELL_HEIGHT.to_le_bytes());
    u32::from(memory.write(&mut caller, out as usize, &data).is_ok())
}

fn scheme(mut caller: Caller<State>, term: u32, _: u32, out: u32) -> Result<u32, wasmi::Error> {
    if out == 0 {
        return Ok(0);
    }
    let memory = caller
        .get_export("memory")
        .and_then(|e| e.into_memory())
        .ok_or_else(|| wasmi::Error::new("missing Ghostty memory"))?;
    // Query the active background here so OSC 11 followed by CSI ?996n
    // in one input chunk sees the new color.
    let get = caller
        .get_export("ghostty_terminal_get")
        .and_then(|e| e.into_func())
        .ok_or_else(|| wasmi::Error::new("missing terminal getter"))?
        .typed::<(u32, u32, u32), i32>(&caller)?;
    let scratch = caller.data().scratch;
    let mut rgb = [0; 3];
    if get.call(&mut caller, (term, Data::Background as u32, scratch))? == 0 {
        memory.read(&caller, scratch as usize, &mut rgb)?;
    }
    let [r, g, b] = rgb.map(u32::from);
    let dark = u32::from(2126 * r + 7152 * g + 722 * b < 1280000);
    memory.write(&mut caller, out as usize, &dark.to_le_bytes())?;
    Ok(1)
}

pub struct Ghostty {
    store: Store<State>,
    instance: Instance,
    memory: Memory,
    term: u32,
    limit: u32,
    render: u32,
    scratch: u32,
    title: String,
    // An expired wasm pointer can be reused; never expose it as the public ID.
    tracked: Vec<(u32, u32)>,
    next: u32,
    tracked_alt: bool,
}

impl Ghostty {
    pub fn new(cols: u16, rows: u16) -> io::Result<Self> {
        let module = module()?;
        let (cols, rows) = (cols.max(1), rows.max(1));
        let mut store = Store::new(
            module.engine(),
            State {
                cols,
                rows,
                scratch: 0,
                replies: String::new(),
                reset: false,
                title_changed: false,
            },
        );
        let instance = Instance::new(&mut store, module, &[]).map_err(io::Error::other)?;
        let memory = instance.get_memory(&store, "memory").ok_or_else(bounds)?;
        let mut vt = Self {
            store,
            instance,
            memory,
            term: 0,
            limit: HISTORY,
            render: 0,
            scratch: 0,
            title: String::new(),
            tracked: Vec::new(),
            next: 0,
            tracked_alt: false,
        };
        vt.scratch = vt.alloc(2048)?;
        vt.store.data_mut().scratch = vt.scratch;
        vt.ok("ghostty_render_state_new", (0, vt.scratch))?;
        vt.render = vt.word(0)?;
        vt.ok(
            "ghostty_terminal_new",
            (0, vt.scratch, u32::from(cols), u32::from(rows)),
        )?;
        vt.term = vt.word(0)?;
        vt.configure()?;
        Ok(vt)
    }
    fn configure(&mut self) -> io::Result<()> {
        let vt = self;
        vt.option(Opt::ContinuationBytes, 1024 * 1024)?;
        vt.scrollback()?;
        vt.callbacks()?;
        for (opt, color) in [
            (Opt::Foreground, 0xe6edf3_u32),
            (Opt::Background, 0),
            (Opt::Cursor, 0xee6018),
        ] {
            vt.put(0, &color.to_be_bytes()[1..])?;
            vt.set(opt, vt.scratch)?;
        }
        vt.get(Data::PaletteDefault)?; // retain the remaining 240 default palette entries
        for (index, color) in PALETTE.iter().enumerate() {
            vt.put(index * 3, &color.to_be_bytes()[1..])?;
        }
        vt.set(Opt::Palette, vt.scratch)
    }

    fn callbacks(&mut self) -> io::Result<()> {
        let table = self
            .instance
            .get_table(&self.store, "__indirect_function_table")
            .ok_or_else(bounds)?;
        for (opt, func) in [
            (Opt::WritePty, Func::wrap(&mut self.store, write_pty)),
            (
                Opt::Title,
                Func::wrap(&mut self.store, |mut c: Caller<State>, _: u32, _: u32| {
                    c.data_mut().title_changed = true
                }),
            ),
            (Opt::Size, Func::wrap(&mut self.store, size)),
            (Opt::Scheme, Func::wrap(&mut self.store, scheme)),
            (
                Opt::Reset,
                Func::wrap(&mut self.store, |mut c: Caller<State>, _: u32, _: u32| {
                    c.data_mut().reset = true
                }),
            ),
        ] {
            let slot = table
                .grow(&mut self.store, 1, Ref::Func(func.into()))
                .map_err(io::Error::other)?;
            self.set(opt, slot as u32)?;
        }
        Ok(())
    }

    fn call<P: WasmParams, R: WasmResults>(&mut self, name: &str, args: P) -> io::Result<R> {
        self.instance
            .get_typed_func::<P, R>(&self.store, name)
            .and_then(|f| f.call(&mut self.store, args))
            .map_err(|e| io::Error::other(format!("{name}: {e}")))
    }
    fn ok<P: WasmParams>(&mut self, name: &str, args: P) -> io::Result<()> {
        let rc: i32 = self.call(name, args)?;
        if rc != 0 {
            return Err(io::Error::other(format!("{name} failed ({rc})")));
        }
        Ok(())
    }
    fn alloc(&mut self, len: u32) -> io::Result<u32> {
        let ptr: u32 = self.call("ghostty_wasm_alloc", len)?;
        if ptr == 0 {
            return Err(io::Error::other("Ghostty allocation failed"));
        }
        Ok(ptr)
    }
    fn put(&mut self, off: usize, data: &[u8]) -> io::Result<()> {
        self.memory
            .write(&mut self.store, self.scratch as usize + off, data)
            .map_err(io::Error::other)
    }
    fn word(&self, off: usize) -> io::Result<u32> {
        let mut bytes = [0; 4];
        self.memory
            .read(&self.store, self.scratch as usize + off, &mut bytes)
            .map_err(io::Error::other)?;
        Ok(u32::from_le_bytes(bytes))
    }
    fn bytes(&self, ptr: u32, len: u32) -> io::Result<&[u8]> {
        self.memory
            .data(&self.store)
            .get(ptr as usize..)
            .and_then(|s| s.get(..len as usize))
            .ok_or_else(bounds)
    }
    fn get(&mut self, key: Data) -> io::Result<()> {
        self.ok(
            "ghostty_terminal_get",
            (self.term, key as u32, self.scratch),
        )
    }
    fn set(&mut self, key: Opt, value: u32) -> io::Result<()> {
        self.ok("ghostty_terminal_set", (self.term, key as u32, value))
    }
    fn option(&mut self, opt: Opt, value: u32) -> io::Result<()> {
        self.put(0, &value.to_le_bytes())?;
        self.set(opt, self.scratch)
    }
    fn headroom(&self) -> u32 {
        (50000u32.div_ceil(self.store.data().cols.into()) + 128).min(8192)
    }
    fn scrollback(&mut self) -> io::Result<()> {
        self.option(Opt::ScrollbackBytes, u32::MAX)?;
        self.option(
            Opt::ScrollbackLines,
            self.limit.saturating_add(self.headroom()),
        )
    }
    fn sync_mode(&mut self) -> io::Result<bool> {
        self.put(0, &SYNC.to_le_bytes())?;
        self.get(Data::Mode)?;
        Ok(self.word(0)? & 0xff0000 != 0)
    }
    pub fn resize(&mut self, cols: u16, rows: u16) -> io::Result<String> {
        let (cols, rows) = (cols.max(1), rows.max(1));
        let state = self.store.data();
        if (cols, rows) != (state.cols, state.rows) {
            let sync = self.sync_mode()?;
            self.ok(
                "ghostty_terminal_resize",
                (
                    self.term,
                    u32::from(cols),
                    u32::from(rows),
                    CELL_WIDTH,
                    CELL_HEIGHT,
                ),
            )?;
            if sync && !self.sync_mode()? {
                self.option(Opt::Mode, SYNC | (1 << 16))?;
            }
            self.store.data_mut().cols = cols;
            self.store.data_mut().rows = rows;
            self.scrollback()?;
            self.prune()?;
        }
        Ok(std::mem::take(&mut self.store.data_mut().replies))
    }
    pub fn write(&mut self, chunk: &str) -> io::Result<String> {
        let bytes = chunk.as_bytes();
        let max_lines = (self.headroom() / 2).max(128);
        let mut start = 0;
        if bytes.len() > max_lines as usize {
            let mut lines = 0;
            for (i, &ch) in bytes.iter().enumerate() {
                if ch == b'\n' {
                    lines += 1;
                    if lines == max_lines {
                        self.write_chunk(&bytes[start..=i])?;
                        start = i + 1;
                        lines = 0;
                    }
                }
            }
        }
        if start < bytes.len() {
            self.write_chunk(&bytes[start..])?;
        }
        // Cache title changes before a later RIS clears the WASM title
        // without sending a title notification.
        self.poll_title()?;
        Ok(std::mem::take(&mut self.store.data_mut().replies))
    }
    fn write_chunk(&mut self, bytes: &[u8]) -> io::Result<()> {
        let len = u32::try_from(bytes.len()).map_err(io::Error::other)?;
        let ptr = self.alloc(len)?;
        self.memory
            .write(&mut self.store, ptr as usize, bytes)
            .map_err(io::Error::other)?;
        self.call::<_, ()>("ghostty_terminal_vt_write", (self.term, ptr, len))?;
        self.call::<_, ()>("ghostty_wasm_free", (ptr, len))?;
        self.prune()
    }
    pub fn checkpoint(&mut self) -> io::Result<Vec<u8>> {
        self.ok(
            "ghostty_snapshot_encode_alloc",
            (self.term, 0, self.scratch, self.scratch + 4),
        )?;
        let (ptr, len) = (self.word(0)?, self.word(4)?);
        let out = self.bytes(ptr, len)?.to_vec();
        self.call::<_, ()>("ghostty_free", (0, ptr, len))?;
        Ok(out)
    }
    fn poll_title(&mut self) -> io::Result<()> {
        if std::mem::take(&mut self.store.data_mut().title_changed) {
            self.get(Data::Title)?;
            self.title =
                String::from_utf8_lossy(self.bytes(self.word(0)?, self.word(4)?)?).into_owned();
        }
        Ok(())
    }
    pub fn title(&mut self) -> io::Result<String> {
        self.poll_title()?;
        Ok(self.title.clone())
    }
    pub fn alt(&mut self) -> io::Result<bool> {
        self.get(Data::Screen)?;
        Ok(self.word(0)? == 1)
    }
    fn physical(&mut self) -> io::Result<u32> {
        self.get(Data::ScrollbackRows)?;
        self.word(0)
    }
    pub fn history(&mut self) -> io::Result<u32> {
        Ok(self.physical()?.min(self.limit))
    }
    pub fn cursor(&mut self) -> io::Result<(u32, u32)> {
        self.ok("ghostty_render_state_update", (self.render, self.term))?;
        self.put(0, &20_u32.to_le_bytes())?;
        self.ok(
            "ghostty_render_state_get",
            (self.render, RENDER_CURSOR, self.scratch),
        )?;
        let pos = self.word(4)?;
        if pos & 255 == 0 {
            return Ok((0, 0));
        }
        Ok((self.word(8)? & 0xffff, pos >> 16))
    }
    pub fn track(&mut self, row: u32) -> io::Result<Option<u32>> {
        let phys = self.physical()?;
        if self.tracked.len() >= 64
            || row >= phys.min(self.limit) + u32::from(self.store.data().rows)
        {
            return Ok(None);
        }
        self.tracked_alt = self.alt()?;
        self.put(0, &[0; 24])?;
        self.put(0, &SCREEN.to_le_bytes())?;
        self.put(12, &(row + phys.saturating_sub(self.limit)).to_le_bytes())?;
        let rc: i32 = self.call(
            "ghostty_terminal_grid_ref_track",
            (self.term, self.scratch, self.scratch + 32),
        )?;
        let ptr = self.word(32)?;
        if rc != 0 || ptr == 0 {
            return Ok(None);
        }
        self.next = self.next.wrapping_add(1);
        self.tracked.push((self.next, ptr));
        Ok(Some(self.next))
    }
    fn line(&mut self, ptr: u32, hidden: u32) -> io::Result<Option<u32>> {
        if self.call::<_, u32>("ghostty_tracked_grid_ref_has_value", ptr)? == 0
            || self.call::<_, i32>(
                "ghostty_tracked_grid_ref_point",
                (ptr, SCREEN, self.scratch),
            )? != 0
        {
            return Ok(None);
        }
        Ok(self.word(4)?.checked_sub(hidden))
    }
    fn prune(&mut self) -> io::Result<()> {
        let reset = std::mem::take(&mut self.store.data_mut().reset);
        if self.tracked.is_empty() {
            return Ok(());
        }
        let clear = reset || self.tracked_alt != self.alt()?;
        let hidden = self.physical()?.saturating_sub(self.limit);
        for index in (0..self.tracked.len()).rev() {
            let ptr = self.tracked[index].1;
            if clear || self.line(ptr, hidden)?.is_none() {
                self.call::<_, ()>("ghostty_tracked_grid_ref_free", ptr)?;
                self.tracked.swap_remove(index);
            }
        }
        Ok(())
    }
    pub fn resolve(&mut self, handle: u32) -> io::Result<Option<u32>> {
        let Some(&(_, ptr)) = self.tracked.iter().find(|(id, _)| *id == handle) else {
            return Ok(None);
        };
        let hidden = self.physical()?.saturating_sub(self.limit);
        self.line(ptr, hidden)
    }
    pub fn release(&mut self, handle: u32) -> io::Result<()> {
        if let Some(index) = self.tracked.iter().position(|(id, _)| *id == handle) {
            let (_, ptr) = self.tracked.swap_remove(index);
            self.call::<_, ()>("ghostty_tracked_grid_ref_free", ptr)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    // Digests of the decoded snapshot.data emitted by src/server/screen.ts
    // ServerTerminal after each step. These pin both screens, not just text.
    fn snapshot(vt: &mut Ghostty, expected: &str) {
        let bytes = vt.checkpoint().unwrap();
        assert_eq!(format!("{:x}", Sha256::digest(bytes)), expected);
    }

    #[test]
    fn matches_server_terminal() -> io::Result<()> {
        let mut vt = Ghostty::new(32, 6)?;
        snapshot(
            &mut vt,
            "0233c709949d3543daadd8df3d6f515f459b706f350773e125761981a3eafefa",
        );
        let reply = vt.write(
            "hello 😀\r\n\x1b[6n\x1b[14t\x1b[16t\x1b[18t\x1b[?996n\x1b]11;?\x07\x1b]0;終端 🧭\x07",
        )?;
        assert_eq!(
            reply,
            "\x1b[2;1R\x1b[4;216;576t\x1b[6;36;18t\x1b[8;6;32t\x1b[?997;1n\x1b]11;rgb:0000/0000/0000\x07"
        );
        assert_eq!(vt.title()?, "終端 🧭");
        assert_eq!(vt.cursor()?, (1, 0));
        snapshot(
            &mut vt,
            "96cfa28cf226b4cb36eca7e0543dd31fcc3eac0033e7045a25e9a0f7d2c42c1f",
        );
        assert_eq!(
            vt.write("\x1b[?1049h\x1b[>3u\x1b[?2026h\x1b[Halternate 界")?,
            ""
        );
        assert!(vt.alt()?);
        assert_eq!(vt.cursor()?, (0, 12));
        snapshot(
            &mut vt,
            "57a15c104bcc77ede5918667a75bc90c1246602511452ae1071946a880b08022",
        );
        assert_eq!(vt.resize(40, 7)?, "");
        snapshot(
            &mut vt,
            "a392ea8c174426e2f06a142a50393055e7cbb67084cb9b08d9e170302f29974d",
        );
        assert_eq!(
            vt.write("\x1b[?2026l\x1b[?1049l\x1b]11;rgb:ff/ff/ff\x07\x1b[?996n")?,
            "\x1b[?997;2n"
        );
        assert!(!vt.alt()?);
        snapshot(
            &mut vt,
            "55c4059fb3b5419ec4c48536fddd6a32128e0bbb596db371d1973632a200d2e0",
        );
        vt.write("\x1bc")?;
        snapshot(
            &mut vt,
            "54d87b5cde9c73b0cfe3389e84f5be4ca1f2b68ce7fc5c4f5a3fa0aaf9bda96e",
        );
        vt.write(&"z\r\n".repeat(3050))?;
        assert_eq!(vt.history()?, 3000);
        snapshot(
            &mut vt,
            "e9339b10fd66eb23bede015c669e85980ade24c620067521e0002e769b0fffc6",
        );
        Ok(())
    }

    #[test]
    fn tracked_rows_and_terminals_are_isolated() -> io::Result<()> {
        let mut a = Ghostty::new(20, 3)?;
        let mut b = Ghostty::new(20, 3)?;
        assert_eq!(a.track(3)?, None);
        let row = a.track(1)?.unwrap();
        a.write("test\r\nsecond\r\nthird\r\n")?;
        assert_eq!(a.history()?, 1);
        assert_eq!(a.resolve(row)?, Some(1));
        a.resize(30, 4)?;
        assert_eq!(a.resolve(row)?, Some(1));
        a.release(row)?;
        let next = a.track(0)?.unwrap();
        a.release(row)?;
        assert_eq!(a.resolve(next)?, Some(0));
        assert_eq!(a.resolve(row)?, None);
        a.write("\x1b[?1049h")?;
        assert_eq!(a.resolve(next)?, None);
        assert!(a.alt()?);
        assert!(!b.alt()?);
        assert_eq!(b.write("\x1b[6n")?, "\x1b[1;1R");
        b.write("\x1b]0;retained\x07")?;
        b.write("\x1bc")?;
        assert_eq!(b.title()?, "retained");
        Ok(())
    }
}
