//! Accumulate worker time until the provider publishes a distinct reading.
//! Account identifiers and labels stay in memory. The file contains only
//! model exposure and consumption deltas, bounded by age and record count.
use super::*;
use providers::{covers, live, provider};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet, VecDeque};
type Counts = BTreeMap<String, f64>;
const HISTORY: i64 = 7 * 24 * 3_600_000;
const MAX: usize = 6000;
const HOUR: f64 = 3_600_000.;
const MIN: f64 = 0.5;
#[derive(Serialize, Deserialize)]
struct Interval {
    provider: String,
    from: i64,
    to: i64,
    busy: Counts,
    used: Counts,
}
impl Interval {
    fn valid(&self) -> bool {
        provider(&self.provider).is_some()
            && self
                .busy
                .iter()
                .chain(&self.used)
                .all(|(k, n)| safe(k) && *n >= 0.)
    }
    fn time(&self) -> f64 {
        self.busy.values().sum()
    }
}
#[derive(Default)]
struct Account {
    stamp: Option<i64>,
    windows: BTreeMap<String, (f64, Option<i64>)>,
}
type Accounts = BTreeMap<String, Account>;
fn snapshot(p: &Value) -> Accounts {
    live(p)
        .filter(|a| !list(&a["windows"]).is_empty())
        .map(|a| {
            let windows = list(&a["windows"])
                .iter()
                .filter_map(|w| {
                    let name = w["name"].as_str().filter(|s| safe(s))?;
                    Some((
                        name.to_owned(),
                        (w["usedPercent"].as_f64()?, w["resetsAt"].as_i64()),
                    ))
                })
                .collect();
            (
                text(a, "id").into(),
                Account {
                    stamp: a["usageUpdatedAt"].as_i64(),
                    windows,
                },
            )
        })
        .collect()
}
fn same(before: &Accounts, next: &Accounts) -> bool {
    before.len() == next.len()
        && next.iter().all(|(id, a)| {
            before.get(id).is_some_and(|b| {
                a.stamp == b.stamp && (a.stamp.is_some() || a.windows == b.windows)
            })
        })
}
fn delta(before: &Accounts, next: &Accounts, from: i64, at: i64) -> Counts {
    let mut used = Counts::new();
    let mut reset = HashSet::new();
    for (id, a) in next {
        let Some(b) = before.get(id) else { continue };
        for (name, (amount, until)) in &a.windows {
            let Some((last, prior)) = b.windows.get(name) else {
                continue;
            };
            if *amount < last - 0.5
                || prior.is_some_and(|t| t <= at && (t > from || until != prior))
            {
                reset.insert(name);
            } else {
                *used.entry(name.clone()).or_default() += (amount - last).max(0.);
            }
        }
    }
    for name in reset {
        used.remove(name);
    }
    used
}
#[derive(Default)]
struct Pending {
    prev: Option<(i64, Accounts)>,
    busy: Counts,
    last_busy: bool,
}
#[derive(Default)]
pub(super) struct Tracker {
    file: Option<PathBuf>,
    intervals: VecDeque<Interval>,
    revision: u64,
    now: Option<(i64, Vec<(String, String)>)>,
    pending: BTreeMap<String, Pending>,
}
impl Tracker {
    pub(super) fn new(file: Option<PathBuf>) -> Self {
        let mut tracker = Self {
            file,
            ..Default::default()
        };
        if let Some(path) = &tracker.file {
            for raw in list(&read(path)["intervals"]).iter().rev() {
                if let Ok(i) = serde_json::from_value::<Interval>(raw.clone())
                    && i.valid()
                {
                    tracker.intervals.push_front(i);
                }
                if tracker.intervals.len() == MAX {
                    break;
                }
            }
        }
        tracker
    }
    pub(super) fn observe(&mut self, busy: &Value, at: i64) {
        let workers = list(busy)
            .iter()
            .filter_map(|w| {
                let key = text(w, "provider");
                provider(key)?;
                Some((
                    key.into(),
                    w["model"].as_str().filter(|s| safe(s))?.to_owned(),
                ))
            })
            .collect();
        if let Some((previous, workers)) = self.now.replace((at, workers)) {
            let step = at.saturating_sub(previous).clamp(0, 180_000);
            if step > 0 {
                for (key, model) in workers {
                    *self
                        .pending
                        .entry(key)
                        .or_default()
                        .busy
                        .entry(model)
                        .or_default() += step as f64;
                }
            }
        }
    }
    pub(super) fn sample(&mut self, providers: &Value, at: i64) -> u64 {
        let mut seen = HashSet::new();
        let mut changed = false;
        for p in list(providers) {
            let key = text(p, "key");
            let next = snapshot(p);
            if provider(key).is_none() || next.is_empty() {
                continue;
            }
            seen.insert(key);
            let pending = self.pending.entry(key.into()).or_default();
            if pending
                .prev
                .as_ref()
                .is_some_and(|(_, prev)| same(prev, &next))
            {
                continue;
            }
            let busy = std::mem::take(&mut pending.busy);
            let Some((from, prev)) = pending.prev.replace((at, next)) else {
                continue;
            };
            let used = delta(&prev, &pending.prev.as_ref().unwrap().1, from, at);
            let was_busy = std::mem::replace(&mut pending.last_busy, !busy.is_empty());
            if pending.last_busy {
                self.intervals.push_back(Interval {
                    provider: key.into(),
                    from,
                    to: at,
                    busy,
                    used,
                });
                changed = true;
            } else if was_busy
                && let Some(prior) = self.intervals.iter_mut().rev().find(|i| i.provider == key)
            {
                // An idle reading immediately after activity may be delayed billing.
                for (name, n) in used {
                    if n > 0.
                        && let Some(v) = prior.used.get_mut(&name)
                    {
                        *v += n;
                        changed = true;
                    }
                }
            }
        }
        self.pending.retain(|k, _| seen.contains(k.as_str()));
        let before = self.intervals.len();
        self.intervals
            .retain(|i| i.to >= at.saturating_sub(HISTORY));
        while self.intervals.len() > MAX {
            self.intervals.pop_front();
        }
        if changed || before != self.intervals.len() {
            self.revision += 1;
            if let Some(file) = &self.file {
                let _ = save(file, &json!({"intervals":self.intervals}));
            }
        }
        self.revision
    }
    pub(super) fn estimate(&self, p: &Value, model: &str, at: i64) -> Value {
        let accounts = live(p)
            .filter(|a| !list(&a["windows"]).is_empty())
            .collect::<Vec<_>>();
        if accounts.is_empty() {
            return Value::Null;
        }
        let recent = self
            .intervals
            .iter()
            .filter(|i| i.provider == text(p, "key") && i.to >= at.saturating_sub(HISTORY))
            .collect::<Vec<_>>();
        let own = recent
            .iter()
            .copied()
            .filter(|i| {
                !model.is_empty()
                    && i.time() > 0.
                    && i.busy.get(model).is_some_and(|ms| *ms >= 0.9 * i.time())
            })
            .collect::<Vec<_>>();
        let hours = |pool: &[&Interval]| pool.iter().fold(0.0, |sum, i| sum + i.time()) / HOUR;
        let (basis, pool) = if hours(&own) >= MIN {
            ("model", own)
        } else {
            ("provider", recent)
        };
        let worker_hours = hours(&pool);
        let learning = |h: f64| json!({"state":"learning","workerHours":h,"needHours":MIN});
        if worker_hours < MIN {
            return learning(worker_hours);
        }
        let mut windows = vec![];
        let mut seen = HashSet::new();
        let mut best = 0f64;
        for w in accounts.iter().flat_map(|a| list(&a["windows"])) {
            let name = text(w, "name");
            if !seen.insert(name) || (!model.is_empty() && !covers(name, model)) {
                continue;
            }
            let (mut time, mut used) = (0., 0.);
            for i in &pool {
                let Some(delta) = i.used.get(name) else {
                    continue;
                };
                let exposure = i
                    .busy
                    .iter()
                    .filter(|(m, _)| covers(name, m))
                    .map(|(_, n)| *n)
                    .sum::<f64>();
                if exposure > 0. {
                    time += exposure;
                    used += delta;
                }
            }
            let measured = time / HOUR;
            best = best.max(measured);
            if measured < MIN {
                continue;
            }
            let rate = used / measured;
            let left = accounts
                .iter()
                .filter_map(|a| {
                    list(&a["windows"]).iter().find(|w| w["name"] == name)?["usedPercent"].as_f64()
                })
                .map(|n| (100. - n).max(0.))
                .sum::<f64>();
            windows.push(json!({"name":name,"perHour":rate,"leftPercent":left,"hoursLeft":(rate>=0.05).then(||left/rate)}));
        }
        if windows.is_empty() {
            return learning(best);
        }
        json!({"state":"measured","basis":basis,"workerHours":worker_hours,"accounts":accounts.len(),"windows":windows})
    }
}
