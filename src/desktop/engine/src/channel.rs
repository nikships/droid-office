//! The office end of the authenticated desktop and Tailscale event streams.
//! Public WebSocket framing lives in ingress_stream. Neither direction of
//! this private length-delimited protocol interprets client HTTP headers.
use std::mem;

pub const SWITCH: &[u8]=b"HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: office-messages-v1\r\n\r\n";
pub const CHANNEL: &str = "office-messages-v1";
pub const TEXT: u8 = 1;
pub const BINARY: u8 = 2;
pub const CLOSE: u8 = 8;
pub const PING: u8 = 9;
pub const PONG: u8 = 10;
pub const MAX_REPLY: usize = 128 * 1024 * 1024;

pub struct Channel {
    limit: usize,
    pending: Vec<u8>,
    length: Option<usize>,
    pub closing: bool,
    pub code: u16,
    pub reason: Vec<u8>,
}
impl Channel {
    pub fn new(limit: usize) -> Self {
        Self {
            limit: limit.min(2 * 1024 * 1024),
            pending: Vec::new(),
            length: None,
            closing: false,
            code: 1006,
            reason: Vec::new(),
        }
    }
    fn stop(&mut self) {
        self.closing = true;
        self.pending = Vec::new();
    }
    pub fn receive(&mut self, mut input: &[u8]) -> Vec<Vec<u8>> {
        let mut messages = Vec::new();
        while !self.closing && !input.is_empty() {
            let target = self.length.unwrap_or(4);
            let n = (target - self.pending.len()).min(input.len());
            self.pending.extend_from_slice(&input[..n]);
            input = &input[n..];
            if self.pending.len() < target {
                break;
            }
            if self.length.is_none() {
                let n = u32::from_be_bytes(self.pending[..4].try_into().unwrap()) as usize;
                if n == 0 || n > self.limit + 1 {
                    self.stop();
                    break;
                }
                self.pending.clear();
                self.length = Some(n);
                continue;
            }
            self.length = None;
            let frame = mem::take(&mut self.pending);
            match frame[0] {
                TEXT | BINARY => messages.push(frame),
                PONG if frame.len() <= 126 => messages.push(frame),
                CLOSE if frame.len() == 1 || (3..=126).contains(&frame.len()) => {
                    if frame.len() == 1 {
                        self.code = 1005;
                    } else {
                        self.code = u16::from_be_bytes([frame[1], frame[2]]);
                        self.reason.extend_from_slice(&frame[3..]);
                    }
                    self.stop();
                }
                _ => self.stop(),
            }
        }
        messages
    }
    pub fn text(&mut self, text: &str) -> Option<Vec<u8>> {
        if text.len() >= MAX_REPLY {
            self.stop();
            return None;
        }
        Some(encode(TEXT, text.as_bytes()))
    }
    pub fn ping(&self) -> Vec<u8> {
        encode(PING, &[])
    }
    pub fn close(&mut self, code: Option<u16>, reason: &str) -> Option<Vec<u8>> {
        self.stop();
        let mut msg = Vec::new();
        if let Some(code) = code {
            if reason.len() > 123 {
                return None;
            }
            msg.extend_from_slice(&code.to_be_bytes());
            msg.extend_from_slice(reason.as_bytes());
            self.reason = reason.as_bytes().to_vec();
        }
        self.code = code.unwrap_or(1005);
        Some(encode(CLOSE, &msg))
    }
}
fn encode(tag: u8, data: &[u8]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(5 + data.len());
    frame.extend_from_slice(&((1 + data.len()) as u32).to_be_bytes());
    frame.push(tag);
    frame.extend_from_slice(data);
    frame
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn arbitrary_input_boundaries_and_close_stop_the_reader() {
        let bytes = [
            encode(TEXT, b"hello"),
            encode(BINARY, b"\0"),
            encode(PONG, b""),
            encode(CLOSE, &[3, 232, b'x']),
            encode(TEXT, b"after"),
        ]
        .concat();
        for split in 0..=bytes.len() {
            let mut stream = Channel::new(16);
            let mut messages = stream.receive(&bytes[..split]);
            messages.extend(stream.receive(&bytes[split..]));
            assert_eq!(messages, [b"\x01hello".to_vec(), vec![2, 0], vec![10]]);
            assert_eq!((stream.code, stream.reason.as_slice()), (1000, &b"x"[..]));
            assert!(stream.closing);
        }
    }
    #[test]
    fn bounds_are_checked_before_buffering() {
        for n in [0, 18, u32::MAX] {
            let mut stream = Channel::new(16);
            assert!(stream.receive(&n.to_be_bytes()).is_empty());
            assert!(stream.closing);
            assert_eq!(stream.pending.capacity(), 0);
        }
    }
    #[test]
    fn outbound_lengths_are_bytes_and_closes_are_bounded() {
        let mut channel = Channel::new(16);
        assert_eq!(channel.text("π").unwrap(), [0, 0, 0, 3, TEXT, 207, 128]);
        assert_eq!(channel.ping(), [0, 0, 0, 1, PING]);
        assert_eq!(
            channel.close(Some(1000), "ok").unwrap(),
            [0, 0, 0, 5, CLOSE, 3, 232, b'o', b'k']
        );
        assert!(
            Channel::new(16)
                .close(Some(1000), &"π".repeat(62))
                .is_none()
        );
    }
}
