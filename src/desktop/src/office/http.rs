//! The desktop app owns the loopback port. Serve the signed dashboard and its
//! assets here. The private socket carries stateful HTTP requests and
//! framed office events. Only the Rust host handles WebSocket frames.
//! Its existing device, origin, guest and Tailscale policies stay authoritative.
use super::stream;
use futures_util::TryStreamExt;
use http_body_util::{BodyExt, Full, StreamBody, combinators::UnsyncBoxBody};
use hyper::{
    Method, Request, Response, StatusCode,
    body::{Bytes, Frame, Incoming},
    client::conn::http1 as client,
    header::{self, HeaderValue},
    server::conn::http1 as server,
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use percent_encoding::percent_decode_str;
use std::{
    convert::Infallible,
    error::Error,
    io,
    net::TcpListener,
    os::unix::fs::PermissionsExt,
    path::{Component, Path, PathBuf},
    sync::Arc,
    thread,
    time::Duration,
};
use tempfile::TempDir;
use tokio::{
    net::UnixStream,
    sync::{Semaphore, oneshot},
};
use tokio_util::io::ReaderStream;

pub(super) type Failure = Box<dyn Error + Send + Sync>;
type Body = UnsyncBoxBody<Bytes, Failure>;
pub(super) struct Listener {
    directory: TempDir,
    stop: Option<oneshot::Sender<()>>,
    task: Option<thread::JoinHandle<()>>,
}

impl Listener {
    pub(super) fn bind(port: u16, public: Option<PathBuf>) -> io::Result<Self> {
        let socket = TcpListener::bind(("127.0.0.1", port))?;
        socket.set_nonblocking(true)?;
        // The macOS Unix socket path limit is short, even under a long $TMPDIR.
        let directory = tempfile::Builder::new()
            .prefix("office-")
            .permissions(std::fs::Permissions::from_mode(0o700))
            .tempdir_in("/tmp")?;
        let routes = Arc::new(Routes {
            engine: directory.path().join("engine.sock"),
            public: public.map(std::fs::canonicalize).transpose()?,
        });
        let (stop, mut stopped) = oneshot::channel();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?;
        let task = thread::spawn(move || {
            runtime.block_on(async move {
                let Ok(listener) = tokio::net::TcpListener::from_std(socket) else {
                    return;
                };
                let connections = Arc::new(Semaphore::new(256));
                loop {
                    let incoming = tokio::select! {
                        _=&mut stopped=>break,
                        result=listener.accept()=>result
                    };
                    let Ok((stream, _)) = incoming else {
                        tokio::time::sleep(Duration::from_millis(50)).await;
                        continue;
                    };
                    let Ok(permit) = connections.clone().try_acquire_owned() else {
                        continue;
                    };
                    let routes = routes.clone();
                    tokio::spawn(async move {
                        let _permit = permit;
                        let service = service_fn(move |req| dispatch(req, routes.clone()));
                        let _ = server::Builder::new()
                            .timer(TokioTimer::new())
                            .header_read_timeout(Duration::from_secs(15))
                            .serve_connection(TokioIo::new(stream), service)
                            .with_upgrades()
                            .await;
                    });
                }
            });
        });
        Ok(Self {
            directory,
            stop: Some(stop),
            task: Some(task),
        })
    }
    pub(super) fn socket(&self) -> PathBuf {
        self.directory.path().join("engine.sock")
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(task) = self.task.take() {
            let _ = task.join();
        }
    }
}

struct Routes {
    engine: PathBuf,
    public: Option<PathBuf>,
}

fn empty(status: StatusCode) -> Response<Body> {
    let mut response = Response::new(
        Full::new(Bytes::new())
            .map_err(|never| match never {})
            .boxed_unsync(),
    );
    *response.status_mut() = status;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn dispatch(
    req: Request<Incoming>,
    routes: Arc<Routes>,
) -> Result<Response<Body>, Infallible> {
    if req.method() == Method::CONNECT
        || req.uri().authority().is_some()
        || req.headers().get_all(header::HOST).iter().count() != 1
    {
        return Ok(empty(StatusCode::BAD_REQUEST));
    }
    if !routes.engine.exists() {
        return Ok(empty(StatusCode::SERVICE_UNAVAILABLE));
    }
    let path = req.uri().path();
    if matches!(path, "/" | "/index.html") {
        let location = req
            .uri()
            .query()
            .map_or_else(|| "/dashboard".into(), |q| format!("/dashboard?{q}"));
        let mut response = empty(StatusCode::FOUND);
        let Ok(location) = HeaderValue::from_str(&location) else {
            return Ok(empty(StatusCode::BAD_REQUEST));
        };
        response.headers_mut().insert(header::LOCATION, location);
        response.headers_mut().insert(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        );
        return Ok(response);
    }
    // Source checkouts retain the engine's hot-reload revision and asset tree.
    if let Some(root) = routes.public.as_ref()
        && matches!(*req.method(), Method::GET | Method::HEAD)
        && let Some((name, cache)) = asset(path)
    {
        return Ok(serve(root, &name, cache, &req)
            .await
            .unwrap_or_else(|_| empty(StatusCode::NOT_FOUND)));
    }
    Ok(forward(req, &routes.engine)
        .await
        .unwrap_or_else(|_| empty(StatusCode::BAD_GATEWAY)))
}

const IMMUTABLE: &str = "public, max-age=31536000, immutable";
fn asset(raw: &str) -> Option<(String, &'static str)> {
    let path = percent_decode_str(raw).decode_utf8().ok()?;
    let name = path.strip_prefix('/')?;
    if name.contains(['\0', '\\'])
        || name.split('/').any(|s| matches!(s, ".." | "."))
        || Path::new(name)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return None;
    }
    match name {
        "dashboard" | "dashboard/" | "dashboard.html" => {
            Some(("dashboard.html".into(), "no-store"))
        }
        "favicon.svg" | "factory-glyph.svg" | "dashboard.webmanifest" => {
            Some((name.into(), "no-store"))
        }
        _ if name.starts_with("icons/") => Some((name.into(), "no-store")),
        _ if name.starts_with("assets/") => Some((name.into(), IMMUTABLE)),
        _ if name.starts_with("themes/")
            || name.starts_with("fonts/")
            || name == "terminal/ghostty-vt.wasm" =>
        {
            Some((name.into(), "no-cache"))
        }
        _ => None,
    }
}

fn mime(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "woff2" => "font/woff2",
        "wasm" => "application/wasm",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        _ => "application/octet-stream",
    }
}

async fn serve(
    root: &Path,
    name: &str,
    cache: &'static str,
    req: &Request<Incoming>,
) -> Result<Response<Body>, Failure> {
    let path = tokio::fs::canonicalize(root.join(name)).await?;
    if !path.starts_with(root) {
        return Ok(empty(StatusCode::NOT_FOUND));
    }
    let file = tokio::fs::File::open(path).await?;
    let meta = file.metadata().await?;
    if !meta.is_file() {
        return Ok(empty(StatusCode::NOT_FOUND));
    }
    let mut response = empty(StatusCode::OK);
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime(name)));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    if cache == "no-cache" {
        let mtime = meta
            .modified()?
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos();
        let tag = HeaderValue::from_str(&format!("\"{}-{mtime}\"", meta.len()))?;
        let current = req.headers().get(header::IF_NONE_MATCH) == Some(&tag);
        headers.insert(header::ETAG, tag);
        if current {
            *response.status_mut() = StatusCode::NOT_MODIFIED;
            return Ok(response);
        }
    }
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(meta.len()));
    if req.method() != Method::HEAD {
        let stream = ReaderStream::new(file)
            .map_ok(Frame::data)
            .map_err(Failure::from);
        *response.body_mut() = StreamBody::new(stream).boxed_unsync();
    }
    Ok(response)
}

async fn forward(mut req: Request<Incoming>, path: &Path) -> Result<Response<Body>, Failure> {
    let socket = UnixStream::connect(path).await?;
    let (mut sender, conn) = client::handshake(TokioIo::new(socket)).await?;
    tokio::spawn(async move {
        let _ = conn.with_upgrades().await;
    });
    let upgrade = if req.headers().contains_key(header::UPGRADE) {
        let Some(handshake) = stream::handshake(&req) else {
            return Ok(empty(StatusCode::BAD_REQUEST));
        };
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
            return Ok(empty(StatusCode::BAD_GATEWAY));
        };
        if response
            .headers()
            .get(header::UPGRADE)
            .and_then(|v| v.to_str().ok())
            != Some(stream::CHANNEL)
        {
            return Ok(empty(StatusCode::BAD_GATEWAY));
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn asset_scope_and_cache_policy() {
        assert_eq!(
            asset("/dashboard/"),
            Some(("dashboard.html".into(), "no-store"))
        );
        assert_eq!(
            asset("/assets/x.js"),
            Some(("assets/x.js".into(), IMMUTABLE))
        );
        assert_eq!(
            asset("/fonts/a%20b.woff2"),
            Some(("fonts/a b.woff2".into(), "no-cache"))
        );
        for path in [
            "/assets/%2e%2e/config.json",
            "/assets/%2F..%2F.env",
            "/api/host/update",
            "/quick-call.html",
            "/ws",
            "//assets/x.js",
        ] {
            assert!(asset(path).is_none(), "{path}");
        }
    }
}
