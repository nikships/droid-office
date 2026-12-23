use super::{resolve, text};
use serde_json::{Value, json};
use std::path::Path;

pub(super) fn banner(p: &Value) -> String {
    let floors = p["floors"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let cwd = Path::new(text(&p["cwd"]));
    let project = text(&p["project"]);
    let local = if !project.is_empty()
        && floors
            .iter()
            .any(|f| resolve(cwd, text(&f["dir"])) == Path::new(project))
    {
        format!(" for {project}")
    } else {
        String::new()
    };
    let home = text(&p["home"]);
    let projects = text(&p["projectsDir"]);
    let where_ = if let Some(suffix) = projects
        .strip_prefix(home)
        .filter(|s| s.is_empty() || s.starts_with(std::path::MAIN_SEPARATOR))
    {
        format!("~{suffix}")
    } else {
        projects.to_owned()
    };
    let line = if floors.is_empty() {
        "no floors yet: add a project from the office".to_owned()
    } else {
        let names = floors
            .iter()
            .map(|f| text(&f["name"]))
            .collect::<Vec<_>>()
            .join(", ");
        format!(
            "{} floor{}: {names}",
            floors.len(),
            if floors.len() == 1 { "" } else { "s" }
        )
    };
    let scheme = if p["tls"] == true { "https" } else { "http" };
    let port = &p["port"];
    let path = text(&p["path"]);
    let links = if p["companion"] == true {
        "\n  🌐  Links for other computers: ⚙️ Settings → Phone & web → Web companion\n"
    } else {
        ""
    };
    let mut agent = p["resolved"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| format!("{} (via login shell)", text(&p["agent"])));
    agent.push_str(" --auto high");
    for arg in p["args"].as_array().into_iter().flatten() {
        agent.push(' ');
        agent.push_str(text(arg));
    }
    format!(
        "\n  🏢  droid-office is open{local}\n\n  {line} (checkouts are looked for in {where_})\n\n  {scheme}://localhost:{port}{path}\n{links}\n  agent: {agent}"
    )
}

pub(super) fn pairing(p: &Value) -> Result<Value, String> {
    let link = text(&p["link"]);
    if link.is_empty() {
        return Ok(json!([format!(
            "\n  Remote access: {}",
            p["reason"]
                .as_str()
                .unwrap_or("Tailscale HTTPS is not ready.")
        )]));
    }
    let url = format!(
        "{}{}?t={}",
        text(&p["origin"]),
        text(&p["path"]),
        text(&p["token"])
    );
    let line = format!(
        "\n  🔒 Remote access uses Tailscale HTTPS only. Sign both devices in to the same tailnet.\n  Web companion: {url}\n  Droid Office for Android: scan this pairing code, or open ⚙️ Settings → Phone & web.\n"
    );
    // One white module of padding, two vertical modules per terminal row.
    let code = qrcode::QrCode::new(link.as_bytes()).map_err(|e| e.to_string())?;
    let size = code.width() + 2;
    let dark = |x: usize, y: usize| {
        y >= size
            || (x > 0
                && y > 0
                && x < size - 1
                && y < size - 1
                && code[(x - 1, y - 1)] == qrcode::Color::Dark)
    };
    let mut qr = String::new();
    for y in (0..size).step_by(2) {
        if y != 0 {
            qr.push('\n');
        }
        qr.push_str("  ");
        for x in 0..size {
            qr.push(match (dark(x, y), dark(x, y + 1)) {
                (false, false) => '█',
                (false, true) => '▀',
                (true, false) => '▄',
                (true, true) => ' ',
            });
        }
    }
    Ok(json!([line, qr]))
}
