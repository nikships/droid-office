//! The running host lends its downloaded ZIP to a second invocation as stdin.
//! No install path comes from arguments or the network. The child verifies the
//! release, reports readiness, then waits for the host (and its lock) to exit.
use std::{
    ffi::{CStr, OsStr},
    fs::{File, Permissions},
    io::{self, BufRead, Write},
    os::{
        fd::AsFd,
        unix::{ffi::OsStrExt, fs::PermissionsExt},
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};

use super::feed::{Offer, newer};
use super::replacement::{Directory, Replacement};

const MODE: &str = "--install-update";
const REQUIREMENT: &str = r#"anchor apple generic and identifier "com.nikships.droid-office" and certificate leaf[subject.OU] = "NW6B3R27LQ" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"#;

fn bundle() -> io::Result<PathBuf> {
    let exe = std::env::current_exe()?.canonicalize()?;
    exe.ancestors()
        .nth(3)
        .filter(|p| p.extension() == Some(OsStr::new("app")))
        .map(Path::to_owned)
        .ok_or_else(|| io::Error::other("Not running from an app bundle"))
}

pub(super) fn prepare(app: &Path, offer: Offer, archive: File) -> io::Result<()> {
    if app.canonicalize()? != bundle()? {
        return Err(io::Error::other("App moved during update"));
    }
    let mut child = Command::new(std::env::current_exe()?)
        .args([MODE, &offer.version])
        .stdin(archive)
        .stdout(Stdio::piped())
        .spawn()?;
    let mut line = String::new();
    io::BufReader::new(child.stdout.take().unwrap()).read_line(&mut line)?;
    if line.trim() != "ready" {
        let _ = child.wait();
        return Err(io::Error::other(
            if line.is_empty() {
                "The installer stopped unexpectedly"
            } else {
                line.trim()
            }
            .to_owned(),
        ));
    }
    // The installer outlives the host. It won't exchange the bundles until the host exits.
    Ok(())
}

fn checked(command: &mut Command) -> io::Result<Vec<u8>> {
    let result = command.output()?;
    if result.status.success() {
        Ok(result.stdout)
    } else {
        Err(io::Error::other(format!(
            "{} failed. {}",
            command.get_program().to_string_lossy(),
            String::from_utf8_lossy(&result.stderr)
        )))
    }
}

fn plist_value(app: &Path, key: &str) -> io::Result<String> {
    let plist = app.join("Contents/Info.plist");
    let value = checked(
        Command::new("/usr/bin/plutil")
            .args(["-extract", key, "raw", "-o", "-"])
            .arg(plist),
    )?;
    Ok(String::from_utf8_lossy(&value).trim().to_owned())
}

fn verify(app: &Path, version: &str) -> io::Result<()> {
    if !app.symlink_metadata()?.is_dir()
        || plist_value(app, "CFBundleIdentifier")? != "com.nikships.droid-office"
        || plist_value(app, "CFBundleShortVersionString")? != version
    {
        return Err(io::Error::other("Wrong Mac application or version"));
    }
    // The Quick Send helper and the Node runtime have different identifiers.
    // Check nested signatures independently of the top-level requirement.
    checked(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(app),
    )?;
    checked(
        Command::new("/usr/bin/codesign")
            .arg("--verify")
            .arg(format!("-R={REQUIREMENT}"))
            .arg(app),
    )?;
    checked(
        Command::new("/usr/sbin/spctl")
            .args(["--assess", "--type", "execute"])
            .arg(app),
    )?;
    Ok(())
}

fn launch(app: &Path) -> io::Result<()> {
    checked(Command::new("/usr/bin/open").arg("-n").arg(app)).map(|_| ())
}

fn install(version: &str) -> io::Result<()> {
    // SAFETY: proc_pidpath writes at most the specified length, including NUL.
    let mut path = [0u8; 4096];
    let pid = unsafe { libc::getppid() };
    if pid <= 1
        || unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) } <= 0
        || CStr::from_bytes_until_nul(&path)
            .map_err(io::Error::other)?
            .to_bytes()
            != std::env::current_exe()?
                .canonicalize()?
                .as_os_str()
                .as_bytes()
    {
        return Err(io::Error::other(
            "Only the running app can start an installation",
        ));
    }
    let app = bundle()?;
    let installed = Directory::open(app.clone())?;
    let current = plist_value(&app, "CFBundleShortVersionString")?;
    if !newer(version, &current)? {
        return Err(io::Error::other("The installed version has changed"));
    }
    let archive = File::from(io::stdin().as_fd().try_clone_to_owned()?);
    let stage = tempfile::Builder::new()
        .prefix(".droid-office-")
        .permissions(Permissions::from_mode(0o700))
        .tempdir_in(app.parent().unwrap())?;
    // macOS bsdtar rejects traversal and extraction through symlink parents by default.
    checked(
        Command::new("/usr/bin/tar")
            .args(["-xf", "-", "-C"])
            .arg(stage.path())
            .stdin(archive),
    )?;
    let replacement = Replacement::new(installed, stage)?;
    verify(replacement.staged(), version)?;
    // Don't signal readiness after an unrelated quit.
    if unsafe { libc::getppid() } != pid {
        return Ok(());
    }
    writeln!(io::stdout(), "ready")?;
    io::stdout().flush()?;
    for _ in 0..600 {
        if unsafe { libc::getppid() } != pid {
            if let Err(err) = replacement.commit(launch) {
                let _ = Command::new("/usr/bin/osascript")
                    .args(["-e", "on run argv", "-e", "display alert \"Droid Office update failed\" message (item 1 of argv) as critical", "-e", "end run", "--"])
                    .arg(err.to_string()).status();
            }
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

pub fn run_installer() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next()?.as_os_str() != MODE {
        return None;
    }
    let version = args.next().unwrap_or_default();

    Some(match install(&version.to_string_lossy()) {
        Ok(()) => 0,
        Err(err) => {
            let _ = writeln!(io::stdout(), "{err}");
            1
        }
    })
}
