use super::*;
use url::{Position, Url};

fn loopback(ip: &str) -> bool {
    matches!(ip, "127.0.0.1" | "::1" | "::ffff:127.0.0.1")
}
fn numeric(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.bytes().all(|c| c.is_ascii_digit())
}
fn ipv4_tail<'a>(ip: &'a str, prefix: &str) -> Option<&'a str> {
    let mut parts = ip.strip_prefix(prefix)?.split('.');
    let second = parts.next()?;
    (numeric(second, 3)
        && numeric(parts.next()?, 3)
        && numeric(parts.next()?, 3)
        && parts.next().is_none())
    .then_some(second)
}
pub(super) fn tailnet(ip: &str) -> bool {
    ipv4_tail(ip, "100.")
        .and_then(|s| s.parse::<u8>().ok())
        .is_some_and(|v| (64..=127).contains(&v))
}
fn local_host(input: &str) -> bool {
    let host = input.trim_matches(whitespace);
    let name = match host.rsplit_once(':') {
        Some((name, port)) if numeric(port, 5) => name,
        _ => host,
    };
    name.eq_ignore_ascii_case("localhost") || name == "[::1]" || ipv4_tail(name, "127.").is_some()
}
fn local(p: &Value) -> bool {
    p["guest"] != true
        && p["proxied"] != true
        && (p["desktop"] == true || loopback(text(p, "remote")))
}
fn owner(p: &Value) -> bool {
    local(p) && local_host(text(p, "host"))
}
pub(super) fn rebound(p: &Value) -> bool {
    local(p) && !local_host(text(p, "host"))
}
fn token_ok(p: &Value) -> bool {
    let candidate = text(p, "candidate");
    let token = text(p, "token");
    !candidate.is_empty()
        && !token.is_empty()
        && bool::from(Sha256::digest(candidate).ct_eq(&Sha256::digest(token)))
}
pub(super) fn allowed(p: &Value) -> bool {
    p["guest"] != true && (owner(p) || token_ok(p))
}
pub(super) fn bearer(p: &Value) -> Option<&str> {
    let (scheme, rest) = text(p, "authorization").split_once(whitespace)?;
    let token = rest.trim_matches(whitespace);
    (scheme.eq_ignore_ascii_case("bearer") && !token.is_empty() && !token.contains(whitespace))
        .then_some(token)
}
fn same_origin(p: &Value) -> bool {
    let forwarded = text(p, "forwardedHost");
    let host = if p["trustProxy"] == true && !forwarded.is_empty() {
        forwarded
    } else {
        text(p, "host")
    };
    !host.is_empty()
        && Url::parse(text(p, "origin"))
            .is_ok_and(|origin| &origin[Position::BeforeHost..Position::AfterPort] == host)
}

// Serve and Funnel both dial loopback. Only the configured listener decides
// which transport handled the request; never infer that from a client header.
fn ingress(p: &Value) -> bool {
    let expected = text(p, "expected");
    let origin = text(p, "origin");
    if !loopback(text(p, "remote")) || (!origin.is_empty() && origin != expected) {
        return false;
    }
    let Ok(url) = Url::parse(expected) else {
        return false;
    };
    if url.host().is_none() || &url[Position::BeforeHost..Position::AfterPort] != text(p, "host") {
        return false;
    }
    match text(p, "transport") {
        "guest" => true,
        "serve" => {
            if p["funnel"] == true {
                return false;
            }
            let owner = text(p, "owner");
            owner.is_empty()
                || p["login"].is_null()
                || p["login"].as_str().is_some_and(|login| {
                    login.is_empty()
                        || login.trim_matches(whitespace).to_lowercase() == owner.to_lowercase()
                })
        }
        _ => false,
    }
}

pub(super) fn call(action: &str, p: &Value) -> Reply {
    let no_origin = text(p, "origin").is_empty();
    Ok(match action {
        "ingress" => json!(ingress(p)),
        "local" => json!(local(p)),
        "loopback" => json!(loopback(text(p, "remote"))),
        "localHost" => json!(local_host(text(p, "host"))),
        "rebound" => json!(rebound(p)),
        "tokenOk" => json!(token_ok(p)),
        "allowed" => json!(allowed(p)),
        "bearer" => json!(bearer(p)),
        "tailnet" => json!(tailnet(text(p, "address"))),
        "sameOrigin" => json!(same_origin(p)),
        "ownerPage" => json!(
            owner(p)
                && bearer(p).is_none()
                && (same_origin(p) || (no_origin && p["site"] == "same-origin"))
        ),
        "statusRequest" => json!(owner(p) && no_origin),
        "addresses" => {
            let tailscale = p["tailscale"] == true;
            let mut addresses = p["interfaces"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|a| {
                    a["family"] == "IPv4"
                        && a["internal"] == false
                        && tailnet(text(a, "address")) == tailscale
                })
                .collect::<Vec<_>>();
            if !tailscale {
                addresses.sort_by_key(|a| a["name"] != "en0");
            }
            json!(
                addresses
                    .iter()
                    .map(|a| text(a, "address"))
                    .collect::<Vec<_>>()
            )
        }
        _ => return Err("unknown access action".into()),
    })
}
