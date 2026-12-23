//! Separate process for the Dock composer. No file-reading or send command
//! line is present in signed builds.
#[cfg(target_os = "macos")]
#[path = "../quick_send/app.rs"]
mod app;
#[cfg(any(test, target_os = "macos"))]
#[path = "../quick_send/call.rs"]
mod call;
#[cfg(any(test, target_os = "macos"))]
#[path = "../quick_send/delivery.rs"]
mod delivery;
#[cfg(target_os = "macos")]
#[path = "../quick_send/web.rs"]
mod web;

fn main() {
    #[cfg(target_os = "macos")]
    objc2::rc::autoreleasepool(|_| app::run());
    #[cfg(not(target_os = "macos"))]
    {
        eprintln!("Droid Quick Send requires macOS");
        std::process::exit(1);
    }
}
