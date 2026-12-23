//! Match loading references only. Anchors, scripts' source text and HTML
//! comments must not cause unrelated workspace files to be collected.
use super::*;
use regex::Captures;

fn css(styles: &str, out: &mut Vec<String>) {
    let clean = pattern!(r"(?s)/\*.*?\*/").replace_all(styles, "");
    let urls = pattern!(r#"(?i)url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)"#);
    for m in urls.captures_iter(&clean) {
        if let Some(s) = (1..=3).find_map(|k| m.get(k)) {
            out.push(s.as_str().to_owned());
        }
    }
    for m in pattern!(r#"(?i)@import\s+["']([^"']+)["']"#).captures_iter(&clean) {
        out.push(m[1].to_owned());
    }
}
fn loads(tag: &str, attr: &str) -> bool {
    match tag {
        "img" | "source" => matches!(attr, "src" | "srcset"),
        "script" | "audio" | "track" | "embed" | "input" | "iframe" => attr == "src",
        "link" => attr == "href",
        "video" => matches!(attr, "src" | "poster"),
        "object" => attr == "data",
        "image" | "use" => matches!(attr, "href" | "xlink:href"),
        _ => false,
    }
}
fn html(page: &str, out: &mut Vec<String>) {
    let mut styles = vec![];
    let clean = pattern!(r"(?s)<!--.*?-->").replace_all(page, "");
    let clean = pattern!(r"(?si)(<script\b[^>]*>).*?</script\s*>").replace_all(&clean, "$1");
    let clean =
        pattern!(r"(?si)<style\b[^>]*>(.*?)</style\s*>").replace_all(&clean, |m: &Captures<'_>| {
            styles.push(m[1].to_owned());
            ""
        });
    let attrs = pattern!(r#"([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?"#);
    for element in pattern!(r"<([a-zA-Z][a-zA-Z0-9_:-]*)\b([^>]*)>").captures_iter(&clean) {
        let tag = element[1].to_ascii_lowercase();
        for attr in attrs.captures_iter(&element[2]) {
            let name = attr[1].to_ascii_lowercase();
            if name != "style" && !loads(&tag, &name) {
                continue;
            }
            let raw = (2..=4).find_map(|k| attr.get(k)).map_or("", |v| v.as_str());
            let decoded =
                pattern!(r"&(amp|quot|apos|#39|lt|gt);").replace_all(raw, |m: &Captures<'_>| {
                    match &m[1] {
                        "amp" => "&",
                        "quot" => "\"",
                        "apos" | "#39" => "'",
                        "lt" => "<",
                        "gt" => ">",
                        _ => "",
                    }
                });
            match name.as_str() {
                "style" => styles.push(decoded.into_owned()),
                "srcset" => out.extend(
                    decoded
                        .split(',')
                        .filter_map(|v| v.split_whitespace().next())
                        .map(str::to_owned),
                ),
                _ => out.push(decoded.into_owned()),
            }
        }
    }
    for style in styles {
        css(&style, out);
    }
}
pub(super) fn refs(action: &str, input: &str) -> Value {
    let mut out = vec![];
    if action == "html" {
        html(input, &mut out);
    } else {
        css(input, &mut out);
    }
    json!(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn collect_only_loading_references_and_inline_styles() {
        let page = r#"<!--<img src="hidden">--><script src='app.js'>let i="<img src='hidden'>"</script>
        <a href="ignored"><IMG srcset="1.png 1x, 2.png 2x"></a><object data="x&amp;y"></object>
        <style>/*url(ignored)*/@import "main.css";</style><b style="background:url(b.png)">"#;
        assert_eq!(
            refs("html", page),
            json!(["app.js", "1.png", "2.png", "x&y", "main.css", "b.png"])
        );
    }
}
