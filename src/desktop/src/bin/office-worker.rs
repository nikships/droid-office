//! Short-lived local worker commands run under the worker's own PTY environment.
//! Neither a missing office nor a bad setup plan should prevent Droid starting.
#[path = "../worker/hook.rs"]
mod hook;
#[path = "../worker/setup.rs"]
mod setup;
#[cfg(any(target_os = "macos", test))]
#[path = "../worker/synth.rs"]
mod synth;

fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [mode, spool, event, version] if mode == "hook" => {
            if let Some(version) = version.strip_prefix("v=") {
                hook::deliver(spool.as_ref(), event, version);
            }
        }
        [mode, plan] if mode == "setup" => setup::run(plan.as_ref()),
        #[cfg(target_os = "macos")]
        [mode, voice, output] if mode == "synth" => {
            // No speech, response bodies or credentials in process logs.
            if synth::run(voice, output.as_ref()).is_err() {
                std::process::exit(1);
            }
        }
        _ => {
            eprintln!("Expected hook <spool directory> <event> v=<version> or setup <plan>");
            std::process::exit(2);
        }
    }
}
