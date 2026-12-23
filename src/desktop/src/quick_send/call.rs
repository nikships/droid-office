use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
pub struct Office {
    pub pid: i32,
    pub port: u16,
}

impl Office {
    pub fn read(data: &[u8], isolated: bool) -> Option<Self> {
        let value: Self = serde_json::from_slice(data).ok()?;
        (value.pid > 0 && value.port != 0 && !(isolated && value.port == 4600)).then_some(value)
    }
}

pub fn page(port: u16) -> String {
    format!("http://127.0.0.1:{port}/quick-call.html")
}

#[derive(Debug, PartialEq)]
pub enum Signal {
    Ready,
    Resize(u16),
    Open(String),
    End(String, Option<String>),
}

pub fn message(port: u16, value: &Value) -> Option<Signal> {
    // No arbitrary links, selectors, scripts or unbounded window sizes.
    Some(match value["kind"].as_str()? {
        "ready" => Signal::Ready,
        "layout" => Signal::Resize(
            value["height"]
                .as_str()?
                .parse::<u32>()
                .ok()?
                .clamp(100, 420) as u16,
        ),
        "thread" | "answer" => {
            let hash = if value["kind"] == "thread" {
                "worker=orchestrator&view=thread"
            } else {
                "quick=answer"
            };
            Signal::Open(format!("http://127.0.0.1:{port}/dashboard#{hash}"))
        }
        "ended" => {
            let duration = value["duration"].as_str()?;
            let (min, sec) = duration.split_once(':')?;
            if !(1..=6).contains(&min.len())
                || sec.len() != 2
                || !min.bytes().chain(sec.bytes()).all(|b| b.is_ascii_digit())
                || sec.as_bytes()[0] > b'5'
            {
                return None;
            }
            Signal::End(
                duration.into(),
                value["error"]
                    .as_str()
                    .map(|e| e.chars().take(300).collect()),
            )
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn endpoint_isolation() {
        assert!(Office::read(br#"{"pid":23,"port":4600}"#, true).is_none());
        assert!(Office::read(br#"{"pid":0,"port":1234}"#, true).is_none());
        assert!(Office::read(br#"{"pid":23,"port":65536}"#, false).is_none());
        let office = Office::read(br#"{"pid":23,"port":4321}"#, true).unwrap();
        assert_eq!(page(office.port), "http://127.0.0.1:4321/quick-call.html");
    }
    #[test]
    fn untrusted_panel_messages() {
        assert_eq!(
            message(1234, &json!({"kind":"answer","url":"file:///bad"})),
            Some(Signal::Open(
                "http://127.0.0.1:1234/dashboard#quick=answer".into()
            ))
        );
        assert_eq!(
            message(1234, &json!({"kind":"layout","height":"65536"})),
            Some(Signal::Resize(420))
        );
        assert!(message(1234, &json!({"kind":"layout","height":"-1"})).is_none());
        assert!(message(1234, &json!({"kind":"ended","duration":"0:60"})).is_none());
        assert_eq!(
            message(1234, &json!({"kind":"ended","duration":"1:00"})),
            Some(Signal::End("1:00".into(), None))
        );
    }
}
