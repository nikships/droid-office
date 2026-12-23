use crate::run;
use sha2::{Digest, Sha256};
use std::{
    ffi::CString,
    fs::{self, File},
    io,
    os::unix::ffi::OsStrExt,
    path::Path,
    process::Command,
};

fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let item = entry?;
        let name = item.file_name();
        let dest = to.join(&name);
        let kind = item.file_type()?;
        if kind.is_dir() {
            copy_tree(&item.path(), &dest)?;
        } else if kind.is_file() {
            if !name.as_bytes().ends_with(b".map")
                && !matches!(
                    name.to_str(),
                    Some(
                        "ptyhost.js"
                            | "pty-checkpoint.bundle.js"
                            | "pty-checkpoint.js"
                            | "pty-platform.js"
                            | "pty-codec.js"
                    )
                )
            {
                fs::copy(item.path(), dest)?;
            }
        } else {
            return Err(io::Error::other(format!(
                "Unexpected link or special file in {}",
                item.path().display()
            )));
        }
    }
    Ok(())
}

/// Install only the JS engine's production dependencies. In particular, no
/// checkout workspace symlinks, dev tools, or package lifecycle scripts.
pub fn stage(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    for file in ["package.json", "package-lock.json"] {
        fs::copy(file, dir.join(file))?;
    }
    run(Command::new("npm")
        .arg("--prefix")
        .arg(dir.canonicalize()?)
        .args([
            "ci",
            "--workspaces=false",
            "--ignore-scripts",
            "--omit=dev",
            "--no-audit",
            "--no-fund",
            "--prefer-offline",
        ])
        .current_dir(dir))?;
    fs::remove_file(dir.join("package-lock.json"))?;
    for name in [
        "bin",
        "skills",
        "dist/public",
        "dist/server",
        "dist/templates",
    ] {
        copy_tree(Path::new(name), &dir.join(name))?;
    }
    for file in [
        "bin/droid-office.js",
        "dist/server/server/cli.js",
        "dist/server/server/factory/sdk/sidecar.js",
        "dist/server/server/factory/sdk/cloud-sidecar.js",
        "dist/server/server/factory/sdk/local.js",
        "dist/server/server/factory/sdk/relay.js",
        "dist/server/server/worker-label-droid.js",
        "dist/server/server/server-runtime/agent-events.js",
        "dist/server/server/gateway-ingress.js",
        "dist/public/terminal/ghostty-vt.wasm",
        "dist/public",
        "dist/templates/whiteboard-app",
    ] {
        dir.join(file).metadata()?;
    }
    for excluded in [
        "node_modules/@lydell/node-pty",
        "node_modules/@modelcontextprotocol/server",
        "node_modules/typescript",
        "node_modules/vite",
        "node_modules/electron",
    ] {
        if dir.join(excluded).try_exists()? {
            return Err(io::Error::other(format!(
                "Unexpected development dependency {excluded}"
            )));
        }
    }
    Ok(())
}

// Stable ZIP header times must also distinguish equal-size edits for HTTP
// ETags. Map 29 digest bits onto two-second ZIP ticks starting at 1990-01-01.
pub fn stamp(dir: &Path) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let kind = entry.file_type()?;
        if kind.is_dir() {
            stamp(&path)?;
        }
        let ticks = if kind.is_file() {
            let mut hash = Sha256::new();
            io::copy(&mut File::open(&path)?, &mut hash)?;
            u32::from_be_bytes(hash.finalize()[..4].try_into().unwrap()) >> 3
        } else {
            0
        };
        let time = libc::timespec {
            tv_sec: 631152000 + i64::from(ticks) * 2,
            tv_nsec: 0,
        };
        let filename = CString::new(path.as_os_str().as_bytes())?;
        // SAFETY: both timespecs and the path live through the call. Stamping
        // an npm symlink never changes its target.
        if unsafe {
            libc::utimensat(
                libc::AT_FDCWD,
                filename.as_ptr(),
                [time, time].as_ptr(),
                libc::AT_SYMLINK_NOFOLLOW,
            )
        } != 0
        {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{MetadataExt, symlink};

    #[test]
    fn repacking_has_stable_timestamps_without_hiding_equal_size_edits() {
        let dir = tempfile::tempdir().unwrap();
        let resources = dir.path().join("Resources");
        let assets = resources.join("app/dist/public/themes");
        fs::create_dir_all(&assets).unwrap();
        let outside = dir.path().join("other");
        fs::write(&outside, "untouched").unwrap();
        let original = outside.metadata().unwrap().modified().unwrap();
        symlink(&outside, assets.join("link")).unwrap();
        let asset = assets.join("theme.jpg");
        fs::write(&asset, "old").unwrap();
        stamp(&resources).unwrap();
        let first = asset.metadata().unwrap().mtime();
        assert_eq!(first % 2, 0);
        fs::write(&asset, "old").unwrap();
        stamp(&resources).unwrap();
        assert_eq!(asset.metadata().unwrap().mtime(), first);
        fs::write(&asset, "new").unwrap();
        stamp(&resources).unwrap();
        assert_ne!(asset.metadata().unwrap().mtime(), first);
        assert_eq!(fs::read_to_string(asset).unwrap(), "new");
        assert_eq!(outside.metadata().unwrap().modified().unwrap(), original);
    }
}
