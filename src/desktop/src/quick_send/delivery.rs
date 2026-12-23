//! A single building-wide request. Never resend after writing any part of
//! the message, even if the socket closes before the matching receipt.
use serde_json::{Value, json};
use std::{
    net::{Ipv4Addr, TcpStream},
    time::{Duration, Instant},
};
use tungstenite::{
    Message,
    client::{IntoClientRequest, client_with_config},
    protocol::WebSocketConfig,
};

const CONNECTION: &str = "Couldn’t connect. Check Droid Office and try again.";
const UNKNOWN: &str = "Delivery not confirmed. Check Mission Control before retrying.";
const ATTACHMENT: &str = "Couldn’t attach the image. Try again.";
pub type Image = std::sync::Arc<[u8]>;
pub const MAX_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_IMAGES: usize = 10;

fn check(prompt: &str, images: &[Image]) -> Result<(), String> {
    if prompt.trim().is_empty() && images.is_empty() {
        return Err("Enter a message or paste an image.".into());
    }
    if prompt.encode_utf16().count() > 20_000 {
        return Err("Shorten your message to 20,000 characters or fewer.".into());
    }
    if images.len() > MAX_IMAGES {
        return Err("Send up to 10 images at a time.".into());
    }
    if images.iter().any(|image| image.len() > MAX_BYTES) {
        return Err("Each image must be 25 MB or smaller.".into());
    }
    Ok(())
}

fn agent(timeout: Duration) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(timeout))
        .build();
    ureq::Agent::new_with_config(config)
}

struct Staged {
    origin: String,
    ids: Vec<String>,
}

impl Staged {
    fn upload(&mut self, image: &[u8], timeout: Duration) -> Result<(), String> {
        let mut response = agent(timeout)
            .post(format!(
                "{}/api/prompt/image?worker=orchestrator&name=Clipboard",
                self.origin
            ))
            .header("Origin", &self.origin)
            .header("Content-Type", "application/octet-stream")
            .send(image)
            .map_err(|_| ATTACHMENT)?;
        let data = response
            .body_mut()
            .with_config()
            .limit(65536)
            .read_to_vec()
            .map_err(|_| ATTACHMENT)?;
        let reply: Value = serde_json::from_slice(&data).map_err(|_| ATTACHMENT)?;
        if response.status() == 200
            && let Some(id) = reply["id"].as_str().filter(|id| {
                id.len() == 16
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            })
        {
            self.ids.push(id.into());
            return Ok(());
        }
        Err(reply["error"].as_str().unwrap_or(ATTACHMENT).into())
    }
}

impl Drop for Staged {
    fn drop(&mut self) {
        for id in &self.ids {
            let _ = agent(Duration::from_secs(2))
                .delete(format!(
                    "{}/api/prompt/image?worker=orchestrator&id={id}",
                    self.origin
                ))
                .header("Origin", &self.origin)
                .call();
        }
    }
}

fn receipt(reply: &Value, id: &str) -> Option<Result<(), String>> {
    if reply["t"] != "action.result" || reply["requestId"] != id {
        return None;
    }
    Some(
        if reply["ok"] == true && reply["workerId"] == "orchestrator" {
            Ok(())
        } else {
            Err(reply["error"].as_str().unwrap_or(UNKNOWN).into())
        },
    )
}

pub fn send(port: u16, prompt: &str, images: &[Image]) -> Result<(), String> {
    let prompt = prompt.trim();
    check(prompt, images)?;
    let deadline = Instant::now() + Duration::from_secs(15);
    let mut staged = Staged {
        origin: format!("http://127.0.0.1:{port}"),
        ids: vec![],
    };
    let mut request = format!("ws://127.0.0.1:{port}/ws?floor=@roof")
        .into_client_request()
        .map_err(|_| CONNECTION)?;
    request
        .headers_mut()
        .insert("Origin", staged.origin.parse().map_err(|_| CONNECTION)?);
    let stream =
        TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_secs(3))
            .map_err(|_| CONNECTION)?;
    let limit = |s: &TcpStream, why: &str| {
        let left = deadline.saturating_duration_since(Instant::now());
        s.set_read_timeout(Some(left))
            .and_then(|_| s.set_write_timeout(Some(left)))
            .map_err(|_| why.to_owned())
    };
    limit(&stream, CONNECTION)?;
    let config = WebSocketConfig::default().max_message_size(Some(16 * 1024 * 1024));
    let (mut socket, _) =
        client_with_config(request, stream, Some(config)).map_err(|_| CONNECTION)?;
    let id = uuid::Uuid::new_v4().to_string();
    let mut attempted = false;
    loop {
        let why = if attempted { UNKNOWN } else { CONNECTION };
        limit(socket.get_ref(), why)?;
        let frame = socket.read().map_err(|_| why)?;
        if !matches!(frame, Message::Text(_) | Message::Binary(_)) {
            continue;
        }
        let reply: Value = serde_json::from_slice(&frame.into_data()).map_err(|_| why)?;
        if !attempted && reply["t"] == "welcome" {
            for image in images {
                let left = deadline
                    .checked_duration_since(Instant::now())
                    .ok_or(CONNECTION)?;
                staged.upload(image, left)?;
            }
            limit(socket.get_ref(), CONNECTION)?;
            let body=json!({"t":"orchestrator.prompt","requestId":id,"prompt":prompt,"images":staged.ids}).to_string();
            // The server owns all images from the first write attempt onwards.
            staged.ids.clear();
            attempted = true;
            socket
                .send(Message::Text(body.into()))
                .map_err(|_| UNKNOWN)?;
        } else if attempted && let Some(result) = receipt(&reply, &id) {
            let _ = socket.close(None);
            return result;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn delivery_requires_the_same_request_and_worker() {
        let mut reply =
            json!({"t":"action.result","requestId":"a","workerId":"orchestrator","ok":true});
        assert_eq!(receipt(&reply, "b"), None);
        assert_eq!(receipt(&reply, "a"), Some(Ok(())));
        reply["workerId"] = json!("other");
        assert_eq!(receipt(&reply, "a"), Some(Err(UNKNOWN.into())));
        reply["ok"] = json!(false);
        reply["error"] = json!("Orchestrator is off");
        assert_eq!(
            receipt(&reply, "a"),
            Some(Err("Orchestrator is off".into()))
        );
    }
    #[test]
    fn a_closed_socket_after_submission_is_uncertain() {
        use std::{net::TcpListener, thread};
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut socket = tungstenite::accept(stream).unwrap();
            socket.send(Message::text(r#"{"t":"welcome"}"#)).unwrap();
            let frame = socket.read().unwrap();
            let prompt: Value = serde_json::from_slice(&frame.into_data()).unwrap();
            assert_eq!(prompt["t"], "orchestrator.prompt");
            assert_eq!(prompt["prompt"], "Plan the release");
            socket.close(None).unwrap();
        });
        let result = send(port, "Plan the release", &[]);
        server.join().unwrap();
        assert_eq!(result, Err(UNKNOWN.into()));
    }

    #[test]
    fn limits_follow_utf16_and_allow_image_only() {
        assert!(check(&"🔥".repeat(10_000), &[]).is_ok());
        assert!(check(&"🔥".repeat(10_001), &[]).is_err());
        assert!(check(" ", &[]).is_err());
        assert!(check("", &[vec![1].into()]).is_ok());
        assert!(check("", &vec![vec![1].into(); 11]).is_err());
    }
}
