use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
const RUNS: usize = 30;
const CI: u64 = 45_000;
const ACTIONS: &str = "repos/{owner}/{repo}/actions";
const QUERY: &str = "query($path: ID!, $first: Int!) { project(fullPath: $path) { pipelines(first: $first) { nodes { id iid status source ref sha name createdAt startedAt finishedAt updatedAt path user { username } commit { title } } } } }";

impl Forge {
    fn workflow(&self, w: &Value) -> Option<Value> {
        let path = text(&w["path"]);
        let file = path.strip_prefix(".github/workflows/")?;
        if file.is_empty() || matches!(file, "." | "..") || file.contains(['/', '\\', ':']) {
            return None;
        }
        let local = project("workflowFile", json!({"dir":self.dir,"file":path})).ok()?;
        let yaml = local.as_str().map(str::to_owned).or_else(|| {
            let route = format!(
                "repos/{{owner}}/{{repo}}/contents/.github/workflows/{}",
                encode(file)
            );
            let body = self.api(&route, &["--jq", ".content"], CI, true).ok()?;
            let bytes = STANDARD
                .decode(body.split_whitespace().collect::<String>())
                .ok()?;
            Some(String::from_utf8_lossy(&bytes).into_owned())
        });
        let mut result = yaml
            .and_then(|y| project("dispatch", json!(y)).ok())
            .unwrap_or_else(|| json!({"manual":false,"inputs":[]}));
        result["id"] = json!(file);
        result["name"] = json!(w["name"].as_str().unwrap_or(path));
        result["path"] = json!(path);
        result["active"] = json!(w["state"] == "active");
        Some(result)
    }
    fn dispatch(&self, p: &Value) -> Reply {
        let branch = text(&p["ref"]);
        let inputs = &p["inputs"];
        let wf = &p["workflow"];
        let fields: Vec<_> = if self.lab {
            inputs
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(k, v)| {
                    (1..=255).contains(&k.len())
                        && k.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
                        && !text(v).is_empty()
                })
                .map(|(k, v)| format!("{k}:{}", text(v)))
                .collect()
        } else {
            list(&wf["inputs"])
                .iter()
                .filter_map(|i| {
                    let k = text(&i["name"]);
                    let v = text(&inputs[k]);
                    (!v.is_empty()).then(|| format!("{k}={v}"))
                })
                .collect()
        };
        let mut args = if self.lab {
            vec!["ci", "run", "--repo", &self.url, "--branch", branch]
        } else {
            vec!["workflow", "run", text(&wf["id"]), "--ref", branch]
        };
        for field in &fields {
            args.extend([if self.lab { "--variables" } else { "-f" }, field])
        }
        self.write(&args, LARGE)
    }
    pub(super) fn ci(&self, action: &str, p: &Value) -> Reply {
        let get = |route: &str| parse(&self.api(route, &[], CI, true)?);
        let base = &self.base;
        match action {
            "ci.runs" => {
                let mut rows = if self.lab {
                    self.graph(QUERY, json!({"first":RUNS}), CI)?
                        .pointer_mut("/pipelines/nodes")
                        .map(Value::take)
                        .unwrap_or_default()
                } else {
                    get(&format!("{ACTIONS}/runs?per_page={RUNS}"))?
                        .get_mut("workflow_runs")
                        .map(Value::take)
                        .unwrap_or_default()
                };
                let mut result = vec![];
                for row in rows.as_array_mut().into_iter().flatten().take(RUNS) {
                    result.push(if self.lab {
                        project(
                            "ci.gitlabPipeline",
                            json!({"pipeline":row,"host":self.host}),
                        )?
                    } else {
                        project("ci.githubRun", row.take())?
                    });
                }
                Ok(Value::Array(result))
            }
            "ci.jobs" => {
                let id = number(p)?;
                let rows = if self.lab {
                    get(&format!(
                        "{base}/pipelines/{id}/jobs?per_page=100&include_retried=false"
                    ))?
                } else {
                    get(&format!(
                        "{ACTIONS}/runs/{id}/jobs?per_page=100&filter=latest"
                    ))?
                    .get_mut("jobs")
                    .map(Value::take)
                    .unwrap_or_default()
                };
                let op = if self.lab {
                    "ci.gitlabJob"
                } else {
                    "ci.githubJob"
                };
                let jobs = Value::Array(
                    list(&rows)
                        .iter()
                        .take(100)
                        .map(|j| project(op, j.clone()))
                        .collect::<Result<_, _>>()?,
                );
                if self.lab {
                    project("ci.stageOrder", jobs)
                } else {
                    Ok(jobs)
                }
            }
            "ci.workflows" if self.lab => Ok(
                json!([{"id":"pipeline","name":"Pipeline","path":".gitlab-ci.yml","manual":true,"inputs":[],"active":true}]),
            ),
            "ci.workflows" => {
                let rows = get(&format!("{ACTIONS}/workflows?per_page=100"))?;
                Ok(Value::Array(
                    list(&rows["workflows"])
                        .iter()
                        .take(100)
                        .filter_map(|w| self.workflow(w))
                        .collect(),
                ))
            }
            "ci.default" => {
                let branch = if self.lab {
                    text(&get(base)?["default_branch"]).to_owned()
                } else {
                    self.command(
                        &[
                            "repo",
                            "view",
                            "--json",
                            "defaultBranchRef",
                            "--jq",
                            ".defaultBranchRef.name",
                        ],
                        NORMAL,
                        true,
                    )?
                    .trim()
                    .to_owned()
                };
                Ok(json!((!branch.is_empty()).then_some(branch)))
            }
            "ci.rerun" | "ci.cancel" => {
                let id = number(p)?;
                let cancel = action == "ci.cancel";
                let failed = p["failedOnly"] == true;
                if self.lab {
                    if cancel || failed {
                        let mode = if cancel { "cancel" } else { "retry" };
                        self.api(
                            &format!("{base}/pipelines/{id}/{mode}"),
                            &["--method", "POST"],
                            CI,
                            false,
                        )?;
                    } else {
                        self.api(
                            &format!("{base}/pipeline"),
                            &[
                                "--method",
                                "POST",
                                "-f",
                                &format!("ref={}", text(&p["branch"])),
                            ],
                            CI,
                            false,
                        )?;
                    }
                    Ok(Value::Null)
                } else {
                    let mut args = vec!["run", if cancel { "cancel" } else { "rerun" }, &id];
                    if !cancel && failed {
                        args.push("--failed")
                    }
                    self.write(&args, NORMAL)
                }
            }
            "ci.run" => self.dispatch(p),
            _ => Err("Unknown pipeline operation".into()),
        }
    }
}
