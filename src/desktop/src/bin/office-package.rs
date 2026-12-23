//! Run from the checkout root after building the dashboard, office and native
//! binaries. Only --check-runtime is portable. --check never uses a real
//! signing identity and never produces a publishable artifact.
#[path = "../package/hash.rs"]
mod hash;
#[cfg(target_os = "macos")]
#[path = "../package/quick.rs"]
mod quick;
#[path = "../package/runtime.rs"]
mod runtime;

use std::{
    env,
    fs::{self, File},
    io,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::Command,
};

const IDENTITY: &str = "Developer ID Application: Nikhil Anand (NW6B3R27LQ)";
const APP: &str = "Droid Office.app";
const QUICK: &str = "Droid Quick Send.app";
const HELPERS: [&str; 2] = ["office-pty", "office-worker"];
const BINDINGS: &str = "native/engine/build/office-engine.node";

fn run(command: &mut Command) -> io::Result<()> {
    // Credentials are only needed for notarytool. Don't inherit them in
    // staging tools, or print the notarytool arguments on an error.
    for name in ["APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"] {
        command.env_remove(name);
    }
    let status = command.status()?;
    if !status.success() {
        return Err(io::Error::other(format!(
            "{} failed ({status})",
            command.get_program().to_string_lossy()
        )));
    }
    Ok(())
}

fn version() -> io::Result<String> {
    let manifest: serde_json::Value = serde_json::from_reader(File::open("package.json")?)?;
    let version = manifest["version"].as_str().unwrap_or_default();
    if manifest["name"] != "droid-office"
        || version.split('.').count() != 3
        || !version
            .split('.')
            .all(|s| s.parse::<u32>().is_ok_and(|n| n.to_string() == s))
    {
        return Err(io::Error::other(
            "Expected the Droid Office checkout and a numeric release version",
        ));
    }
    Ok(version.to_owned())
}

fn metadata(version: &str, archive: &mut File) -> io::Result<String> {
    let name = format!("Droid-Office-{version}-arm64.zip");
    let hash = hash::checksum(archive)?;
    let size = archive.metadata()?.len();
    let date = Command::new("/bin/date")
        .args(["-u", "+%Y-%m-%dT%H:%M:%S.000Z"])
        .output()?;
    if !date.status.success() {
        return Err(io::Error::other("Could not timestamp the update"));
    }
    let date = String::from_utf8_lossy(&date.stdout);
    let date = date.trim();
    Ok(format!(
        "version: {version}
files:
  - url: {name}
    sha512: {hash}
    size: {size}
path: {name}
sha512: {hash}
releaseDate: '{date}'
minimumSystemVersion: 23.0.0
"
    ))
}

fn icon(work: &Path, resources: &Path) -> io::Result<()> {
    let set = work.join("Office.iconset");
    fs::create_dir(&set)?;
    for size in [16, 32, 128, 256, 512] {
        for (scale, suffix) in [(1, ""), (2, "@2x")] {
            let px = (size * scale).to_string();
            let name = format!("icon_{size}x{size}{suffix}.png");
            run(Command::new("/usr/bin/sips")
                .args(["-z", &px, &px, "build/icon.png", "--out"])
                .arg(set.join(name)))?;
        }
    }
    run(Command::new("/usr/bin/iconutil")
        .args(["-c", "icns"])
        .arg(set)
        .arg("-o")
        .arg(resources.join("Office.icns")))
}

fn self_contained(output: &str) -> bool {
    let libs = output.lines().skip(1).collect::<Vec<_>>();
    !libs.is_empty()
        && libs.iter().all(|line| {
            let path = line.trim_start();
            path.starts_with("/usr/lib/") || path.starts_with("/System/Library/")
        })
}

// An arbitrary Homebrew Node may require dylibs missing on the target Mac.
fn node_binary() -> io::Result<PathBuf> {
    let path = env::var_os("PATH").unwrap_or_default();
    let node = env::var_os("npm_node_execpath")
        .map(PathBuf::from)
        .or_else(|| {
            env::split_paths(&path)
                .map(|dir| dir.join("node"))
                .find(|file| {
                    file.metadata()
                        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
                })
        })
        .ok_or_else(|| io::Error::other("Missing Node.js binary"))?
        .canonicalize()?;
    run(Command::new("/usr/bin/lipo")
        .arg(&node)
        .args(["-verify_arch", "arm64"]))?;
    let deps = Command::new("/usr/bin/otool")
        .args(["-arch", "arm64", "-L"])
        .arg(&node)
        .output()?;
    if !deps.status.success() || !self_contained(&String::from_utf8_lossy(&deps.stdout)) {
        return Err(io::Error::other(
            "Use the self-contained arm64 Node.js distribution from nodejs.org.",
        ));
    }
    Ok(node)
}

fn sign(file: &Path, entitlements: Option<&str>, check: bool) -> io::Result<()> {
    let mut codesign = Command::new("/usr/bin/codesign");
    codesign.args(["--force", "--sign", if check { "-" } else { IDENTITY }]);
    if !check {
        codesign.args(["--options", "runtime", "--timestamp"]);
    }
    if let Some(file) = entitlements {
        codesign.args(["--entitlements", file]);
    }
    run(codesign.arg(file))
}

fn assemble(work: &Path, app: &Path, version: &str, check: bool) -> io::Result<()> {
    let binaries = Path::new("src/desktop/target/release");
    let contents = app.join("Contents");
    let helpers = contents.join("Helpers");
    let quick = helpers.join(QUICK);
    let node = helpers.join("node");
    let resources = contents.join("Resources");
    let runtime = resources.join("app");
    fs::create_dir_all(contents.join("MacOS"))?;
    fs::create_dir(&helpers)?;
    fs::write(
        contents.join("Info.plist"),
        fs::read_to_string("build/Info.plist")?.replace("@VERSION@", version),
    )?;
    fs::copy(
        binaries.join("droid-office"),
        contents.join("MacOS/Droid Office"),
    )?;
    for name in HELPERS {
        fs::copy(binaries.join(name), helpers.join(name))?;
    }
    run(Command::new("/usr/bin/ditto")
        .arg(Path::new("native/quick-send/build").join(QUICK))
        .arg(&quick))?;
    fs::copy(node_binary()?, &node)?;
    fs::copy(BINDINGS, helpers.join("office-engine.node"))?;
    runtime::stage(&runtime)?;
    icon(work, &resources)?;
    runtime::stamp(&resources)?;

    // Sign inner code first. Never let an npm symlink point codesign outside
    // the staging tree. Only Node receives the JIT entitlement.
    let usage = runtime.join("node_modules/@ccusage/ccusage-darwin-arm64/bin/ccusage");
    if !usage.symlink_metadata()?.is_file()
        || usage.canonicalize()?
            != runtime
                .canonicalize()?
                .join("node_modules/@ccusage/ccusage-darwin-arm64/bin/ccusage")
    {
        return Err(io::Error::other("Invalid ccusage binary"));
    }
    sign(&usage, None, check)?;
    for name in HELPERS {
        sign(&helpers.join(name), None, check)?;
    }
    sign(&helpers.join("office-engine.node"), None, check)?;
    sign(&node, Some("build/entitlements.mac.plist"), check)?;
    sign(&quick, Some("native/quick-send/entitlements.plist"), check)?;
    sign(app, None, check)?;
    run(Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(app))
}

fn artifacts(work: &Path, app: &Path, version: &str) -> io::Result<Vec<PathBuf>> {
    let base = format!("Droid-Office-{version}-arm64");
    let zip = work.join(format!("{base}.zip"));
    let dmg = work.join(format!("{base}.dmg"));
    let feed = work.join("latest-mac.yml");
    let archive = |file: &Path| {
        run(Command::new("/usr/bin/ditto")
            .args(["-c", "-k", "--keepParent"])
            .arg(app)
            .arg(file))
    };
    let credentials = ["APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"]
        .map(|name| env::var_os(name).filter(|s| !s.is_empty()));
    match credentials {
        [Some(id), Some(password), Some(team)] => {
            let upload = work.join("notarization.zip");
            archive(&upload)?;
            run(Command::new("/usr/bin/xcrun")
                .args(["notarytool", "submit"])
                .arg(upload)
                .arg("--apple-id")
                .arg(id)
                .arg("--password")
                .arg(password)
                .arg("--team-id")
                .arg(team)
                .arg("--wait"))?;
            for action in ["staple", "validate"] {
                run(Command::new("/usr/bin/xcrun")
                    .args(["stapler", action])
                    .arg(app))?;
            }
        }
        [None, None, None] => eprintln!(
            "No Apple notarization credentials supplied. Building a signed local package only."
        ),
        _ => {
            return Err(io::Error::other(
                "Incomplete Apple notarization credentials",
            ));
        }
    }
    archive(&zip)?;
    fs::write(&feed, metadata(version, &mut File::open(&zip)?)?)?;
    let disk = work.join("disk");
    fs::create_dir(&disk)?;
    run(Command::new("/usr/bin/ditto").arg(app).arg(disk.join(APP)))?;
    symlink("/Applications", disk.join("Applications"))?;
    run(Command::new("/usr/bin/hdiutil")
        .args([
            "create",
            "-ov",
            "-format",
            "UDZO",
            "-volname",
            "Droid Office",
            "-srcfolder",
        ])
        .arg(disk)
        .arg(&dmg))?;
    run(Command::new("/usr/bin/codesign")
        .args(["--force", "--timestamp", "--sign", IDENTITY])
        .arg(&dmg))?;
    Ok(vec![zip, dmg, feed])
}

fn place_bundle(work: &tempfile::TempDir, app: &Path, destination: &Path) -> io::Result<()> {
    let previous = work.path().join("previous.app");
    if destination.try_exists()? {
        fs::rename(destination, &previous)?;
    }
    if let Err(err) = fs::rename(app, destination) {
        if previous.try_exists()? {
            fs::rename(previous, destination)?;
        }
        return Err(err);
    }
    Ok(())
}

// Exercise the actual private SDK bridge from Rust with the staged production
// dependencies. No credentials or installed Droid are needed for a disconnect.
fn check_bridge(runtime: &Path, home: &Path) -> io::Result<()> {
    use office_engine::factory_sdk::{FactorySdk, Frame, Operation};
    use std::time::Duration;
    let output = Command::new("node")
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .args(["-p", "process.execPath"])
        .output()?;
    let executable = String::from_utf8(output.stdout).map_err(io::Error::other)?;
    let mut client = FactorySdk::start(
        Path::new(executable.trim()),
        &runtime.join("dist/server/server/factory/sdk/sidecar.js"),
        home,
        &home.join("unused-droid"),
        None,
    )?;
    let request = client.request(Operation::LocalDisconnect, serde_json::json!({}))?;
    match client.receive(Duration::from_secs(10))? {
        Some(Frame::Reply { id, result: Ok(_) }) if id == request => Ok(()),
        _ => Err(io::Error::other(
            "Factory SDK did not acknowledge the native bridge",
        )),
    }
}

fn main() -> io::Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    let version = version()?;
    #[cfg(target_os = "macos")]
    if args == ["--quick-send"] {
        return objc2::rc::autoreleasepool(|_| quick::build());
    }
    let check = match args.as_slice() {
        [] => false,
        [mode] if mode == "--check" => true,
        [mode] if mode == "--check-runtime" => {
            let work = tempfile::tempdir()?;
            let runtime = work.path().join("app");
            runtime::stage(&runtime)?;
            let bindings = runtime.join(BINDINGS);
            fs::create_dir_all(bindings.parent().unwrap())?;
            fs::copy(BINDINGS, bindings)?;
            runtime::stamp(&runtime)?;
            check_bridge(&runtime, work.path())?;
            // The CLI imports the complete engine before parsing --help. Launch
            // outside the checkout, without global modules or inherited flags.
            return run(Command::new("node")
                .current_dir(&runtime)
                .env_remove("NODE_OPTIONS")
                .env_remove("NODE_PATH")
                .env("HOME", work.path())
                .args(["bin/droid-office.js", "--help"])
                .stdout(std::process::Stdio::null()));
        }
        _ => {
            return Err(io::Error::other(
                "Usage: office-package [--check | --check-runtime | --quick-send]",
            ));
        }
    };
    if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        return Err(io::Error::other("Packaging requires Apple silicon macOS."));
    }
    let output = Path::new("release");
    fs::create_dir_all(output.join("mac-arm64"))?;
    let work = tempfile::Builder::new()
        .prefix(".package-")
        .tempdir_in(output)?;
    let app = work.path().join(APP);
    assemble(work.path(), &app, &version, check)?;
    let files = if check {
        Vec::new()
    } else {
        artifacts(work.path(), &app, &version)?
    };
    // Never build inside an existing signed bundle.
    let destination = output.join("mac-arm64").join(APP);
    place_bundle(&work, &app, &destination)?;
    for file in files {
        fs::rename(&file, output.join(file.file_name().unwrap()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metadata_describes_the_exact_versioned_archive() {
        let mut archive = tempfile::tempfile().unwrap();
        let feed = metadata("1.2.3", &mut archive).unwrap();
        assert!(feed.contains("version: 1.2.3\nfiles:\n  - url: Droid-Office-1.2.3-arm64.zip\n"));
        assert!(feed.contains("    size: 0\npath: Droid-Office-1.2.3-arm64.zip\nsha512: z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==\n"));
        assert!(feed.ends_with("minimumSystemVersion: 23.0.0\n"));
    }

    #[test]
    fn rejects_external_node_library_dependencies() {
        assert!(self_contained(
            "node:\n  /usr/lib/libSystem.B.dylib (version 1)\n  /System/Library/Foo (version 2)\n"
        ));
        assert!(!self_contained(
            "node:\n  /opt/homebrew/lib/foo.dylib (version 2)\n"
        ));
        assert!(!self_contained("node:\n  @rpath/foo.dylib\n"));
        assert!(!self_contained("node:\n"));
    }
}
