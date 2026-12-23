use base64::{Engine, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha512};
use std::{
    fs::File,
    io::{self, Seek},
};

/// latest-mac.yml uses the base64 representation of the raw SHA-512 digest.
/// Both the packager and installer stream the exact ZIP using this code.
pub fn checksum(archive: &mut File) -> io::Result<String> {
    archive.rewind()?;
    let mut hash = Sha512::new();
    io::copy(archive, &mut hash)?;
    archive.rewind()?;
    Ok(STANDARD.encode(hash.finalize()))
}
