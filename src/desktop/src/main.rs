#[cfg(target_os = "macos")]
mod app;
#[cfg(target_os = "macos")]
mod menu;
#[cfg(target_os = "macos")]
mod notices;
#[cfg(any(test, target_os = "macos"))]
mod office;
#[cfg(any(test, target_os = "macos"))]
mod tray;
#[cfg(any(test, target_os = "macos"))]
mod updates;
#[cfg(any(test, target_os = "macos"))]
mod window;

#[cfg(target_os = "macos")]
use app::{Event, send};

#[cfg(target_os = "macos")]
fn main() {
    if let Some(code) = updates::run_installer() {
        std::process::exit(code);
    }
    objc2::rc::autoreleasepool(|_| app::run());
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("Droid Office needs an Apple silicon Mac running macOS 14 or later.");
    std::process::exit(1);
}
