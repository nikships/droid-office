//! Presentation options and receipt aggregation. Client tokens identify a
//! connection, not a reusable public client id. The host owns the actual socket.
use super::*;
type Key = (String, String);
fn key(p: &Value) -> Key {
    (s(&p["floor"]).into(), s(&p["card"]).into())
}
fn eligible(client: &Value, floor: &str) -> bool {
    client["floor"] == floor
        && client["dashboard"] == true
        && client["guest"] == false
        && client["phone"] == false
        && client["open"] == true
}
#[derive(Default)]
pub(super) struct Presenter {
    floor_at: HashMap<String, i64>,
    card_at: HashMap<Key, i64>,
    pending: HashMap<Key, Value>,
    receipts: HashMap<String, Receipt>,
    card_ms: i64,
    floor_ms: i64,
    placements: Vec<Value>,
}
struct Receipt {
    floor: String,
    waiting: HashSet<u64>,
    best: usize,
}
impl Presenter {
    pub(super) fn new(p: &Value) -> Self {
        Self {
            card_ms: n(&p["cardMs"]),
            floor_ms: n(&p["floorMs"]),
            placements: list(&p["placements"]).to_owned(),
            ..Self::default()
        }
    }
    fn dispatch(&mut self, p: &Value) -> Value {
        if p["enabled"] != true {
            return json!({"status":"off"});
        }
        let k = key(p);
        let at = n(&p["now"]);
        if self
            .card_at
            .get(&k)
            .is_some_and(|prev| at.saturating_sub(*prev) < self.card_ms)
        {
            return json!({"status":"suppressed","scope":"card"});
        }
        if self
            .floor_at
            .get(&k.0)
            .is_some_and(|prev| at.saturating_sub(*prev) < self.floor_ms)
        {
            return json!({"status":"suppressed","scope":"floor"});
        }
        let clients = list(&p["clients"]);
        let recipients = clients
            .iter()
            .enumerate()
            .filter_map(|(i, c)| eligible(c, &k.0).then_some(i))
            .collect::<Vec<_>>();
        if recipients.is_empty() {
            return json!({"status":"no_companion"});
        }
        let caller = &p["caller"];
        let mut msg = json!({"t":"whiteboard.present","floor":k.0,"card":k.1,"by":{"id":caller["id"],"name":caller["name"],"color":caller["color"]}});
        if let Some(id) = p["receipt"].as_str() {
            msg["receipt"] = json!(id);
            let waiting = recipients
                .iter()
                .filter_map(|i| clients[*i]["token"].as_u64())
                .collect();
            self.receipts.insert(
                id.into(),
                Receipt {
                    floor: k.0.clone(),
                    waiting,
                    best: self.placements.len().saturating_sub(1),
                },
            );
        }
        self.floor_at.insert(k.0.clone(), at);
        self.card_at.insert(k, at);
        json!({"status":"sent","recipients":recipients,"msg":msg})
    }
    fn receive(&mut self, p: &Value, timeout: bool) -> Option<Value> {
        let id = p["receipt"].as_str()?;
        let entry = self.receipts.get_mut(id)?;
        if !timeout {
            let client = &p["client"];
            let rank = self.placements.iter().position(|v| *v == p["placement"])?;
            if !eligible(client, &entry.floor) || !entry.waiting.remove(&client["token"].as_u64()?)
            {
                return None;
            }
            entry.best = entry.best.min(rank);
            if entry.best > 0 && !entry.waiting.is_empty() {
                return None;
            }
        }
        let best = self.receipts.remove(id)?.best;
        Some(
            self.placements
                .get(best)
                .cloned()
                .unwrap_or_else(|| json!("unknown")),
        )
    }
    pub(super) fn call(&mut self, action: &str, p: &Value) -> Result<Value, String> {
        Ok(match action {
            "dispatch" => self.dispatch(p),
            "receive" | "timeout" => self.receive(p, action == "timeout").unwrap_or_default(),
            "queue" => {
                self.pending.insert(key(p), p["caller"].clone());
                Value::Null
            }
            "take" => self.pending.remove(&key(p)).unwrap_or_default(),
            "drop" => json!(self.pending.remove(&key(p)).is_some()),
            "clear" => {
                self.pending.clear();
                Value::Null
            }
            "dropFloor" => {
                let floor = s(&p["floor"]);
                self.floor_at.remove(floor);
                self.card_at.retain(|(f, _), _| f != floor);
                self.pending.retain(|(f, _), _| f != floor);
                Value::Null
            }
            _ => return Err(format!("Unknown presenter action {action}")),
        })
    }
}
