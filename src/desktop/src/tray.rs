//! Interpret the same /api/status snapshot as the other companions. This is
//! untrusted data even on loopback (the office may have been started elsewhere).
use serde_json::Value;
use std::collections::HashMap;

#[derive(Debug, PartialEq)]
pub struct Waiting {
    pub id: String,
    since: u64,
    name: String,
    input: bool,
    task: String,
    floor: String,
    floor_name: String,
}

fn plain(v: &Value, max: usize) -> String {
    let mut text = v
        .as_str()
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if let Some((i, _)) = text.char_indices().nth(max - 1)
        && text[i..].chars().count() > 1
    {
        text.truncate(i);
        text.push('…');
    }
    text
}

fn worker_fragment(id: &str, floor: &str) -> String {
    let mut hash = url::form_urlencoded::Serializer::new(String::new());
    hash.append_pair("worker", id);
    if !floor.is_empty() {
        hash.append_pair("floor", floor);
    }
    format!("#{}", hash.finish())
}

// Only replay notification identifiers created by this host. In particular,
// don't pass arbitrary dashboard commands through a stale notification.
pub fn notification_fragment(identifier: &str) -> Option<String> {
    if identifier == "overflow" {
        return Some(String::new());
    }
    if identifier.len() > 5000 {
        return None;
    }
    let mut parts = url::form_urlencoded::parse(identifier.strip_prefix('#')?.as_bytes());
    let (key, id) = parts.next()?;
    if key != "worker" || id.is_empty() || id.chars().count() > 200 {
        return None;
    }
    let floor = match parts.next() {
        Some((key, value)) if key == "floor" && value.chars().count() <= 200 => value,
        None => "".into(),
        _ => return None,
    };
    let canonical = worker_fragment(&id, &floor);
    (canonical == identifier).then_some(canonical)
}

impl Waiting {
    fn parse(v: &Value) -> Option<Self> {
        let id = plain(&v["id"], 200);
        if id.is_empty() {
            return None;
        }
        let input = match v["status"].as_str()? {
            "needs_input" => true,
            "done" => false,
            _ => return None,
        };
        Some(Self {
            id,
            input,
            since: v["since"].as_u64()?,
            name: plain(&v["name"], 60),
            task: plain(&v["task"], 60),
            floor: plain(&v["floor"], 200),
            floor_name: plain(&v["floorName"], 60),
        })
    }

    pub fn hash(&self) -> String {
        worker_fragment(&self.id, &self.floor)
    }

    pub fn notice(&self, floors: u64) -> (String, String) {
        let who = if self.name.is_empty() {
            "A worker"
        } else {
            &self.name
        };
        let title = format!(
            "{who} {}",
            if self.input { "needs input" } else { "is done" }
        );
        let mut lines = Vec::new();
        if !self.task.is_empty() {
            lines.push(self.task.clone());
        }
        if self.floor.is_empty() {
            lines.push("Mission Control".into());
        } else if floors > 1 {
            lines.push(format!("{} floor", self.floor_name));
        }
        (title, lines.join("\n"))
    }
}

#[derive(Debug, PartialEq)]
pub struct Status {
    workers: u64,
    working: u64,
    input: u64,
    done: u64,
    phones: u64,
    browsers: u64,
    pub floors: u64,
    pub waiting: Vec<Waiting>,
}

fn count(n: u64, noun: &str) -> String {
    format!("{n} {noun}{}", if n == 1 { "" } else { "s" })
}

impl Status {
    pub fn parse(v: &Value) -> Option<Self> {
        Some(Self {
            workers: v["workers"].as_u64()?,
            working: v["working"].as_u64()?,
            input: v["needsInput"].as_u64()?,
            done: v["done"].as_u64().unwrap_or_default(),
            phones: v["phones"].as_u64()?,
            browsers: v["browsers"].as_u64()?,
            floors: v["floors"].as_u64().unwrap_or(1),
            waiting: v["waiting"]
                .as_array()
                .into_iter()
                .flatten()
                .take(50)
                .filter_map(Waiting::parse)
                .collect(),
        })
    }
    pub fn badge(&self) -> String {
        match self.input.saturating_add(self.done) {
            0 => String::new(),
            n => n.to_string(),
        }
    }
    pub fn truncated(&self) -> bool {
        self.input.saturating_add(self.done) > self.waiting.len() as u64
    }
    pub fn lines(&self, window: bool) -> Vec<String> {
        let mut busy = vec![];
        if self.working > 0 {
            busy.push(format!("{} working", self.working));
        }
        if self.input > 0 {
            busy.push(format!(
                "{} {} input",
                self.input,
                if self.input == 1 { "needs" } else { "need" }
            ));
        }
        if self.done > 0 {
            busy.push(format!("{} done", self.done));
        }
        let workers = count(self.workers, "worker");
        let summary = if self.workers == 0 {
            "No workers".into()
        } else if busy.is_empty() {
            format!("{workers}, none busy")
        } else {
            format!("{workers} · {}", busy.join(" · "))
        };
        let mut devices = vec![];
        if self.phones > 0 {
            devices.push(count(self.phones, "phone"));
        }
        let browsers = self.browsers.saturating_sub(u64::from(window));
        if browsers > 0 {
            devices.push(count(browsers, "browser"));
        }
        vec![
            summary,
            if devices.is_empty() {
                "No phones or browsers connected".into()
            } else {
                format!("{} connected", devices.join(" · "))
            },
        ]
    }
}

#[derive(Default)]
pub struct Watch(Option<HashMap<String, u64>>);
impl Watch {
    pub fn next<'a>(&mut self, status: &'a Status) -> Vec<&'a Waiting> {
        let first = self.0.is_none();
        let seen = self.0.get_or_insert_default();
        if !status.truncated() {
            seen.retain(|k, _| status.waiting.iter().any(|w| &w.id == k));
        }
        status
            .waiting
            .iter()
            .filter(|w| seen.insert(w.id.clone(), w.since) != Some(w.since) && !first)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn status() -> Value {
        json!({"workers":2,"working":1,"needsInput":1,"browsers":2,"phones":1,"floors":2,"waiting":[{"id":"a&b","name":"Jane","task":" Asks\n about changes ","status":"needs_input","since":12,"floor":"f 1","floorName":"Dev"}]})
    }
    #[test]
    fn tray_counts_host_once_and_percent_encodes_notification_links() {
        let s = Status::parse(&status()).unwrap();
        assert_eq!(s.badge(), "1");
        assert_eq!(
            s.lines(true),
            [
                "2 workers · 1 working · 1 needs input",
                "1 phone · 1 browser connected"
            ]
        );
        assert_eq!(s.waiting[0].hash(), "#worker=a%26b&floor=f+1");
        assert_eq!(
            s.waiting[0].notice(s.floors),
            (
                "Jane needs input".into(),
                "Asks about changes\nDev floor".into()
            )
        );
    }
    #[test]
    fn truncated_list_does_not_generate_repeat_alerts() {
        let mut s = Status::parse(&status()).unwrap();
        let mut watch = Watch::default();
        assert!(watch.next(&s).is_empty());
        let first = s.waiting.pop().unwrap();
        assert!(watch.next(&s).is_empty());
        s.waiting.push(first);
        assert!(watch.next(&s).is_empty());
        s.waiting[0].since += 1;
        assert_eq!(watch.next(&s).len(), 1);
        s.waiting.clear();
        s.input = 0;
        watch.next(&s);
        assert_eq!(watch.next(&Status::parse(&status()).unwrap()).len(), 1);
    }
    #[test]
    fn clicks_only_accept_the_notification_route() {
        let id = Status::parse(&status()).unwrap().waiting[0].hash();
        assert_eq!(notification_fragment(&id), Some(id));
        assert_eq!(notification_fragment("overflow"), Some(String::new()));
        for invalid in [
            "#worker=",
            "#worker=foo&quick=answer",
            "#worker=x&floor=b&view=thread",
            "https://example.org/",
        ] {
            assert!(notification_fragment(invalid).is_none());
        }
    }

    #[test]
    fn malformed_snapshots_never_generate_commands() {
        let mut v = status();
        v["waiting"][0]["since"] = json!(-3);
        assert!(Status::parse(&v).unwrap().waiting.is_empty());
        v["phones"] = json!(-1);
        assert!(Status::parse(&v).is_none());
    }
}
