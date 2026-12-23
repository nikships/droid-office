//! Validate the release and every redirect independently. Only a verified,
//! notarized staged bundle can enter the replacement path in the installer.
use super::*;
use sha2::{Digest, Sha256};
use url::Url;
const TEAM: &str = "NW6B3R27LQ";
const BUNDLE: &str = "com.droidproxy.app";
fn trusted(raw: &str) -> Result<Value, String> {
    let url = Url::parse(raw).map_err(|_| "Invalid DroidProxy download link")?;
    if url.scheme() != "https"
        || !matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "api.github.com"
                    | "objects.githubusercontent.com"
                    | "release-assets.githubusercontent.com"
            )
        )
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err(format!(
            "Refused to download DroidProxy from {}://{}",
            url.scheme(),
            url.host_str().unwrap_or_default()
        ));
    }
    Ok(json!(url.as_str()))
}
fn release(p: &Value) -> Result<Value, String> {
    let tag = text(p, "tag_name");
    let version = tag.strip_prefix(['v', 'V']).unwrap_or(tag);
    if !version
        .split('.')
        .all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(
            "GitHub's newest DroidProxy release has no version the office understands".into(),
        );
    }
    let asset = |name: &str| {
        let err = || format!("DroidProxy {version} has no {name} on GitHub");
        let a = list(&p["assets"])
            .iter()
            .find(|a| a["name"] == name)
            .ok_or_else(err)?;
        let u = text(a, "browser_download_url");
        if !u.starts_with("https://github.com/nikships/droidproxy/releases/download/") {
            return Err(err());
        }
        trusted(u)
    };
    Ok(
        json!({"version":version,"zip":asset("DroidProxy-arm64.zip")?,"sha256":asset("DroidProxy-arm64.zip.sha256")?}),
    )
}
fn verified(p: &Value) -> Result<Value, String> {
    match text(p, "stage") {
        "bundle" => {
            let id = p["id"].as_str().unwrap_or("missing");
            if id != BUNDLE {
                return Err(format!(
                    "The download isn't DroidProxy (its bundle id is {id})"
                ));
            }
        }
        "signature" => {
            if p["code"] != 0 {
                return Err("The download's code signature doesn't verify (codesign --verify --deep --strict)".into());
            }
        }
        "team" => {
            let team = text(p, "stderr")
                .lines()
                .chain(text(p, "stdout").lines())
                .find_map(|line| line.strip_prefix("TeamIdentifier="))
                .unwrap_or("unknown");
            if team != TEAM || p["code"] != 0 {
                return Err(format!(
                    "The download is signed by team {team}, not DroidProxy's ({TEAM})"
                ));
            }
        }
        "notary" => {
            if p["code"] != 0
                || !text(p, "stderr")
                    .lines()
                    .chain(text(p, "stdout").lines())
                    .any(|line| line.trim() == "source=Notarized Developer ID")
            {
                return Err("The download isn't notarized by Apple (spctl -a -t exec)".into());
            }
        }
        _ => return Err("Unknown verification stage".into()),
    }
    Ok(Value::Null)
}
fn checksum(s: &str) -> Option<String> {
    s.split_whitespace()
        .next()
        .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_ascii_lowercase)
}
pub(super) fn call(a: &str, p: &Value) -> Result<Value, String> {
    match a {
        "install.release" => release(p),
        "install.trusted" => trusted(text(p, "url")),
        "install.sha" => Ok(json!(checksum(text(p, "sha")))),
        "install.digest" => {
            let mut file = fs::File::open(text(p, "path")).map_err(|e| e.to_string())?;
            let mut h = Sha256::new();
            io::copy(&mut file, &mut h).map_err(|e| e.to_string())?;
            Ok(json!(format!("{:x}", h.finalize()) == text(p, "expected")))
        }
        "install.verify" => verified(p),
        _ => Err("Unknown install operation".into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hosts_are_exact_and_no_embedded_credentials() {
        for url in [
            "https://user@github.com/path",
            "https://github.com:8443/path",
            "https://github.com.example.org/path",
            "https://example.org/github.com",
        ] {
            assert!(trusted(url).is_err());
        }
        assert!(trusted("https://release-assets.githubusercontent.com/asset?sig=x").is_ok());
    }
}
