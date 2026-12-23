//! Standalone JavaScriptCore context without a DOM, filesystem or Node APIs.
//! Only the bundled program is evaluated. PTY data is always a string argument.
use std::{
    ffi::{CString, c_char, c_void},
    fs,
    io::{self, BufRead, Write},
    path::Path,
    ptr::null_mut,
};

type Ref = *mut c_void;
#[cfg_attr(target_os = "macos", link(name = "JavaScriptCore", kind = "framework"))]
unsafe extern "C" {
    fn JSGlobalContextCreate(class: Ref) -> Ref;
    fn JSGlobalContextRelease(ctx: Ref);
    fn JSStringCreateWithUTF8CString(text: *const c_char) -> Ref;
    fn JSStringRelease(text: Ref);
    fn JSStringGetMaximumUTF8CStringSize(text: Ref) -> usize;
    fn JSStringGetUTF8CString(text: Ref, bytes: *mut u8, len: usize) -> usize;
    fn JSValueToStringCopy(ctx: Ref, value: Ref, error: *mut Ref) -> Ref;
    fn JSValueIsNull(ctx: Ref, value: Ref) -> bool;
    fn JSValueIsObject(ctx: Ref, value: Ref) -> bool;
    fn JSObjectIsFunction(ctx: Ref, value: Ref) -> bool;
    fn JSValueMakeString(ctx: Ref, text: Ref) -> Ref;
    fn JSValueProtect(ctx: Ref, value: Ref);
    fn JSValueUnprotect(ctx: Ref, value: Ref);
    fn JSEvaluateScript(
        ctx: Ref,
        script: Ref,
        this: Ref,
        url: Ref,
        line: i32,
        error: *mut Ref,
    ) -> Ref;
    fn JSObjectCallAsFunction(
        ctx: Ref,
        func: Ref,
        this: Ref,
        count: usize,
        args: *const Ref,
        error: *mut Ref,
    ) -> Ref;
}

struct JsString(Ref);
impl JsString {
    fn new(data: &str) -> io::Result<Self> {
        let text = CString::new(data)?;
        // SAFETY: JSCore copies the nul-terminated input before returning.
        let value = unsafe { JSStringCreateWithUTF8CString(text.as_ptr()) };
        if value.is_null() {
            return Err(io::Error::other("invalid JSCore string"));
        }
        Ok(Self(value))
    }
}
impl Drop for JsString {
    fn drop(&mut self) {
        // SAFETY: one release per Create/Copy result.
        unsafe { JSStringRelease(self.0) }
    }
}

struct Context(Ref);
impl Drop for Context {
    fn drop(&mut self) {
        // SAFETY: context and all its values stay on this thread.
        unsafe { JSGlobalContextRelease(self.0) }
    }
}
impl Context {
    fn text(&self, value: Ref) -> io::Result<String> {
        if value.is_null() {
            return Err(io::Error::other("JSCore returned no result"));
        }
        // SAFETY: value belongs to this live context. Allocate the maximum
        // UTF-8 size including the terminating NUL, then remove just that NUL.
        unsafe {
            let text = JSValueToStringCopy(self.0, value, null_mut());
            if text.is_null() {
                return Err(io::Error::other("JSCore string conversion failed"));
            }
            let text = JsString(text);
            let mut bytes = vec![0; JSStringGetMaximumUTF8CStringSize(text.0)];
            let len = JSStringGetUTF8CString(text.0, bytes.as_mut_ptr(), bytes.len());
            if len == 0 {
                return Err(io::Error::other("JSCore UTF-8 conversion failed"));
            }
            bytes.truncate(len - 1);
            String::from_utf8(bytes).map_err(io::Error::other)
        }
    }
    fn check(&self, error: Ref, result: Ref) -> io::Result<Ref> {
        if !error.is_null() {
            return Err(io::Error::other(self.text(error)?));
        }
        if result.is_null() {
            return Err(io::Error::other("JSCore returned no value"));
        }
        Ok(result)
    }
    fn serve(&self, callback: Ref) -> io::Result<()> {
        let mut out = io::stdout().lock();
        writeln!(out, "ready")?;
        out.flush()?;
        for line in io::stdin().lock().lines() {
            let arg = JsString::new(&line?)?;
            let mut error = null_mut();
            // SAFETY: the callback is protected for this loop. The single
            // argument lives through the synchronous invocation.
            let value = unsafe {
                let input = JSValueMakeString(self.0, arg.0);
                JSObjectCallAsFunction(self.0, callback, null_mut(), 1, &input, &mut error)
            };
            writeln!(out, "{}", self.text(self.check(error, value)?)?)?;
            out.flush()?;
        }
        Ok(())
    }
}

pub fn run(bundle: &Path) -> io::Result<()> {
    let mut source = fs::read_to_string(bundle)?;
    source.push_str("\n;OfficeCheckpoint.ready() ? OfficeCheckpoint.applyOperation : null");
    let script = JsString::new(&source)?;
    // SAFETY: a null class requests the default global object. The context
    // owns all evaluated values and outlives the protected function.
    unsafe {
        let raw = JSGlobalContextCreate(null_mut());
        if raw.is_null() {
            return Err(io::Error::other("cannot create JSCore context"));
        }
        let ctx = Context(raw);
        let mut error = null_mut();
        let result = JSEvaluateScript(ctx.0, script.0, null_mut(), null_mut(), 1, &mut error);
        let callback = ctx.check(error, result)?;
        if JSValueIsNull(ctx.0, callback) {
            println!("no-wasm");
            return Ok(());
        }
        if !JSValueIsObject(ctx.0, callback) || !JSObjectIsFunction(ctx.0, callback) {
            return Err(io::Error::other("missing checkpoint callback"));
        }
        JSValueProtect(ctx.0, callback);
        let result = ctx.serve(callback);
        JSValueUnprotect(ctx.0, callback);
        result
    }
}
