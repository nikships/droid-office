use serde::Serialize;
use serde_json::Value;
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub office_dir: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    pub menu_bar_explained: bool,
    pub notify: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub companion_bounds: Option<Value>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            office_dir: None,
            port: None,
            menu_bar_explained: false,
            notify: true,
            companion_bounds: None,
        }
    }
}

fn read_json(file: &Path) -> Value {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

impl Settings {
    pub fn load(data: &Path) -> Self {
        // Parse independently so a corrupt window field can't discard the selected office.
        let raw = read_json(&data.join("settings.json"));
        Self {
            office_dir: raw["officeDir"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(PathBuf::from),
            port: raw["port"]
                .as_u64()
                .and_then(|p| u16::try_from(p).ok())
                .filter(|p| *p != 0),
            menu_bar_explained: raw["menuBarExplained"] == true,
            notify: raw["notify"] != false,
            companion_bounds: raw
                .get("companionBounds")
                .filter(|b| b.is_object())
                .cloned(),
        }
    }

    pub fn save(&self, data: &Path) -> io::Result<()> {
        write_json(&data.join("settings.json"), self)
    }
}

// The separate Quick Send process may read while the host is publishing its endpoint.
pub(super) fn write_json(file: &Path, value: &impl Serialize) -> io::Result<()> {
    let dir = file.parent().unwrap();
    fs::create_dir_all(dir)?;
    let mut out = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer_pretty(&mut out, value)?;
    out.write_all(b"\n")?;
    out.persist(file)?;
    Ok(())
}

pub fn default_office_dir() -> PathBuf {
    env::home_dir()
        .expect("No home directory")
        .join("droid-office")
}

pub(super) fn is_project(dir: &Path) -> bool {
    let Ok(abs) = std::path::absolute(dir) else {
        return false;
    };
    if abs == default_office_dir() {
        return false;
    }
    let data = dir.join(".droid-office");
    data.join("local-floor.json").is_file()
        || read_json(&data.join("floors.json"))
            .as_array()
            .is_some_and(|floors| {
                floors.iter().any(|f| {
                    f["dir"]
                        .as_str()
                        .and_then(|s| std::path::absolute(s).ok())
                        .as_ref()
                        == Some(&abs)
                })
            })
}
