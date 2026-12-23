use super::*;
const ISSUES: &str =
    "number,title,state,url,author,labels,assignees,createdAt,updatedAt,body,comments";
const PULLS: &str = "number,title,state,isDraft,url,author,labels,reviewDecision,headRefName,headRefOid,baseRefName,createdAt,updatedAt,additions,deletions,statusCheckRollup,body,closingIssuesReferences";
const DETAILS: &str = "number,body,state,isDraft,reviewDecision,headRefName,baseRefName,mergeable,mergeStateStatus,commits,comments,reviews,statusCheckRollup";
const LINES: &str =
    ".[] | {id, in_reply_to_id, path, line, side, body, user: .user.login, created_at, html_url}";
const COMMENT: &str =
    "{id: .node_id, author: {login: .user.login}, body, createdAt: .created_at, url: .html_url}";
const RELEASE: &str = "{tag_name, draft, prerelease, assets: [.assets[] | {name, browser_download_url, size, digest, state}]}";

fn lines(out: &str) -> Result<Vec<Value>, String> {
    out.lines()
        .filter(|line| !line.trim().is_empty())
        .map(parse)
        .collect()
}
fn release_args(repo: &str) -> Vec<String> {
    vec![
        "api".into(),
        format!("repos/{repo}/releases/latest"),
        "--jq".into(),
        RELEASE.into(),
    ]
}
fn release(repo: &str, s: &str) -> Reply {
    parse(s)
        .ok()
        .filter(Value::is_object)
        .ok_or_else(|| format!("gh answered something other than {repo}'s latest release"))
}

impl Forge {
    fn github_list(&self, pull: bool) -> Reply {
        let (kind, fields, states): (_, _, &[(&str, usize)]) = if pull {
            (
                "pr",
                PULLS,
                &[("open", 150), ("merged", 30), ("closed", 40)],
            )
        } else {
            ("issue", ISSUES, &[("open", 300), ("closed", 40)])
        };
        let mut rows = vec![];
        for (state, limit) in states {
            let out = self.command(
                &[
                    kind,
                    "list",
                    "--state",
                    state,
                    "--limit",
                    &limit.to_string(),
                    "--json",
                    fields,
                ],
                NORMAL,
                true,
            )?;
            let items = parse(&out)?;
            rows.extend(
                items
                    .as_array()
                    .ok_or("Expected a GitHub list")?
                    .iter()
                    .take(*limit)
                    .cloned(),
            );
        }
        project(
            if pull {
                "provider.pulls"
            } else {
                "provider.issues"
            },
            json!({"rows":rows}),
        )
    }
    fn github_labels(&self, p: &Value) -> Reply {
        let path = format!("repos/{{owner}}/{{repo}}/issues/{}/labels", number(p)?);
        let jq = "[.[] | {name, color}]";
        let mut saved = None;
        let mut args = vec!["api", "--method", "POST", &path];
        let labels = strings(&p["add"])
            .iter()
            .map(|l| format!("labels[]={l}"))
            .collect::<Vec<_>>();
        if !labels.is_empty() {
            for l in &labels {
                args.extend(["-f", l]);
            }
            args.extend(["--jq", jq]);
            saved = Some(self.command(&args, NORMAL, false)?);
        }
        for name in strings(&p["remove"]) {
            match self.command(
                &[
                    "api",
                    "--method",
                    "DELETE",
                    &format!("{path}/{}", encode(name)),
                    "--jq",
                    jq,
                ],
                NORMAL,
                false,
            ) {
                Ok(out) => saved = Some(out),
                Err(e) if e.to_ascii_lowercase().contains("label does not exist") => {}
                Err(e) => return Err(e),
            }
        }
        let out = match saved {
            Some(s) => s,
            None => self.command(
                &["api", &format!("{path}?per_page=100"), "--jq", jq],
                NORMAL,
                true,
            )?,
        };
        project("provider.labels", json!({"rows":parse(&out)?}))
    }
    pub(super) fn github(&self, action: &str, p: &Value) -> Reply {
        let body = text(&p["body"]);
        let repo = text(&p["repo"]);
        let read = |args: &[&str]| self.command(args, NORMAL, true);
        match action {
            "release.args" => Ok(json!(release_args(repo))),
            "release.parse" => release(repo, text(&p["out"])),
            "release" => release(
                repo,
                &self.command(
                    &release_args(repo)
                        .iter()
                        .map(String::as_str)
                        .collect::<Vec<_>>(),
                    20_000,
                    true,
                )?,
            ),
            "create" => {
                let mut args = vec!["pr", "create", "--head", text(&p["head"])];
                if let Some(base) = p["base"].as_str().filter(|s| !s.is_empty()) {
                    args.extend(["--base", base]);
                }
                args.extend(["--title", text(&p["title"]), "--body", body]);
                let out = self.command(&args, 120_000, false)?;
                let url = out.trim().lines().next_back().unwrap_or_default();
                let n = url
                    .split_once("/pull/")
                    .and_then(|(_, tail)| {
                        tail.split(|c: char| !c.is_ascii_digit())
                            .next()?
                            .parse::<u64>()
                            .ok()
                    })
                    .filter(|n| *n > 0)
                    .ok_or_else(|| {
                        format!(
                            "gh did not return a pull request URL ({})",
                            out.trim().chars().take(120).collect::<String>()
                        )
                    })?;
                Ok(json!({"number":n,"url":url}))
            }
            "find" => {
                let out = read(&[
                    "pr",
                    "list",
                    "--head",
                    text(&p["branch"]),
                    "--state",
                    "open",
                    "--limit",
                    "1",
                    "--json",
                    "number,url",
                ])?;
                if out.is_empty() {
                    return Ok(Value::Null);
                }
                let row = &parse(&out)?[0];
                if row.is_null() {
                    return Ok(Value::Null);
                }
                Ok(json!({"number":row["number"],"url":row["url"]}))
            }
            "body" => Ok(json!(
                read(&[
                    "pr",
                    "view",
                    text(&p["url"]),
                    "--json",
                    "body",
                    "--jq",
                    ".body"
                ])?
                .trim()
            )),
            "setBody" => self.write(&["pr", "edit", text(&p["url"]), "--body", body], NORMAL),
            "repo" => project(
                "provider.repo",
                json!({"row":parse(&read(&["repo","view","--json","nameWithOwner,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed"])?)?}),
            ),
            "viewer" => Ok(json!(read(&["api", "user", "--jq", ".login"])?.trim())),
            "pullDetail" => {
                let n = number(p)?;
                let row = parse(&read(&["pr", "view", &n, "--json", DETAILS])?)?;
                let notes = lines(&read(&[
                    "api",
                    &format!("repos/{{owner}}/{{repo}}/pulls/{n}/comments?per_page=100"),
                    "--paginate",
                    "--jq",
                    LINES,
                ])?)?;
                project(
                    "provider.pullDetail",
                    json!({"row":row,"lines":notes,"repo":p["repo"],"viewer":p["viewer"]}),
                )
            }
            "issueDetail" => {
                let row = parse(&read(&[
                    "issue",
                    "view",
                    &number(p)?,
                    "--json",
                    "number,state,body,comments",
                ])?)?;
                project(
                    "provider.issueDetail",
                    json!({"row":row,"viewer":p["viewer"]}),
                )
            }
            "diff" => Ok(json!(self.command(
                &["pr", "diff", &number(p)?, "--color", "never"],
                LARGE,
                true
            )?)),
            "comment" => {
                let out = self.command(
                    &[
                        "api",
                        "--method",
                        "POST",
                        &format!("repos/{{owner}}/{{repo}}/issues/{}/comments", number(p)?),
                        "-f",
                        &format!("body={body}"),
                        "--jq",
                        COMMENT,
                    ],
                    NORMAL,
                    false,
                )?;
                Ok(project("provider.comments", json!([parse(&out)?]))?[0].clone())
            }
            "merge" => {
                let n = number(p)?;
                let method = match text(&p["method"]) {
                    "squash" => "--squash",
                    "merge" => "--merge",
                    "rebase" => "--rebase",
                    _ => return Err("Invalid merge method".into()),
                };
                let mut args = vec![
                    "pr",
                    "merge",
                    &n,
                    method,
                    "--repo",
                    text(&p["repo"]["nameWithOwner"]),
                ];
                if p["deleteBranch"] == true {
                    args.push("--delete-branch")
                }
                if p["auto"] == true {
                    args.push("--auto")
                }
                self.write(&args, 90_000)
            }
            "close" => {
                let n = number(p)?;
                let issue = p["kind"] == "issue";
                let opts = &p["opts"];
                let comment = format!("--comment={}", text(&opts["comment"]));
                let reason = format!("--reason={}", text(&opts["reason"]));
                let mut args = vec![
                    if issue { "issue" } else { "pr" },
                    "close",
                    &n,
                    "--repo",
                    text(&p["repo"]["nameWithOwner"]),
                ];
                if !text(&opts["comment"]).is_empty() {
                    args.push(&comment)
                }
                if issue && opts["reason"].is_string() {
                    args.push(&reason)
                }
                if !issue && opts["deleteBranch"] == true {
                    args.push("--delete-branch")
                }
                self.write(&args, NORMAL)
            }
            "claim" => self.write(
                &["issue", "edit", &number(p)?, "--add-assignee", "@me"],
                NORMAL,
            ),
            "issues" | "pulls" => self.github_list(action == "pulls"),
            "labels" => project(
                "provider.labels",
                json!({"rows":lines(&read(&["api","repos/{owner}/{repo}/labels?per_page=100","--paginate","--jq",".[] | {name, color, description}"])?)?,"description":true}),
            ),
            "changeLabels" => self.github_labels(p),
            _ => Err("Unknown GitHub request".into()),
        }
    }
}
