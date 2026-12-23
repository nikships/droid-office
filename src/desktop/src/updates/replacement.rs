//! Same-volume exchange. Keep the previous directory until Launch Services
//! accepts the new app. Never launch an unexpected replacement at either path.
use std::{
    ffi::CString,
    fs::File,
    io,
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
};
use tempfile::TempDir;

pub(super) struct Directory {
    path: PathBuf,
    handle: File,
}

impl Directory {
    pub(super) fn open(path: PathBuf) -> io::Result<Self> {
        let handle = File::open(&path)?;
        let dir = Self { path, handle };
        dir.check_at(&dir.path)?;
        Ok(dir)
    }

    fn check_at(&self, path: &Path) -> io::Result<()> {
        let now = path.symlink_metadata()?;
        let original = self.handle.metadata()?;
        if !now.is_dir() || now.dev() != original.dev() || now.ino() != original.ino() {
            return Err(io::Error::other("The app moved during installation"));
        }
        Ok(())
    }
}

pub(super) struct Replacement {
    app: Directory,
    staged: Directory,
    stage: TempDir,
}

impl Replacement {
    pub(super) fn new(app: Directory, stage: TempDir) -> io::Result<Self> {
        Ok(Self {
            app,
            staged: Directory::open(stage.path().join("Droid Office.app"))?,
            stage,
        })
    }

    pub(super) fn staged(&self) -> &Path {
        &self.staged.path
    }

    pub(super) fn commit(self, launch: impl Fn(&Path) -> io::Result<()>) -> io::Result<()> {
        let app = &self.app.path;
        self.app.check_at(app)?;
        let swap = || exchange(app, self.staged());
        if let Err(error) = self.staged.check_at(self.staged()).and_then(|_| swap()) {
            let _ = self.app.check_at(app).and_then(|_| launch(app));
            return Err(error);
        }
        if let Err(error) = self.staged.check_at(app).and_then(|_| launch(app)) {
            let rollback = self
                .staged
                .check_at(app)
                .and_then(|_| self.app.check_at(self.staged()))
                .and_then(|_| swap());
            if let Err(rollback) = rollback {
                let saved = self.stage.keep();
                return Err(io::Error::other(format!(
                    "Could not roll back ({rollback}). Previous version saved at {}",
                    saved.display()
                )));
            }
            let _ = self.app.check_at(app).and_then(|_| launch(app));
            return Err(error);
        }
        Ok(())
    }
}

fn exchange(app: &Path, staged: &Path) -> io::Result<()> {
    let app = CString::new(app.as_os_str().as_bytes())?;
    let staged = CString::new(staged.as_os_str().as_bytes())?;
    // SAFETY: both strings live through this atomic same-volume operation.
    #[cfg(target_os = "macos")]
    let result = unsafe { libc::renamex_np(app.as_ptr(), staged.as_ptr(), libc::RENAME_SWAP) };
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            app.as_ptr(),
            libc::AT_FDCWD,
            staged.as_ptr(),
            libc::RENAME_EXCHANGE,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, fs};

    fn setup() -> (TempDir, Replacement) {
        let base = tempfile::tempdir().unwrap();
        let stage = tempfile::tempdir_in(base.path()).unwrap();
        let app = base.path().join("installed");
        let staged = stage.path().join("Droid Office.app");
        for (dir, version) in [(&app, "old"), (&staged, "new")] {
            fs::create_dir(dir).unwrap();
            fs::write(dir.join("version"), version).unwrap();
        }
        (
            base,
            Replacement::new(Directory::open(app).unwrap(), stage).unwrap(),
        )
    }

    #[test]
    fn failed_launch_restores_and_relaunches_the_previous_directory() {
        let (base, replacement) = setup();
        let attempts = RefCell::new(Vec::new());
        let result = replacement.commit(|app| {
            let v = fs::read_to_string(app.join("version"))?;
            attempts.borrow_mut().push(v.clone());
            if v == "new" {
                return Err(io::Error::other("Launch failed"));
            }
            Ok(())
        });
        assert!(result.is_err());
        assert_eq!(attempts.into_inner(), ["new", "old"]);
        assert_eq!(
            fs::read_to_string(base.path().join("installed/version")).unwrap(),
            "old"
        );
    }

    #[test]
    fn swap_does_not_replace_unrelated_directories() {
        let (base, replacement) = setup();
        let app = base.path().join("installed");
        fs::rename(&app, base.path().join("moved")).unwrap();
        fs::create_dir(&app).unwrap();
        assert!(replacement.commit(|_| panic!("Unexpected launch")).is_err());
        assert!(!app.join("version").exists());
    }

    #[test]
    fn rollback_preserves_backup_if_the_destination_changed_again() {
        let (base, replacement) = setup();
        let backup = replacement.staged().to_owned();
        let result = replacement.commit(|app| {
            fs::rename(app, base.path().join("moved"))?;
            fs::create_dir(app)?;
            Err(io::Error::other("Launch failed"))
        });
        assert!(
            result
                .unwrap_err()
                .to_string()
                .contains("Previous version saved")
        );
        assert_eq!(fs::read_to_string(backup.join("version")).unwrap(), "old");
        assert!(!base.path().join("installed/version").exists());
    }

    #[test]
    fn success_keeps_new_version_and_removes_staging_directory() {
        let (base, replacement) = setup();
        let stage = replacement.stage.path().to_owned();
        replacement.commit(|_| Ok(())).unwrap();
        assert!(!stage.exists());
        assert_eq!(
            fs::read_to_string(base.path().join("installed/version")).unwrap(),
            "new"
        );
    }
}
