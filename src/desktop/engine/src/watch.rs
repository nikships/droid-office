//! Live transcript subscriptions. File-system events and SDK reads are
//! supplied by the adapter. Revision history and delivery are office-local.
mod delta;
mod revision;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    sync::Arc,
};

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn array(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}
fn size(v: &Value) -> usize {
    v.to_string().encode_utf16().count()
}

#[derive(PartialEq)]
struct Page {
    state: Value,
    rev: String,
}
impl Page {
    fn new(state: Value) -> Arc<Self> {
        let rev = revision::revision(&state);
        Arc::new(Self { state, rev })
    }
    fn failed(&self) -> bool {
        !text(&self.state["error"]).is_empty()
    }
}

#[derive(Default)]
struct Subscription {
    page: Option<Arc<Page>>,
    live: Option<u64>,
}
#[derive(Default)]
struct Topic {
    clients: Vec<(String, Subscription)>,
    seen: bool,
}
#[derive(Default)]
struct Client {
    order: VecDeque<String>,
    seeds: VecDeque<(String, Arc<Page>)>,
}
type History = VecDeque<(String, VecDeque<Arc<Page>>)>;

pub struct Watch {
    topics: HashMap<String, Topic>,
    clients: HashMap<String, Client>,
    recent: History,
    limit: usize,
}

impl Watch {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            topics: HashMap::new(),
            clients: HashMap::new(),
            recent: VecDeque::new(),
            limit: init["max"].as_u64().unwrap_or(16).clamp(1, 4096) as usize,
        })
    }
    fn remember(&mut self, key: &str, page: &Arc<Page>) {
        let group = if let Some(i) = self.recent.iter().position(|(k, _)| k == key) {
            &mut self.recent[i].1
        } else {
            if self.recent.len() >= 64 {
                self.recent.pop_front();
            }
            self.recent.push_back((key.to_owned(), VecDeque::new()));
            &mut self.recent.back_mut().unwrap().1
        };
        group.retain(|p| p.rev != page.rev);
        if group.len() >= 6 {
            group.pop_front();
        }
        group.push_back(page.clone());
    }
    fn seeded(&self, id: &str, key: &str) -> Option<&Arc<Page>> {
        self.clients
            .get(id)?
            .seeds
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, p)| p)
    }
    fn known(&self, id: &str, key: &str, rev: &str) -> Option<Arc<Page>> {
        let active = self
            .topics
            .get(key)
            .and_then(|t| t.clients.iter().find(|(c, _)| c == id))
            .and_then(|(_, s)| s.page.as_ref());
        active
            .filter(|p| p.rev == rev)
            .or_else(|| self.seeded(id, key).filter(|p| p.rev == rev))
            .or_else(|| {
                self.recent
                    .iter()
                    .find(|(k, _)| k == key)?
                    .1
                    .iter()
                    .find(|p| p.rev == rev)
            })
            .cloned()
    }
    fn seed(&mut self, id: &str, key: &str, page: Arc<Page>) {
        if page.failed() {
            return;
        }
        self.remember(key, &page);
        if !id.is_empty() {
            let seeds = &mut self.clients.entry(id.to_owned()).or_default().seeds;
            seeds.retain(|(k, _)| k != key);
            if seeds.len() >= 16 {
                seeds.pop_front();
            }
            seeds.push_back((key.to_owned(), page.clone()));
        }
        if let Some(t) = self.topics.get_mut(key) {
            let sole = t.clients.len() == 1;
            if let Some((_, sub)) = t
                .clients
                .iter_mut()
                .find(|(c, _)| if id.is_empty() { sole } else { c == id })
            {
                if !id.is_empty() || sub.page.is_none() {
                    sub.page = Some(page);
                }
                t.seen |= sole;
            }
        }
    }
    fn remove(&mut self, id: &str, key: &str) -> bool {
        if let Some(client) = self.clients.get_mut(id) {
            client.order.retain(|k| k != key);
            client.seeds.retain(|(k, _)| k != key);
            if client.order.is_empty() && client.seeds.is_empty() {
                self.clients.remove(id);
            }
        }
        if let Some(topic) = self.topics.get_mut(key) {
            topic.clients.retain(|(c, _)| c != id);
            if topic.clients.is_empty() {
                self.topics.remove(key);
                return true;
            }
        }
        false
    }
    fn subscribe(&mut self, id: &str, key: &str, have: &str) -> Value {
        let client = self.clients.entry(id.to_owned()).or_default();
        client.order.retain(|k| k != key);
        client.order.push_back(key.to_owned());
        let mut removed = vec![];
        if client.order.len() > self.limit
            && let Some(old) = client.order.pop_front()
            && self.remove(id, &old)
        {
            removed.push(old)
        }
        let page = if have.is_empty() {
            self.seeded(id, key).cloned()
        } else {
            self.known(id, key, have)
        };
        let topic = self.topics.entry(key.to_owned()).or_default();
        let sub = if let Some(i) = topic.clients.iter().position(|(c, _)| c == id) {
            &mut topic.clients[i].1
        } else {
            topic.clients.push((id.to_owned(), Subscription::default()));
            &mut topic.clients.last_mut().unwrap().1
        };
        if sub.page.is_none() || !have.is_empty() {
            sub.page = page;
        }
        let seeded = sub.page.is_some();
        if have.is_empty() && seeded && topic.clients.len() == 1 {
            topic.seen = true
        }
        json!(removed)
    }
    fn read(&mut self, id: &str, key: &str, p: &mut Value) -> Value {
        let page = Page::new(p["page"].take());
        let base = p["reply"].take();
        if base.get("before").is_some() || page.failed() {
            return snapshot(&base, &page, false);
        }
        let have = text(&p["have"]);
        let prev = if have.is_empty() {
            None
        } else {
            self.known(id, key, have)
        };
        let out = if page.rev == have && prev.as_ref().is_none_or(|old| old == &page) {
            let mut out = base;
            out["entries"] = json!([]);
            out["hasMore"] = page.state["hasMore"].clone();
            out["unchanged"] = true.into();
            out["rev"] = json!(page.rev);
            if !page.state["sessionId"].is_null() {
                out["sessionId"] = page.state["sessionId"].clone()
            }
            out
        } else {
            let full = snapshot(&base, &page, true);
            prev.and_then(|prev| delta::patch(&prev, &page, base))
                .filter(|v| size(v) < size(&full))
                .unwrap_or(full)
        };
        self.seed(id, key, page);
        out
    }
    fn push(&mut self, key: &str, p: &mut Value) -> Value {
        let page = Page::new(p["page"].take());
        let failed = page.failed();
        if !failed {
            self.remember(key, &page)
        }
        let Some(t) = self.topics.get_mut(key) else {
            return json!([]);
        };
        if failed && !t.seen {
            return json!([]);
        }
        t.seen = true;
        // Coalesce by base page. Only one copy of a large snapshot should
        // cross the bridge, even with many attached phones and browsers.
        let mut groups: Vec<(Vec<&str>, Option<Arc<Page>>)> = vec![];
        for (id, sub) in &mut t.clients {
            if !failed && sub.page.as_ref() == Some(&page) {
                continue;
            }
            let old = if failed {
                None
            } else {
                sub.page.replace(page.clone())
            };
            if let Some((ids, _)) = groups.iter_mut().find(|(_, prev)| *prev == old) {
                ids.push(id)
            } else {
                groups.push((vec![id], old))
            }
        }
        if groups.is_empty() {
            return json!([]);
        }
        let base = &p["reply"];
        let mut out = vec![];
        let mut all = vec![];
        let mut full_size = None;
        for (ids, old) in groups {
            if let Some(delta) = old.and_then(|prev| delta::patch(&prev, &page, base.clone()))
                && size(&delta)
                    < *full_size.get_or_insert_with(|| size(&snapshot(base, &page, true)))
            {
                out.push(json!({"clients":ids,"message":delta}));
            } else {
                all.extend(ids)
            }
        }
        if !all.is_empty() {
            out.push(json!({"clients":all,"message":snapshot(base,&page,!failed)}))
        }
        Value::Array(out)
    }
    pub fn call(&mut self, action: &str, mut p: Value) -> Result<Value, String> {
        let key = text(&p["key"]).to_owned();
        let id = text(&p["id"]).to_owned();
        Ok(match action {
            "rev" => json!(revision::revision(&p)),
            "subscribe" => self.subscribe(&id, &key, text(&p["have"])),
            "unsubscribe" => json!(self.remove(&id, &key)),
            "client" => {
                let mut dropped = vec![];
                let keep = p["keep"] == true;
                if let Some(c) = self.clients.get(&id) {
                    for k in c.order.clone() {
                        if !(keep && k == "orchestrator") && self.remove(&id, &k) {
                            dropped.push(k)
                        }
                    }
                }
                if !keep {
                    self.clients.remove(&id);
                }
                json!(dropped)
            }
            "worker" => {
                let matches = |k: &str| k.split('\0').next() == Some(&key);
                let keys: Vec<_> = self.topics.keys().filter(|k| matches(k)).cloned().collect();
                for k in &keys {
                    if let Some(t) = self.topics.remove(k) {
                        for (id, _) in t.clients {
                            self.remove(&id, k);
                        }
                    }
                }
                self.clients.retain(|_, c| {
                    c.seeds.retain(|(k, _)| !matches(k));
                    !c.seeds.is_empty() || !c.order.is_empty()
                });
                self.recent.retain(|(k, _)| !matches(k));
                json!(keys)
            }
            "reset" => {
                if let Some(t) = self.topics.get_mut(&key) {
                    t.seen = false;
                    for (_, s) in &mut t.clients {
                        *s = Subscription::default()
                    }
                }
                for c in self.clients.values_mut() {
                    c.seeds.retain(|(k, _)| k != &key);
                }
                self.recent.retain(|(k, _)| k != &key);
                Value::Null
            }
            "count" => json!(if p.get("id").is_some() {
                self.clients.get(&id).map_or(0, |c| c.order.len())
            } else {
                self.topics.len()
            }),
            "close" => {
                self.clients.clear();
                self.topics.clear();
                self.recent.clear();
                Value::Null
            }
            "seen" => json!(self.topics.get(&key).is_some_and(|t| t.seen)),
            "seed" => {
                self.seed(&id, &key, Page::new(p["page"].take()));
                Value::Null
            }
            "read" => self.read(&id, &key, &mut p),
            "push" => self.push(&key, &mut p),
            "live" => {
                let rev = p["rev"].as_u64();
                let mut ids = vec![];
                if let Some(t) = self.topics.get_mut(&key) {
                    for (id, s) in &mut t.clients {
                        if s.live != rev {
                            s.live = rev;
                            ids.push(id);
                        }
                    }
                }
                json!(ids)
            }
            _ => return Err("Unknown transcript watch operation".into()),
        })
    }
}
fn snapshot(base: &Value, page: &Page, rev: bool) -> Value {
    let mut out = base.clone();
    for (k, v) in page.state.as_object().into_iter().flatten() {
        out[k] = v.clone()
    }
    if rev {
        out["rev"] = json!(page.rev)
    }
    out
}
