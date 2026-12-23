//! App-owned loopback listeners for hooks, tools and Tailscale. The public
//! listener never exposes the private instance of the HTTP callback adapter.
//! Hooks are bounded requests. MCP and preview bodies stream with backpressure.
#[path = "ingress_stream.rs"]
mod stream;
use http_body_util::{BodyExt, Full, Limited, combinators::UnsyncBoxBody};
use hyper::{
    Method, Request, Response, StatusCode,
    body::{Bytes, Incoming},
    client::conn::http1 as client,
    header,
    server::conn::http1 as server,
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{Value, json};
use std::{
    convert::Infallible,
    error::Error,
    fs,
    future::Future,
    io::{self, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    pin::Pin,
    sync::Arc,
    thread,
    time::Duration,
};
use tokio::{
    net::UnixStream,
    sync::{Semaphore, oneshot},
    time::timeout,
};

pub type Failure = Box<dyn Error + Send + Sync>;
pub type Body = UnsyncBoxBody<Bytes, Failure>;
type Http = Response<Body>;
pub type HookReply = Pin<Box<dyn Future<Output = Result<Option<String>, ()>> + Send>>;
pub type Hook = Arc<dyn Fn(String) -> HookReply + Send + Sync>;

#[derive(Clone)]
enum Kind {
    Tools(Hook),
    Serve,
    Guest,
    RemoteMcp,
}

pub struct AgentListener {
    port: u16,
    stop: Option<oneshot::Sender<()>>,
    worker: Option<thread::JoinHandle<()>>,
}

impl AgentListener {
    pub fn port(&self) -> u16 {
        self.port
    }
    pub fn bind(data: &Path, tools: PathBuf, hook: Hook) -> io::Result<Self> {
        let file = data.join("hook-port");
        let saved = fs::read_to_string(&file)
            .ok()
            .and_then(|s| s.trim().parse::<u16>().ok())
            .unwrap_or(0);
        let socket = TcpListener::bind(("127.0.0.1", saved))
            .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))?;
        let listener = Self::start(socket, tools, Kind::Tools(hook))?;
        let port = listener.port;
        let mut tmp = tempfile::NamedTempFile::new_in(data)?;
        write!(tmp, "{port}")?;
        tmp.persist(file)?;
        Ok(listener)
    }
    pub fn gateway(path: PathBuf, service: &str, ports: &[u16]) -> io::Result<Self> {
        let kind = match service {
            "serve" => Kind::Serve,
            "guest" => Kind::Guest,
            "mcp" => Kind::RemoteMcp,
            _ => return Err(io::Error::other("Unknown office gateway")),
        };
        for &port in ports {
            match TcpListener::bind(("127.0.0.1", port)) {
                Ok(socket) => return Self::start(socket, path, kind),
                Err(e) if port != 0 && e.kind() == io::ErrorKind::AddrInUse => continue,
                Err(e) => return Err(e),
            }
        }
        Err(io::Error::new(
            io::ErrorKind::AddrInUse,
            "No available port",
        ))
    }
    fn start(socket: TcpListener, tools: PathBuf, kind: Kind) -> io::Result<Self> {
        let port = socket.local_addr()?.port();
        socket.set_nonblocking(true)?;
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?;
        let (stop, mut shutdown) = oneshot::channel();
        let worker = thread::Builder::new()
            .name("office-hooks".into())
            .spawn(move || {
                runtime.block_on(async move {
                    let Ok(listener) = tokio::net::TcpListener::from_std(socket) else {
                        return;
                    };
                    let permits = Arc::new(Semaphore::new(128));
                    loop {
                        let socket = tokio::select! {
                            _=&mut shutdown=>break,
                            result=listener.accept()=>result,
                        };
                        let Ok((stream, peer)) = socket else {
                            tokio::time::sleep(Duration::from_millis(50)).await;
                            continue;
                        };
                        let Ok(permit) = permits.clone().try_acquire_owned() else {
                            continue;
                        };
                        if peer.ip() != std::net::Ipv4Addr::LOCALHOST {
                            continue;
                        }
                        let tools = tools.clone();
                        let kind = kind.clone();
                        tokio::spawn(async move {
                            let _permit = permit;
                            let service =
                                service_fn(move |req| route(req, tools.clone(), kind.clone()));
                            let _ = server::Builder::new()
                                .timer(TokioTimer::new())
                                .header_read_timeout(Duration::from_secs(10))
                                .serve_connection(TokioIo::new(stream), service)
                                .with_upgrades()
                                .await;
                        });
                    }
                });
            })?;
        Ok(Self {
            port,
            stop: Some(stop),
            worker: Some(worker),
        })
    }
    pub fn close(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
impl Drop for AgentListener {
    fn drop(&mut self) {
        self.close();
    }
}

fn reply(status: StatusCode, body: &str) -> Http {
    let mut out = Response::new(
        Full::new(Bytes::copy_from_slice(body.as_bytes()))
            .map_err(|never| match never {})
            .boxed_unsync(),
    );
    *out.status_mut() = status;
    out.headers_mut().insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static(if body.is_empty() {
            "text/plain"
        } else {
            "application/json"
        }),
    );
    out.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    out
}

async fn route(req: Request<Incoming>, tools: PathBuf, kind: Kind) -> Result<Http, Infallible> {
    if req.method() == Method::CONNECT
        || req.uri().authority().is_some()
        || (matches!(&kind, Kind::Tools(_) | Kind::RemoteMcp)
            && req.headers().contains_key(header::UPGRADE))
        || req.headers().get_all(header::HOST).iter().count() != 1
    {
        return Ok(reply(StatusCode::BAD_REQUEST, "{}"));
    }
    for name in ["authorization", "origin", "tailscale-user-login"] {
        if req.headers().get_all(name).iter().count() > 1 {
            return Ok(reply(StatusCode::BAD_REQUEST, "{}"));
        }
    }
    let Kind::Tools(hook) = kind else {
        // The private endpoint is fixed at bind time. Only the selected
        // service sees this request and it still checks identity and scope
        // before a response or WebSocket handshake is returned.
        return Ok(forward(req, &tools, matches!(kind, Kind::Guest))
            .await
            .unwrap_or_else(|_| reply(StatusCode::BAD_GATEWAY, "{}")));
    };
    let path = req.uri().path();
    if path == "/office/mcp" || path.starts_with("/office/preview/") {
        return Ok(forward(req, &tools, false)
            .await
            .unwrap_or_else(|_| reply(StatusCode::BAD_GATEWAY, "{}")));
    }
    if req.method() != Method::POST || path != "/hooks/droid" {
        return Ok(reply(StatusCode::NOT_FOUND, r#"{"ok":false}"#));
    }
    let (head, body) = req.into_parts();
    let bearer = head
        .headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let token = match bearer.split_once(char::is_whitespace) {
        Some((scheme, token)) if scheme.eq_ignore_ascii_case("bearer") => token.trim_start(),
        _ => bearer,
    };
    if token.is_empty() || head.headers.get_all(header::AUTHORIZATION).iter().count() != 1 {
        return Ok(reply(StatusCode::UNAUTHORIZED, "{}"));
    }
    let params = url::form_urlencoded::parse(head.uri.query().unwrap_or_default().as_bytes());
    let value = |name: &str| {
        params
            .clone()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default()
    };
    let worker = value("worker");
    let event = value("event");
    let version = value("v").parse::<u32>().unwrap_or_default();
    let Ok(Ok(payload)) = timeout(
        Duration::from_secs(15),
        Limited::new(body, 1024 * 1024).collect(),
    )
    .await
    else {
        return Ok(reply(StatusCode::BAD_REQUEST, r#"{"ok":false}"#));
    };
    let bytes = payload.to_bytes();
    let payload: Value = if bytes.is_empty() {
        json!({})
    } else if let Ok(parsed) = serde_json::from_slice(&bytes) {
        parsed
    } else {
        return Ok(reply(StatusCode::BAD_REQUEST, r#"{"ok":false}"#));
    };
    let input =
        json!({"worker":worker,"token":token,"event":event,"version":version,"payload":payload});
    Ok(match hook(input.to_string()).await {
        Ok(Some(body)) => reply(StatusCode::OK, &body),
        Ok(None) => reply(StatusCode::UNAUTHORIZED, "{}"),
        Err(()) => reply(StatusCode::SERVICE_UNAVAILABLE, "{}"),
    })
}

pub async fn forward(
    mut req: Request<Incoming>,
    path: &Path,
    guest: bool,
) -> Result<Response<Body>, Failure> {
    let socket = UnixStream::connect(path).await?;
    let (mut sender, conn) = client::handshake(TokioIo::new(socket)).await?;
    tokio::spawn(async move {
        let _ = conn.with_upgrades().await;
    });
    let upgrade = if req.headers().contains_key(header::UPGRADE) {
        let Some(mut handshake) = stream::handshake(&req) else {
            return Ok(reply(StatusCode::BAD_REQUEST, "{}"));
        };
        // The second guest subprotocol carries the bearer token. Never
        // reflect it or an arbitrary offered value into the public response.
        if guest {
            handshake
                .headers_mut()
                .remove(header::SEC_WEBSOCKET_PROTOCOL);
            if req
                .headers()
                .get_all(header::SEC_WEBSOCKET_PROTOCOL)
                .iter()
                .filter_map(|v| v.to_str().ok())
                .flat_map(|s| s.split(','))
                .any(|s| s.trim() == "droid-office-guest")
            {
                handshake.headers_mut().insert(
                    header::SEC_WEBSOCKET_PROTOCOL,
                    header::HeaderValue::from_static("droid-office-guest"),
                );
            }
        }
        let voice = req.uri().path() == "/ws/voice";
        Some((hyper::upgrade::on(&mut req), handshake, voice))
    } else {
        None
    };
    // Each upgrade has its own authenticated ingress. The engine cannot use
    // client headers to opt into this channel on a standalone server.
    let mut response = sender.send_request(req).await?;
    if response.status() == StatusCode::SWITCHING_PROTOCOLS {
        let Some((client_upgrade, handshake, voice)) = upgrade else {
            return Ok(reply(StatusCode::BAD_GATEWAY, "{}"));
        };
        if response
            .headers()
            .get(header::UPGRADE)
            .and_then(|v| v.to_str().ok())
            != Some(stream::CHANNEL)
        {
            return Ok(reply(StatusCode::BAD_GATEWAY, "{}"));
        }
        let engine_upgrade = hyper::upgrade::on(&mut response);
        tokio::spawn(async move {
            if let Ok((client, engine)) = tokio::try_join!(client_upgrade, engine_upgrade) {
                let _ = stream::pump(client, engine, voice).await;
            }
        });
        return Ok(handshake.map(|()| {
            Full::new(Bytes::new())
                .map_err(|never| match never {})
                .boxed_unsync()
        }));
    }
    Ok(response.map(|b| b.map_err(Failure::from).boxed_unsync()))
}
