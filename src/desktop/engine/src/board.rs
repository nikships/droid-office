//! Issue lists, review state and CI polling. The host owns pending requests
//! and credentials. The board accepts only provider records and clock samples.
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
mod pipelines;
mod providers;
mod workflows;

fn text(x: &Value) -> &str {
    x.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn num(v: &Value) -> i64 {
    v.as_i64()
        .or_else(|| text(v).parse().ok())
        .unwrap_or_default()
}
fn time_ms(v: &Value) -> Option<i64> {
    time::OffsetDateTime::parse(text(v), &time::format_description::well_known::Rfc3339)
        .ok()
        .map(|t| (t.unix_timestamp_nanos() / 1_000_000) as i64)
}
fn some(target: &mut Value, key: &str, v: &Value) {
    if !v.is_null() {
        target[key] = v.clone()
    }
}

fn priority(labels: &Value) -> u8 {
    static P: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"^(?:p|priority[^a-zA-Z0-9_]*p?)([0-3])$").unwrap()
    });
    list(labels)
        .iter()
        .map(|label| {
            let s = text(&label["name"]).trim().to_ascii_lowercase();
            if let Some(c) = P.captures(&s) {
                return c[1].as_bytes()[0] - b'0';
            }
            if !s.contains("priority") && !matches!(s.as_str(), "critical" | "urgent" | "blocker") {
                return 4;
            }
            if ["critical", "urgent", "blocker", "highest"]
                .iter()
                .any(|w| s.contains(w))
            {
                0
            } else if s.contains("high") {
                1
            } else if ["medium", "normal", "moderate"]
                .iter()
                .any(|w| s.contains(w))
                || s.split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .any(|w| w == "med")
            {
                2
            } else if s.contains("low") || s.contains("minor") {
                3
            } else {
                4
            }
        })
        .min()
        .unwrap_or(4)
}
struct List {
    state: Value,
    asked: i64,
    edits: HashMap<i64, (Value, i64)>,
}
impl Default for List {
    fn default() -> Self {
        Self {
            state: json!({"items":[],"loading":false,"fetchedAt":0}),
            asked: 0,
            edits: HashMap::new(),
        }
    }
}
impl List {
    fn set(&mut self, p: &Value) {
        self.edits
            .insert(num(&p["n"]), (p["labels"].clone(), num(&p["now"])));
    }
    fn apply(&mut self, mut items: Value, asked: i64, sort: bool) -> Value {
        if let Some(rows) = items.as_array_mut() {
            for item in rows.iter_mut().filter(|r| r.is_object()) {
                let n = num(&item["number"]);
                if let Some((labels, at)) = self.edits.get(&n) {
                    if *at < asked {
                        self.edits.remove(&n);
                    } else {
                        item["labels"] = labels.clone()
                    }
                }
            }
            if sort {
                rows.sort_by_cached_key(|r| priority(&r["labels"]))
            }
        }
        items
    }
    fn update(&mut self, action: &str, mut p: Value) -> Result<Value, String> {
        let now = num(&p["now"]);
        let issue = p["kind"] == "issue";
        match action {
            "set" => {
                self.set(&p);
                return Ok(Value::Null);
            }
            "apply" => return Ok(self.apply(p["items"].take(), num(&p["asked"]), false)),
            "begin" => {
                if self.state["loading"] == true {
                    return Ok(Value::Null);
                }
                self.asked = now;
                self.state["loading"] = json!(true);
            }
            "list" => {
                if p["error"].is_string() {
                    self.state["loading"] = json!(false);
                    self.state["fetchedAt"] = json!(now);
                    self.state["error"] = p["error"].take();
                } else {
                    let items = self.apply(p["items"].take(), self.asked, issue);
                    self.state = json!({"items":items,"loading":false,"fetchedAt":now});
                }
            }
            "labels" => {
                self.set(&p);
                let items = self.state["items"].take();
                self.state["items"] = self.apply(items, now, issue)
            }
            "retryClose" => {
                return Ok(
                    if list(&self.state["items"])
                        .iter()
                        .any(|i| i["number"] == p["n"] && i["state"] == "OPEN")
                    {
                        json!(3000)
                    } else {
                        Value::Null
                    },
                );
            }
            _ => return Err(format!("Unknown board action {action}")),
        }
        Ok(self.state.clone())
    }
}

pub struct Board {
    issues: List,
    pulls: List,
    open: HashSet<i64>,
    announced: HashSet<i64>,
    pipelines: pipelines::Pipelines,
}
impl Board {
    pub fn new(init: Value) -> Result<Self, String> {
        Ok(Self {
            issues: List::default(),
            pulls: List::default(),
            open: HashSet::new(),
            announced: HashSet::new(),
            pipelines: pipelines::Pipelines::new(init),
        })
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        if let Some(key) = action.strip_prefix("ci.") {
            return self.pipelines.call(key, p);
        }
        if let Some(key) = action.strip_prefix("provider.") {
            return providers::project(key, p);
        }
        Ok(match action {
            "priority" => json!(priority(&p)),
            "intervals" => json!({"refresh":90000,"labels":60000,"tick":2000,"afterAction":4000}),
            "announced" => {
                self.announced.insert(num(&p));
                Value::Null
            }
            "merged" => {
                let mut open = HashSet::new();
                let mut merged = vec![];
                for item in list(&p) {
                    let id = num(&item["number"]);
                    match text(&item["state"]) {
                        "OPEN" => {
                            open.insert(id);
                        }
                        "MERGED" if !self.announced.remove(&id) && self.open.contains(&id) => {
                            merged.push(item)
                        }
                        _ => {}
                    }
                }
                self.open = open;
                json!(merged)
            }
            "workflowFile" => workflows::local(&p),
            "yaml" => workflows::parse(text(&p)),
            "dispatch" => workflows::dispatch(text(&p)),
            _ => {
                if p["kind"] == "issue" {
                    self.issues.update(action, p)?
                } else {
                    self.pulls.update(action, p)?
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn label_overrides_apply_only_to_older_reads_and_stable_sort() {
        let mut b = Board::new(Value::Null).unwrap();
        let labels = json!([{"name":"Priority: P0"}]);
        let rows = json!([{"number":1,"labels":[{"name":"priority: low"}]},{"number":2,"labels":[]},{"number":3,"labels":[]}]);
        b.call("begin", json!({"kind":"issue","now":2})).unwrap();
        assert!(
            b.call("begin", json!({"kind":"issue","now":3}))
                .unwrap()
                .is_null()
        );
        b.call(
            "labels",
            json!({"kind":"issue","n":3,"labels":labels,"now":4}),
        )
        .unwrap();
        let result = b
            .call("list", json!({"kind":"issue","items":rows,"now":5}))
            .unwrap();
        assert_eq!(result["items"][0]["number"], 3);
        b.call("begin", json!({"kind":"issue","now":6})).unwrap();
        let result = b
            .call("list", json!({"kind":"issue","items":rows,"now":7}))
            .unwrap();
        assert_eq!(result["items"], rows);
    }

    #[test]
    fn provider_records_are_projected_not_passed_through() {
        let mut b = Board::new(Value::Null).unwrap();
        let row = json!({"number":1,"token":"private","body":"example","headRefName":"branch","state":"OPEN",
            "author":{"login":"A","email":"private"},"labels":[{"name":"bug","color":"cc5522"}],
            "statusCheckRollup":[{"status":"COMPLETED","conclusion":"FAILURE","name":"lint",
                "startedAt":"2025-02-13T10:11:12Z","completedAt":"2025-02-13T10:13:12Z"}]});
        let result = b.call("provider.pulls", json!({"rows":[row,row]})).unwrap();
        assert_eq!(list(&result).len(), 1);
        assert_eq!(result[0]["checks"], "fail");
        assert_eq!(result[0]["labels"][0]["color"], "#cc5522");
        assert!(!result.to_string().contains("private"));
        let detail = b.call("provider.pullDetail", json!({"row":row})).unwrap();
        assert_eq!(detail["checks"][0]["durationMs"], 120000);
        assert!(!detail.to_string().contains("private"));
    }

    #[test]
    fn polling_tracks_live_runs_separately_from_visible_snapshot() {
        let mut b = Board::new(Value::Null).unwrap();
        b.call("ci.begin", json!({"now":100})).unwrap();
        b.call(
            "ci.result",
            json!({"runs":[{"id":4,"state":"running"}],"workflows":[],"now":150}),
        )
        .unwrap();
        assert_eq!(
            b.call("ci.due", json!({"now":8100,"active":true})).unwrap(),
            true
        );
        assert_eq!(
            b.call("ci.due", json!({"now":8100,"active":false}))
                .unwrap(),
            false
        );
        b.call("ci.replace", json!({"runs":[{"id":4,"state":"failure"}]}))
            .unwrap();
        assert_eq!(
            b.call("ci.validate", json!({"action":"rerun","id":4}))
                .unwrap()["run"]["id"],
            4
        );
        let result = b
            .call(
                "ci.result",
                json!({"runs":[{"id":4,"state":"failure"}],"workflows":[],"now":9000}),
            )
            .unwrap();
        assert_eq!(list(&result["finished"]).len(), 1);
    }
}
