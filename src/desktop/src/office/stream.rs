//! Desktop clients speak RFC 6455 only to Rust. The office's private socket
//! receives one length-prefixed event at a time, after its existing access
//! checks admit the upgrade. No client-provided headers enable this channel.
use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::{SinkExt, StreamExt};
use hyper::{
    Request, Response,
    header::{self, HeaderValue},
    upgrade::Upgraded,
};
use hyper_util::rt::TokioIo;
use std::{collections::HashSet, time::Duration};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio_tungstenite::WebSocketStream;
use tokio_util::codec::{FramedRead, LengthDelimitedCodec};
use tungstenite::{
    Message,
    handshake::server::create_response_with_body,
    protocol::{CloseFrame, Role, WebSocketConfig},
};

pub(super) const CHANNEL: &str = "office-messages-v1";
const TEXT: u8 = 1;
const BINARY: u8 = 2;
const CLOSE: u8 = 8;
const PING: u8 = 9;
const PONG: u8 = 10;
const WRITE_TIMEOUT: Duration = Duration::from_secs(30);

pub(super) fn handshake<B>(request: &Request<B>) -> Option<Response<()>> {
    let headers = request.headers();
    for name in [
        header::SEC_WEBSOCKET_KEY,
        header::SEC_WEBSOCKET_VERSION,
        header::UPGRADE,
    ] {
        if headers.get_all(name).iter().count() != 1 {
            return None;
        }
    }
    let key = headers.get(header::SEC_WEBSOCKET_KEY)?;
    if STANDARD.decode(key.as_bytes()).ok()?.len() != 16 {
        return None;
    }
    let mut response = create_response_with_body(request, || ()).ok()?;
    let mut offered = HashSet::new();
    for value in headers.get_all(header::SEC_WEBSOCKET_PROTOCOL) {
        for item in value.to_str().ok()?.split(',').map(str::trim) {
            if item.is_empty()
                || !item
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
                || !offered.insert(item)
            {
                return None;
            }
            if offered.len() == 1 {
                response.headers_mut().insert(
                    header::SEC_WEBSOCKET_PROTOCOL,
                    HeaderValue::from_str(item).ok()?,
                );
            }
        }
    }
    // Do not negotiate compression on loopback. This also bounds the memory
    // cost of decoding a single fragmented message.
    Some(response)
}

fn outbound(frame: &[u8]) -> Option<Message> {
    let (&tag, data) = frame.split_first()?;
    match tag {
        TEXT => Some(Message::text(std::str::from_utf8(data).ok()?.to_owned())),
        PING if data.is_empty() => Some(Message::Ping(Default::default())),
        CLOSE if data.is_empty() => Some(Message::Close(None)),
        CLOSE if (2..=125).contains(&data.len()) => Some(Message::Close(Some(CloseFrame {
            code: u16::from_be_bytes([data[0], data[1]]).into(),
            reason: std::str::from_utf8(&data[2..]).ok()?.to_owned().into(),
        }))),
        _ => None,
    }
}

async fn event<W: tokio::io::AsyncWrite + Unpin>(
    writer: &mut W,
    tag: u8,
    data: &[u8],
) -> std::io::Result<()> {
    writer.write_u32((1 + data.len()) as u32).await?;
    writer.write_u8(tag).await?;
    writer.write_all(data).await
}

// A length violation is detected before the payload has been read. Dropping
// a TCP stream with bytes still arriving can reset the connection on macOS
// and discard the close frame. Send FIN, then discard a bounded amount of
// in-flight data without decoding, buffering a full frame or accepting work.
async fn reject_oversized<S: AsyncRead + AsyncWrite + Unpin>(
    mut wire: WebSocketStream<S>,
    limit: usize,
) -> Result<(), super::http::Failure> {
    tokio::time::timeout(
        WRITE_TIMEOUT,
        wire.close(Some(CloseFrame {
            code: 1009.into(),
            reason: "Message too large".into(),
        })),
    )
    .await??;
    let mut stream = wire.into_inner();
    let _ = tokio::time::timeout(Duration::from_secs(1), async {
        stream.shutdown().await?;
        let mut discard = stream.take((limit * 2) as u64);
        tokio::io::copy(&mut discard, &mut tokio::io::sink()).await
    })
    .await;
    Ok(())
}

pub(super) async fn pump(
    client: Upgraded,
    engine: Upgraded,
    voice: bool,
) -> Result<(), super::http::Failure> {
    let limit = if voice { 256 * 1024 } else { 2 * 1024 * 1024 };
    let config = WebSocketConfig::default()
        .max_frame_size(Some(limit))
        .max_message_size(Some(limit))
        .read_buffer_size(16384)
        .write_buffer_size(16384);
    let mut wire =
        WebSocketStream::from_raw_socket(TokioIo::new(client), Role::Server, Some(config)).await;
    let (reader, mut writer) = tokio::io::split(TokioIo::new(engine));
    // An outbound resume may contain multiple base64 Kitty images. Read no
    // further private data while the peer is backpressured.
    let codec = LengthDelimitedCodec::builder()
        .max_frame_length(128 * 1024 * 1024)
        .new_codec();
    let mut messages = FramedRead::new(reader, codec);
    loop {
        tokio::select! {
            request=wire.next()=>{
                let Some(request)=request else{break};
                let request=match request{
                    Ok(message)=>message,
                    Err(tungstenite::Error::Capacity(_))=>{
                        drop((messages,writer));
                        return reject_oversized(wire, limit).await;
                    }
                    Err(e)=>return Err(e.into()),
                };
                let tag=match &request{
                    Message::Text(_)=>TEXT,
                    Message::Binary(_)=>BINARY,
                    Message::Ping(_)=>{tokio::time::timeout(WRITE_TIMEOUT,wire.flush()).await??;continue;}
                    Message::Pong(_)=>PONG,
                    Message::Close(reason)=>{
                        let mut data=Vec::new();
                        if let Some(reason)=reason{
                            data.extend_from_slice(&u16::from(reason.code).to_be_bytes());
                            data.extend_from_slice(reason.reason.as_bytes());
                        }
                        let _=tokio::time::timeout(WRITE_TIMEOUT,wire.flush()).await;
                        tokio::time::timeout(WRITE_TIMEOUT,event(&mut writer,CLOSE,&data)).await??;
                        break;
                    }
                    Message::Frame(_)=>continue,
                };
                tokio::time::timeout(WRITE_TIMEOUT,event(&mut writer,tag,&request.into_data())).await??;
            }
            command=messages.next()=>{
                let Some(frame)=command else{break};
                let Some(response)=outbound(&frame?) else{break};
                let closing=response.is_close();
                tokio::time::timeout(WRITE_TIMEOUT,wire.send(response)).await??;
                if closing{break;}
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn oversized_voice_frame_still_gets_its_close_when_the_writer_is_backpressured() {
        tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap().block_on(async {
            // Never fit even a small fraction of the payload into this pipe.
            let (read,write)=tokio::io::duplex(1024);
            let limit=256*1024;
            let mut server=WebSocketStream::from_raw_socket(read,Role::Server,Some(
                WebSocketConfig::default().max_frame_size(Some(limit))
            )).await;
            let mut peer=WebSocketStream::from_raw_socket(write,Role::Client,None).await;
            let receive=async {
                assert!(matches!(server.next().await,Some(Err(tungstenite::Error::Capacity(_)))));
                reject_oversized(server,limit).await.unwrap();
            };
            let send=async move {
                peer.send(Message::Binary(vec![0;limit+1].into())).await.unwrap();
                assert!(matches!(peer.next().await,Some(Ok(Message::Close(Some(reason)))) if u16::from(reason.code)==1009));
            };
            tokio::join!(receive,send);
        });
    }
    #[test]
    fn negotiate_only_valid_unique_protocols() {
        let mut r = Request::builder()
            .header("Connection", "upgrade")
            .header("Upgrade", "websocket")
            .header("Sec-WebSocket-Version", "13")
            .header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
            .header("Sec-WebSocket-Protocol", "one, two")
            .body(())
            .unwrap();
        assert_eq!(
            handshake(&r).unwrap().headers()["sec-websocket-protocol"],
            "one"
        );
        r.headers_mut().append(
            header::SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_static("one"),
        );
        assert!(handshake(&r).is_none());
        r.headers_mut().remove(header::SEC_WEBSOCKET_PROTOCOL);
        r.headers_mut().insert(
            header::SEC_WEBSOCKET_KEY,
            HeaderValue::from_static("incorrect"),
        );
        assert!(handshake(&r).is_none());
    }
    #[test]
    fn channel_rejects_unknown_tags_bad_utf8_and_malformed_close() {
        for bytes in [
            &[][..],
            &[0],
            &[CLOSE, 0],
            &[TEXT, 255],
            &[PING, 1],
            &[BINARY, 1],
        ] {
            assert!(outbound(bytes).is_none());
        }
        assert_eq!(
            outbound(&[CLOSE, 3, 232, b'x']),
            Some(Message::Close(Some(CloseFrame {
                code: 1000.into(),
                reason: "x".into()
            })))
        );
    }
}
