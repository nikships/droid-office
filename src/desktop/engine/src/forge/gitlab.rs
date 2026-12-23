use super::*;
use std::collections::HashSet;
const ISSUE: &str = "iid title state webUrl createdAt updatedAt description userNotesCount author { username } labels { nodes { title color } } assignees { nodes { username } }";
const PULL: &str = "iid title state draft webUrl createdAt updatedAt description sourceBranch targetBranch diffHeadSha author { username } labels { nodes { title color } } approvedBy { nodes { username } } approvalsLeft reviewers { nodes { mergeRequestInteraction { reviewState } } } diffStatsSummary { additions deletions } headPipeline { status }";
const MR: &str = "query($path: ID!, $iid: String!) { project(fullPath: $path) { mergeRequest(iid: $iid) { iid description state draft sourceBranch targetBranch detailedMergeStatus conflicts commitCount approvalsLeft approvedBy { nodes { username } } reviewers { nodes { mergeRequestInteraction { reviewState } } } headPipeline { jobs(first: 100, retried: false) { nodes { name status allowFailure webPath stage { name } } } } } } }";
fn pages(out: &str) -> Reply {
    let mut rows = vec![];
    for item in serde_json::Deserializer::from_str(out).into_iter::<Value>() {
        match item.map_err(|e| format!("Invalid GitLab page: {e}"))? {
            Value::Array(items) => rows.extend(items),
            row => rows.push(row),
        }
    }
    Ok(Value::Array(rows))
}
fn hosts() -> Vec<String> {
    static HOST: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^[a-z0-9.-]+\.[a-z]{2,}(?::[0-9]+)?$").unwrap());
    let mut cmd = Command::new("glab");
    cmd.args(["auth", "status"])
        .env("NO_COLOR", "1")
        .env("GLAB_NO_PROMPT", "1");
    let Ok(out) = capture(&mut cmd, Duration::from_secs(10), 1024 * 1024) else {
        return vec![];
    };
    let mut result = vec![];
    for bytes in [out.stdout, out.stderr] {
        for line in String::from_utf8_lossy(&bytes)
            .lines()
            .map(str::trim)
            .filter(|s| HOST.is_match(s))
        {
            result.push(line.to_ascii_lowercase());
        }
    }
    result
}
impl Forge {
    pub(super) fn is_gitlab(&mut self, host: &str) -> bool {
        let name = host.to_ascii_lowercase();
        name.starts_with("gitlab.")
            || name.contains(".gitlab.")
            || self.hosts.get_or_insert_with(hosts).contains(&name)
    }
    pub(super) fn graph(&self, query: &str, vars: Value, ms: u64) -> Reply {
        let q = format!("query={query}");
        let path = format!("path={}", self.path);
        let mut args = vec!["-f", &q, "-f", &path];
        let fields = vars
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(_, v)| !v.is_null())
            .map(|(k, v)| {
                if let Some(s) = v.as_str() {
                    ("-f", format!("{k}={s}"))
                } else {
                    ("-F", format!("{k}={v}"))
                }
            })
            .collect::<Vec<_>>();
        for (flag, field) in &fields {
            args.extend([*flag, field]);
        }
        let mut result = parse(&self.api("graphql", &args, ms, true)?)?;
        let errors = list(&result["errors"]);
        if !errors.is_empty() {
            return Err(errors
                .iter()
                .map(|e| text(&e["message"]))
                .collect::<Vec<_>>()
                .join("; "));
        }
        if !result["data"]["project"].is_object() {
            return Err(PROJECT_NOT_FOUND.into());
        }
        Ok(result["data"]["project"].take())
    }
    fn gitlab_list(&self, pull: bool) -> Reply {
        let (kind, resource, fields, st, sort_type, limit) = if pull {
            (
                "mergeRequests",
                "merge_requests",
                PULL,
                "MergeRequestState",
                "MergeRequestSort",
                150,
            )
        } else {
            ("issues", "issues", ISSUE, "IssuableState", "IssueSort", 300)
        };
        let query = format!(
            "query($path: ID!, $state: {st}, $sort: {sort_type}, $first: Int!, $after: String) {{ project(fullPath: $path) {{ {kind}(state: $state, sort: $sort, first: $first, after: $after) {{ pageInfo {{ hasNextPage endCursor }} nodes {{ {fields} }} }} }} }}"
        );
        let mut rows = vec![];
        for (state, sort, limit) in [
            ("opened", "CREATED_DESC", limit),
            ("merged", "MERGED_AT_DESC", if pull { 30 } else { 0 }),
            ("closed", "UPDATED_DESC", 40),
        ] {
            let mut remaining: usize = limit;
            let mut seen = HashSet::new();
            let mut after = None;
            while remaining > 0 {
                let first = remaining.min(100);
                let vars = json!({"state":state,"sort":sort,"first":first,"after":after});
                let result = match self.graph(&query, vars, LARGE) {
                    Ok(result) => result,
                    Err(e) if e == PROJECT_NOT_FOUND && after.is_none() => {
                        // An empty project occasionally returns null via GraphQL.
                        // Confirm the empty list with REST before clearing anything.
                        let rest = self.api(
                            &format!("{}/{resource}?state={state}&per_page=1", self.base),
                            &[],
                            NORMAL,
                            true,
                        )?;
                        if parse(&rest)?.as_array().is_some_and(Vec::is_empty) {
                            break;
                        }
                        return Err(e);
                    }
                    Err(e) => return Err(e),
                };
                let page = &result[kind];
                let items = list(&page["nodes"]);
                rows.extend(items.iter().take(first).cloned());
                remaining -= items.len().min(first);
                if page["pageInfo"]["hasNextPage"] != true || remaining == 0 {
                    break;
                }
                let cursor = text(&page["pageInfo"]["endCursor"]);
                if items.is_empty() || cursor.is_empty() || !seen.insert(cursor.to_owned()) {
                    return Err("GitLab returned a non-advancing page cursor".into());
                }
                after = Some(cursor.to_owned());
            }
        }
        project(
            if pull {
                "provider.pulls"
            } else {
                "provider.issues"
            },
            json!({"forge":"gitlab","rows":rows,"project":self.url}),
        )
    }
    pub(super) fn gitlab(&self, action: &str, p: &Value) -> Reply {
        let base = &self.base;
        let url = &self.url;
        let body = text(&p["body"]);
        let resource = if p["kind"] == "issue" {
            "issues"
        } else {
            "merge_requests"
        };
        let rest = |endpoint: &str| parse(&self.api(endpoint, &[], NORMAL, true)?);
        let notes = |endpoint: &str| pages(&self.api(endpoint, &["--paginate"], LARGE, true)?);
        let mutate = |endpoint: &str, args: &[&str]| self.api(endpoint, args, NORMAL, false);
        match action {
            "issues" | "pulls" => self.gitlab_list(action == "pulls"),
            "repo" => project(
                "provider.repo",
                json!({"forge":"gitlab","row":rest(base)?,"path":self.path}),
            ),
            "viewer" => Ok(json!(text(&rest("user")?["username"]))),
            "pullDetail" => {
                let n = number(p)?;
                let row = &self.graph(MR, json!({"iid":n}), LARGE)?["mergeRequest"];
                if row.is_null() {
                    return Err(format!("There's no merge request !{n} in {}", self.path));
                }
                let discussions = notes(&format!(
                    "{base}/merge_requests/{n}/discussions?per_page=100"
                ))?;
                project(
                    "provider.pullDetail",
                    json!({"forge":"gitlab","row":row,"url":format!("{url}/-/merge_requests/{n}"),"host":self.host,"discussions":discussions,"repo":p["repo"],"viewer":p["viewer"]}),
                )
            }
            "diff" => Ok(json!(self.command(
                &["mr", "diff", &number(p)?, "--repo", url, "--raw"],
                LARGE,
                true
            )?)),
            "issueDetail" => {
                let n = number(p)?;
                let row = rest(&format!("{base}/issues/{n}"))?;
                let notes = notes(&format!(
                    "{base}/issues/{n}/notes?sort=asc&order_by=created_at&per_page=100"
                ))?;
                project(
                    "provider.issueDetail",
                    json!({"forge":"gitlab","row":row,"url":format!("{url}/-/issues/{n}"),"notes":notes,"viewer":p["viewer"]}),
                )
            }
            "comment" => {
                let n = number(p)?;
                let note = parse(&mutate(
                    &format!("{base}/{resource}/{n}/notes"),
                    &["--method", "POST", "-f", &format!("body={body}")],
                )?)?;
                let id = if note["id"].is_string() {
                    text(&note["id"]).to_string()
                } else {
                    note["id"].to_string()
                };
                Ok(
                    json!({"id":id,"author":text(&note["author"]["username"]),"body":text(&note["body"]),"createdAt":text(&note["created_at"]),"url":format!("{url}/-/{resource}/{n}#note_{id}")}),
                )
            }
            "merge" => {
                let squash = format!(
                    "squash={}",
                    p["method"] == "squash" || p["repo"]["squashAlways"] == true
                );
                let remove = format!("should_remove_source_branch={}", p["deleteBranch"] == true);
                let mut args = vec!["--method", "PUT", "-F", &squash, "-F", &remove];
                if p["auto"] == true {
                    args.extend([
                        "-F",
                        "auto_merge=true",
                        "-F",
                        "merge_when_pipeline_succeeds=true",
                    ])
                }
                self.api(
                    &format!("{base}/merge_requests/{}/merge", number(p)?),
                    &args,
                    90_000,
                    false,
                )?;
                Ok(Value::Null)
            }
            "close" => {
                let path = format!("{base}/{resource}/{}", number(p)?);
                let opts = &p["opts"];
                let comment = text(&opts["comment"]);
                if !comment.is_empty() {
                    mutate(
                        &format!("{path}/notes"),
                        &["--method", "POST", "-f", &format!("body={comment}")],
                    )?;
                }
                let closed = parse(&mutate(
                    &path,
                    &["--method", "PUT", "-f", "state_event=close"],
                )?)?;
                let branch = text(&closed["source_branch"]);
                if p["kind"] == "pull" && opts["deleteBranch"] == true && !branch.is_empty() {
                    mutate(
                        &format!("{base}/repository/branches/{}", encode(branch)),
                        &["--method", "DELETE"],
                    )?;
                }
                Ok(Value::Null)
            }
            "claim" => {
                let me = text(&p["viewer"]);
                if me.is_empty() {
                    return Err("glab can't say who it's signed in as".into());
                }
                self.write(
                    &[
                        "issue",
                        "update",
                        &number(p)?,
                        "--repo",
                        url,
                        "--assignee",
                        &format!("+{me}"),
                    ],
                    NORMAL,
                )
            }
            "labels" => project(
                "provider.labels",
                json!({"forge":"gitlab","rows":notes(&format!("{base}/labels?per_page=100"))?,"description":true}),
            ),
            "changeLabels" => {
                let add = strings(&p["add"]);
                let remove = strings(&p["remove"]);
                if add.iter().chain(&remove).any(|s| s.contains(',')) {
                    return Err("GitLab label names can't contain a comma".into());
                }
                let mut args = vec!["--method", "PUT"];
                let plus = format!("add_labels={}", add.join(","));
                let minus = format!("remove_labels={}", remove.join(","));
                if !add.is_empty() {
                    args.extend(["-f", &plus])
                }
                if !remove.is_empty() {
                    args.extend(["-f", &minus])
                }
                let saved = parse(&mutate(
                    &format!("{base}/{resource}/{}", number(p)?),
                    &args,
                )?)?;
                Ok(json!(list(&saved["labels"])))
            }
            "labelColors" => Ok(Value::Array(
                strings(&p["names"])
                    .iter()
                    .map(|name| {
                        let color = list(&p["known"])
                            .iter()
                            .find(|l| l["name"] == *name)
                            .and_then(|l| l["color"].as_str())
                            .unwrap_or("#888888");
                        json!({"name":name,"color":color})
                    })
                    .collect(),
            )),
            "create" => {
                let description = format!("--description={body}");
                let mut args = vec![
                    "mr",
                    "create",
                    "--repo",
                    url,
                    "--head",
                    url,
                    "--source-branch",
                    text(&p["head"]),
                    "--title",
                    text(&p["title"]),
                    &description,
                    "--yes",
                ];
                if let Some(base) = p["base"].as_str().filter(|s| !s.is_empty()) {
                    args.extend(["--target-branch", base])
                }
                let out = self.command(&args, 120_000, false)?;
                static MR_URL: LazyLock<Regex> = LazyLock::new(|| {
                    Regex::new(r"https?://\S+/-/merge_requests/([0-9]+)").unwrap()
                });
                let found = MR_URL
                    .captures(&out)
                    .and_then(|m| Some((m[1].parse::<u64>().ok()?, m[0].to_owned())))
                    .filter(|(n, _)| *n > 0);
                let Some((number, url)) = found else {
                    return Err(format!(
                        "glab did not return a merge request URL ({})",
                        out.trim().chars().take(120).collect::<String>()
                    ));
                };
                Ok(json!({"number":number,"url":url}))
            }
            "find" => {
                let out = self.command(
                    &[
                        "mr",
                        "list",
                        "--repo",
                        url,
                        "--source-branch",
                        text(&p["branch"]),
                        "--output",
                        "json",
                        "--per-page",
                        "1",
                    ],
                    NORMAL,
                    true,
                )?;
                if out.is_empty() {
                    return Ok(Value::Null);
                }
                let row = &parse(&out)?[0];
                if row.is_null() {
                    return Ok(Value::Null);
                }
                let n = row["iid"]
                    .as_u64()
                    .or_else(|| text(&row["iid"]).parse().ok());
                Ok(json!({"number":n,"url":row["web_url"]}))
            }
            "body" => {
                let out = self.command(
                    &["mr", "view", &number(p)?, "--repo", url, "--output", "json"],
                    NORMAL,
                    true,
                )?;
                if out.is_empty() {
                    return Ok(json!(""));
                }
                Ok(json!(text(&parse(&out)?["description"]).trim()))
            }
            "setBody" => self.write(
                &[
                    "mr",
                    "update",
                    &number(p)?,
                    "--repo",
                    url,
                    "--description",
                    body,
                ],
                NORMAL,
            ),
            _ => Err("Unknown GitLab request".into()),
        }
    }
}
