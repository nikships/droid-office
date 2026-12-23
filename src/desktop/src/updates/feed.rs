use std::{
    fs::File,
    io::{self, Read, Write},
    process::{Command, Stdio},
    sync::mpsc::Sender,
};

use super::Event;
#[path = "../package/hash.rs"]
mod hash;

const RELEASES: &str = "https://github.com/nikships/droid-office/releases";
const ZIP_LIMIT: u64 = 1024 * 1024 * 1024;

#[derive(Clone, Debug)]
pub(super) struct Offer {
    pub version: String,
    pub digest: String,
    size: u64,
}

fn version(s: &str) -> io::Result<[u32; 3]> {
    let mut parts = s.split('.');
    let mut numbers = [0; 3];
    for n in &mut numbers {
        let part = parts.next().unwrap_or_default();
        *n = part
            .parse()
            .map_err(|_| io::Error::other("Invalid release version"))?;
        if n.to_string() != part {
            return Err(io::Error::other("Invalid release version"));
        }
    }
    if parts.next().is_some() {
        return Err(io::Error::other("Invalid release version"));
    }
    Ok(numbers)
}

pub(super) fn newer(candidate: &str, current: &str) -> io::Result<bool> {
    Ok(version(candidate)? > version(current)?)
}

impl Offer {
    fn filename(&self) -> String {
        format!("Droid-Office-{}-arm64.zip", self.version)
    }

    // Read only our release job's scalar fields. Never use a URL or filesystem
    // path from the network, even if a newer release changes the feed format.
    pub(super) fn parse(feed: &str, current: &str) -> io::Result<Option<Self>> {
        let field = |key: &str| {
            let mut matches = feed.lines().filter_map(|line| line.strip_prefix(key));
            let value = matches.next().map(str::trim).unwrap_or_default();
            if value.is_empty() || matches.next().is_some() {
                return Err(io::Error::other(format!(
                    "Invalid update metadata for {key}"
                )));
            }
            Ok(value)
        };
        let candidate = field("version:")?;
        if !newer(candidate, current)? {
            return Ok(None);
        }
        let offer = Self {
            version: candidate.to_owned(),
            digest: field("sha512:")?.to_owned(),
            size: feed
                .lines()
                .find_map(|s| s.strip_prefix("    size: ")?.trim().parse().ok())
                .unwrap_or(0),
        };
        if field("path:")? != offer.filename()
            || offer.size > ZIP_LIMIT
            || offer.digest.len() != 88
            || !offer.digest.ends_with("==")
            || !offer
                .digest
                .bytes()
                .take(86)
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/'))
        {
            return Err(io::Error::other("Invalid Mac update metadata"));
        }
        Ok(Some(offer))
    }

    pub(super) fn check(current: &str) -> io::Result<Option<Self>> {
        let mut data = Vec::new();
        fetch(
            format!("{RELEASES}/latest/download/latest-mac.yml"),
            64 * 1024,
            &mut data,
            |_| true,
        )?;
        let feed = std::str::from_utf8(&data).map_err(io::Error::other)?;
        Self::parse(feed, current)
    }

    pub(super) fn download(&self, events: &Sender<io::Result<Event>>) -> io::Result<File> {
        let mut file = tempfile::tempfile()?;
        // Android-only releases carry forward the previous Mac asset unchanged.
        let url = format!("{RELEASES}/latest/download/{}", self.filename());
        fetch(url, ZIP_LIMIT, &mut file, |received| {
            events
                .send(Ok(Event::Progress(received, self.size)))
                .is_ok()
        })?;
        verify_digest(&mut file, &self.digest)?;
        Ok(file)
    }
}

fn fetch(
    url: String,
    limit: u64,
    out: &mut impl Write,
    mut progress: impl FnMut(u64) -> bool,
) -> io::Result<()> {
    // -q comes first so a user's .curlrc cannot redirect output or turn off TLS.
    let mut child = Command::new("/usr/bin/curl")
        .args([
            "-q",
            "--fail",
            "--silent",
            "--location",
            "--proto",
            "=https",
            "--connect-timeout",
            "15",
            "--max-time",
            if limit == ZIP_LIMIT { "900" } else { "30" },
            "--max-filesize",
            &limit.to_string(),
            &url,
        ])
        .stdout(Stdio::piped())
        .spawn()?;
    let mut stream = child.stdout.take().unwrap();
    let result = (|| {
        let mut received = 0;
        let mut last = 0;
        let mut buf = [0u8; 65536];
        loop {
            let n = stream.read(&mut buf)?;
            if n == 0 {
                return Ok(());
            }
            received += n as u64;
            if received > limit {
                return Err(io::Error::other("Update download exceeds size limit"));
            }
            if last == 0 || received - last >= 256 * 1024 {
                last = received;
                if !progress(received) {
                    return Err(io::Error::other("Download cancelled"));
                }
            }
            out.write_all(&buf[..n])?;
        }
    })();
    if result.is_err() {
        let _ = child.kill();
    }
    let status = child.wait()?;
    result?;
    if !status.success() {
        return Err(io::Error::other(format!(
            "Could not download the update ({status}). Check your connection and try again."
        )));
    }
    Ok(())
}

fn verify_digest(file: &mut File, digest: &str) -> io::Result<()> {
    if hash::checksum(file)? != digest {
        return Err(io::Error::other("Update checksum mismatch"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Seek;
    #[test]
    fn verifies_the_same_open_file_and_rewinds_for_installation() {
        let mut file = tempfile::tempfile().unwrap();
        let digest = "z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==";
        verify_digest(&mut file, digest).unwrap();
        file.write_all(b"modified").unwrap();
        assert!(verify_digest(&mut file, digest).is_err());
        file.set_len(0).unwrap();
        verify_digest(&mut file, digest).unwrap();
        assert_eq!(file.stream_position().unwrap(), 0);
    }
}
