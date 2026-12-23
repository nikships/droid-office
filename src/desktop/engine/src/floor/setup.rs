use super::text;
use serde_json::{Value, json};

#[derive(Default)]
pub(super) struct Setup {
    cache: Option<(String, Value)>,
    failed: Option<String>,
}
impl Setup {
    pub(super) fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        match action {
            "cached" => Ok(self
                .cache
                .as_ref()
                .filter(|(base, inputs)| {
                    p["base"] == *base
                        && (p["recheck"] != true || text(&inputs["error"]).is_empty())
                })
                .map(|(_, v)| v.clone())
                .unwrap_or_default()),
            "inspected" => {
                self.cache = Some((text(&p["base"]).to_owned(), p["inputs"].clone()));
                Ok(Value::Null)
            }
            "warning" => Ok(
                if self.failed.is_some()
                    && self.failed.as_deref() == p["revision"].as_str()
                    && p["warning"] != "invalid"
                {
                    json!("failed")
                } else {
                    p["warning"].clone()
                },
            ),
            "completed" => {
                if p["plan"] == p["key"] {
                    self.failed = if p["failed"] == true {
                        Some(text(&p["revision"]).to_owned())
                    } else {
                        None
                    }
                }
                Ok(Value::Null)
            }
            "saved" => {
                self.failed = None;
                Ok(Value::Null)
            }
            "override" => {
                let s = &p["state"];
                if s["git"] != true {
                    return Err("Only Git floors have worktrees.".into());
                }
                if p["revision"] != s["revision"] {
                    return Err("The setup changed. Review the updated plan before saving.".into());
                }
                let change = p.get("change").ok_or("Invalid worktree setup.")?;
                if change.is_null() {
                    return Ok(Value::Null);
                }
                let mut out = json!({"by":p["by"],"at":p["at"]});
                if change == "automatic" {
                    if s["warning"] != "missing" {
                        return Err(
                            "Review the current configuration before using automatic setup.".into(),
                        );
                    }
                    out["setup"] = json!(text(&s["suggestion"]["setup"]));
                    out["copy"] = s["resolved"]["copy"].clone();
                    out["automatic"] = json!(true);
                } else {
                    if let Some(problem) = p["problem"].as_str() {
                        return Err(problem.to_owned());
                    }
                    out["setup"] = json!(text(&change["setup"]).trim());
                    out["copy"] = p["patterns"].clone();
                }
                Ok(out)
            }
            _ => Err(format!("Unknown floor setup action {action}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_late_completion_cannot_replace_the_current_warning() {
        let mut setup = Setup::default();
        setup
            .call(
                "completed",
                json!({"key":"a","plan":"b","revision":"1","failed":true}),
            )
            .unwrap();
        let query = json!({"revision":"1","warning":"missing"});
        assert_eq!(setup.call("warning", query.clone()).unwrap(), "missing");
        setup
            .call(
                "completed",
                json!({"key":"b","plan":"b","revision":"1","failed":true}),
            )
            .unwrap();
        assert_eq!(setup.call("warning", query).unwrap(), "failed");
        assert_eq!(
            setup
                .call("warning", json!({"revision":"1","warning":"invalid"}))
                .unwrap(),
            "invalid"
        );
    }
}
