//! Only provider-specific code constructs requests. A callback is used instead
//! of this transport when callers supply their own fetch or cancellation token.
use super::{Value, json, text};
use std::time::Duration;
use ureq::{
    Agent,
    tls::{RootCerts, TlsConfig, TlsProvider},
};

fn send(req: &Value) -> Result<Value, ureq::Error> {
    let timeout =
        Duration::from_millis(req["timeoutMs"].as_u64().unwrap_or(12000).clamp(1, 120000));
    let limit = req["limit"].as_u64().unwrap_or(256 * 1024);
    let agent = Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .proxy(None)
        .timeout_global(Some(timeout))
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .new_agent();
    let mut builder = ureq::http::Request::builder()
        .uri(text(&req["url"]))
        .method(text(&req["method"]));
    if let Some(headers) = req["headers"].as_object() {
        for (key, v) in headers {
            builder = builder.header(key.as_str(), text(v));
        }
    }
    let mut response = agent.run(builder.body(text(&req["body"]))?)?;
    let status = response.status().as_u16();
    let retry = response
        .headers()
        .get("retry-after")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.parse::<f64>().ok());
    if response.body().content_length().is_some_and(|n| n > limit) {
        return Err(ureq::Error::BodyExceedsLimit(limit));
    }
    let bytes = response
        .body_mut()
        .with_config()
        .limit(limit)
        .read_to_vec()?;
    Ok(json!({"status":status,"retryAfter":retry,"raw":String::from_utf8_lossy(&bytes)}))
}

pub(super) fn request(req: &Value) -> Value {
    if !text(&req["url"]).starts_with("https://") {
        return json!({"error":"Invalid endpoint"});
    }
    // Never render a transport error: some include request URL or header data.
    match send(req) {
        Ok(res) if matches!(res["status"].as_u64(), Some(300..=399)) => {
            json!({"error":"Redirect refused"})
        }
        Ok(res) => res,
        Err(ureq::Error::Timeout(_)) => json!({"timeout":true}),
        Err(ureq::Error::BodyExceedsLimit(_)) => json!({"oversize":true}),
        Err(_) => json!({"error":"Request failed"}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
        time::Instant,
    };

    fn local(method: &str, status: &str, headers: &str, body: &str) -> Result<Value, ureq::Error> {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = server.local_addr().unwrap();
        let response = format!("HTTP/1.1 {status}\r\nConnection: close\r\n{headers}\r\n\r\n{body}");
        let task = thread::spawn(move || {
            server.set_nonblocking(true).unwrap();
            let start = Instant::now();
            let mut stream = loop {
                if let Ok((stream, _)) = server.accept() {
                    break stream;
                }
                assert!(
                    start.elapsed() < Duration::from_secs(4),
                    "no loopback request"
                );
                thread::sleep(Duration::from_millis(5));
            };
            stream
                .set_read_timeout(Some(Duration::from_secs(4)))
                .unwrap();
            let mut received = Vec::new();
            let mut buf = [0; 4096];
            loop {
                let n = stream.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                received.extend_from_slice(&buf[..n]);
                if received.windows(4).any(|w| w == b"\r\n\r\n")
                    && (!received.starts_with(b"POST") || received.ends_with(b"{}"))
                {
                    break;
                }
            }
            let _ = stream.write_all(response.as_bytes());
            String::from_utf8(received).unwrap()
        });
        let mut req = json!({"method":method,"url":format!("http://{addr}/api"),"headers":{"accept":"application/json"},"limit":8,"timeoutMs":3000});
        if method == "POST" {
            req["body"] = json!("{}")
        }
        let response = send(&req);
        let received = task.join().unwrap();
        assert!(received.starts_with(&format!("{method} /api ")));
        response
    }
    #[test]
    fn bounded_transport_does_not_follow_redirects() {
        assert_eq!(
            local(
                "GET",
                "429 Too Many Requests",
                "Content-Length: 2\r\nRetry-After: 42",
                "{}"
            )
            .unwrap(),
            json!({"status":429,"retryAfter":42.0,"raw":"{}"})
        );
        assert_eq!(
            local(
                "POST",
                "302 Found",
                "Location: /elsewhere\r\nContent-Length: 0",
                ""
            )
            .unwrap()["status"],
            302
        );
        assert!(matches!(
            local("GET", "200 OK", "Content-Length: 9", "123456789"),
            Err(ureq::Error::BodyExceedsLimit(_))
        ));
        assert!(matches!(
            local(
                "GET",
                "200 OK",
                "Transfer-Encoding: chunked",
                "9\r\n123456789\r\n0\r\n\r\n"
            ),
            Err(ureq::Error::BodyExceedsLimit(_))
        ));
        assert!(request(&json!({"url":"http://127.0.0.1"}))["error"].is_string());
    }
}
