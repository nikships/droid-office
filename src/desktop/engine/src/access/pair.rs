//! Pairing data is produced only for the owner route. Never derive an
//! advertised URL from the request Host or from WebSocket client input.
use super::*;
use std::sync::OnceLock;

pub(super) fn machine_name(fallback: &str) -> String {
    static NAME: OnceLock<String> = OnceLock::new();
    NAME.get_or_init(|| {
        #[cfg(target_os = "macos")]
        if let Ok(out) = crate::building::process::run(
            std::process::Command::new("/usr/sbin/scutil").args(["--get", "ComputerName"]),
            std::time::Duration::from_secs(1),
            4096,
            false,
        ) && out.status.success()
        {
            let name = String::from_utf8_lossy(&out.stdout);
            if !name.trim().is_empty() {
                return name.trim().to_owned();
            }
        }
        let name = if fallback.to_ascii_lowercase().ends_with(".local") {
            &fallback[..fallback.len() - 6]
        } else {
            fallback
        };
        if name.is_empty() {
            "Droid Office".into()
        } else {
            name.into()
        }
    })
    .clone()
}
fn encode(value: &str) -> String {
    // Match the iPhone, Android and shared dashboard RFC 3986 encoders.
    const HEX: &[u8] = b"0123456789ABCDEF";
    let mut out = String::new();
    for ch in value.bytes() {
        if ch.is_ascii_alphanumeric() || matches!(ch, b'.' | b'_' | b'-' | b'~') {
            out.push(ch as char);
        } else {
            out.push('%');
            out.push(HEX[(ch >> 4) as usize] as char);
            out.push(HEX[(ch & 15) as usize] as char);
        }
    }
    out
}
pub(super) fn state(p: &Value, devices: Value) -> Value {
    let https = if p["disabled"] == true {
        json!({"on":false,"status":"off","locked":"Tailscale HTTPS is disabled by DROID_OFFICE_TAILNET_HTTPS=off."})
    } else {
        p["https"].clone()
    };
    let addresses = devices::addresses(text(&https, "origin"));
    let local = format!(
        "{}://localhost:{}",
        if p["tls"] == true { "https" } else { "http" },
        p["port"]
    );
    let mut state = json!({"office":p["office"],"companion":p["companion"],"https":https,"local":local,"reachable":false,"tailscale":p["tailscale"],"addresses":addresses,"devices":devices});
    if let Some(url) = addresses[0]["url"].as_str() {
        state["reachable"] = json!(true);
        state["link"] = json!(format!(
            "droidoffice://pair?v=1&name={}&t={}&u={}",
            encode(text(&p["office"], "name")),
            encode(text(p, "token")),
            encode(url)
        ));
    } else {
        let reason=https["locked"].as_str().or_else(||https["reason"].as_str()).unwrap_or(if https["on"]==true{
            "Tailscale HTTPS is not ready. Start Tailscale on both devices and check HTTPS in the Web companion window."
        }else{
            "Tailscale HTTPS is off. Turn it on in the Web companion window to pair phones or browsers."
        });
        if !reason.is_empty() {
            state["reason"] = json!(reason);
        }
    }
    state
}
pub(super) fn response(p: &Value, issued: Value) -> Value {
    if issued.is_null() {
        return json!({"status":409,"body":{"error":"Too many devices are paired with this office. Forget one in ⚙️ Settings → Phone & web first."}});
    }
    let device = &issued["device"];
    let mut out = json!({"status":200,"name":device["name"],"body":{"deviceId":device["id"],"token":issued["token"],"office":p["office"]}});
    if p["kind"] == "browser" {
        out["body"]["device"] = device.clone();
    }
    out
}
pub(super) fn refusal(p: &Value) -> Value {
    if p["unpaired"] == true {
        return json!({"error":"This device is not paired with the office any more. Pair it again from ⚙️ Settings → Phone & web."});
    }
    let hint = "Open the join link from the office’s terminal (it prints a QR code on startup).";
    if p["api"] == true {
        return json!({"error":format!("This office needs its join link (?t=). {hint}")});
    }
    json!({"headers":{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","x-frame-options":"DENY","referrer-policy":"no-referrer"},"html":include_str!("join.html").replace("{hint}",hint)})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejected_origins_never_receive_a_pairing_token() {
        let mut p = json!({"office":{"name":"Nikhil’s Mac !"},"token":"secret","https":{"origin":"https://example.org"},"port":4600});
        assert!(!state(&p, json!([])).to_string().contains("secret"));
        p["https"]["origin"] = json!("https://box.ts.net:8443");
        assert_eq!(
            state(&p, json!([]))["link"],
            "droidoffice://pair?v=1&name=Nikhil%E2%80%99s%20Mac%20%21&t=secret&u=https%3A%2F%2Fbox.ts.net%3A8443"
        );
        p["disabled"] = json!(true);
        assert!(!state(&p, json!([])).to_string().contains("secret"));
    }
    #[test]
    fn browser_metadata_requires_an_explicit_browser_pairing() {
        let issued = json!({"device":{"id":"a","name":"chrome"},"token":"t"});
        assert!(
            response(&json!({}), issued.clone())["body"]
                .get("device")
                .is_none()
        );
        assert_eq!(
            response(&json!({"kind":"browser"}), issued)["body"]["device"]["id"],
            "a"
        );
        assert_eq!(response(&json!({}), Value::Null)["status"], 409);
    }
}
