//! Companion policies are platform independent so CI exercises the same decisions as WebKit.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::{Duration, Instant};
use url::Url;

#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
pub use mac::Window;

#[derive(Debug, PartialEq)]
enum Route {
    Dashboard,
    Browser(Url),
    Deny,
}

fn route(raw: &str, port: u16, popup: bool) -> Route {
    let Ok(url) = Url::parse(raw) else {
        return Route::Deny;
    };
    if port == 0 || !url.username().is_empty() || url.password().is_some() {
        return Route::Deny;
    }
    if !popup
        && url.scheme() == "http"
        && url.host_str() == Some("localhost")
        && url.port_or_known_default() == Some(port)
    {
        if url.path() == "/dashboard" && url.query().is_none() {
            Route::Dashboard
        } else {
            Route::Deny
        }
    } else if matches!(url.scheme(), "http" | "https" | "mailto") {
        Route::Browser(url)
    } else {
        Route::Deny
    }
}

fn destination(port: u16, hash: &str) -> Url {
    let mut url = Url::parse(&format!("http://localhost:{port}/dashboard")).expect("loopback URL");
    if !hash.is_empty() {
        url.set_fragment(Some(hash.trim_start_matches('#')));
    }
    url
}

// The server or embedded content suggests a name, never a destination.
fn suggested_name(raw: &str) -> String {
    let name: String = raw
        .chars()
        .take(180)
        .map(|c| {
            if c.is_control()
                || matches!(c, '/' | ':' | '\\' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    let name = name.trim().trim_start_matches('.');
    if name.is_empty() {
        "Download".into()
    } else {
        name.into()
    }
}

const MIN_WIDTH: i32 = 720;
const MIN_HEIGHT: i32 = 480;

// Saved frames use points from the top left of the primary display, including
// negative coordinates for monitors above or to the left of that display.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Bounds {
    x: Option<i32>,
    y: Option<i32>,
    width: i32,
    height: i32,
    #[serde(default)]
    maximized: bool,
    #[serde(default)]
    full_screen: bool,
}

#[derive(Clone, Copy)]
struct Area {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

fn restore(saved: Option<Value>, areas: &[Area]) -> Bounds {
    let mut b = saved
        .and_then(|v| serde_json::from_value::<Bounds>(v).ok())
        .filter(|b| b.x.is_some() == b.y.is_some())
        .unwrap_or(Bounds {
            x: None,
            y: None,
            width: 1200,
            height: 800,
            maximized: false,
            full_screen: false,
        });
    b.width = b.width.max(MIN_WIDTH);
    b.height = b.height.max(MIN_HEIGHT);
    let Some(mut best) = areas.first() else {
        return b;
    };
    let mut overlap = 0;
    if let (Some(x), Some(y)) = (b.x, b.y) {
        for a in areas {
            let intersection = |p: i32, length: i32, edge: i32, span: i32| {
                let right = p.saturating_add(length).min(edge.saturating_add(span));
                i64::from(right.saturating_sub(p.max(edge)).max(0))
            };
            let size =
                intersection(x, b.width, a.x, a.width) * intersection(y, b.height, a.y, a.height);
            if size > overlap {
                overlap = size;
                best = a;
            }
        }
    }
    b.width = b.width.min(best.width);
    b.height = b.height.min(best.height);
    let fit = |value: Option<i32>, start: i32, room: i32| {
        Some(if let Some(p) = value.filter(|_| overlap > 0) {
            p.clamp(start, start.saturating_add(room))
        } else {
            start + room / 2
        })
    };
    b.x = fit(b.x, best.x, best.width - b.width);
    b.y = fit(b.y, best.y, best.height - b.height);
    b
}

#[derive(Default)]
struct Recovery {
    attempt: usize,
    retry: Option<Instant>,
    last_crash: Option<Instant>,
}

impl Recovery {
    fn loaded(&mut self) {
        self.attempt = 0;
        self.retry = None;
    }

    fn failed(&mut self, now: Instant) -> bool {
        if self.retry.is_some() {
            return true;
        }
        let Some(&delay) = [500, 1500, 3000].get(self.attempt) else {
            return false;
        };
        self.retry = Some(now + Duration::from_millis(delay));
        self.attempt += 1;
        true
    }

    fn due(&mut self, now: Instant) -> bool {
        self.retry.take_if(|t| now >= *t).is_some()
    }

    fn repeated_crash(&mut self, now: Instant) -> bool {
        self.loaded();
        self.last_crash
            .replace(now)
            .is_some_and(|t| now.duration_since(t) < Duration::from_secs(60))
    }
}

// Keep probe output safe to log even if the page returns arbitrary strings.
fn smoke_diagnostics(json: &str) -> String {
    #[derive(Deserialize, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Snapshot {
        hidden: bool,
        native_hidden: bool,
        mounted: bool,
        painted: bool,
        disconnected: bool,
        hello: u32,
        asset_errors: u32,
        rejections: u32,
        line: u32,
        column: u32,
    }
    serde_json::from_str::<Snapshot>(json)
        .ok()
        .and_then(|snapshot| serde_json::to_string(&snapshot).ok())
        .unwrap_or_else(|| "Invalid dashboard probe result".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn smoke_probe_does_not_log_page_strings() {
        let result = smoke_diagnostics(
            r#"{"hidden":false,"nativeHidden":false,"mounted":true,"painted":false,"disconnected":false,"hello":1,"assetErrors":0,"rejections":0,"line":57,"column":2,"message":"secret"}"#,
        );
        assert!(result.contains(r#""line":57"#));
        assert!(!result.contains("secret"));
        assert_eq!(
            smoke_diagnostics("secret"),
            "Invalid dashboard probe result"
        );
    }

    #[test]
    fn notification_targets_never_change_path_or_origin() {
        for hash in [
            "#worker=abc%20def&floor=work",
            "https://example.org",
            "#?token=secret",
            "#worker=x'\n+window.alert(1)",
        ] {
            let url = destination(4677, hash);
            assert_eq!(route(url.as_str(), 4677, false), Route::Dashboard);
            assert_eq!(url.path(), "/dashboard");
            assert_eq!(url.query(), None);
        }
        assert_eq!(
            destination(4677, "#worker=a%23b").fragment(),
            Some("worker=a%23b")
        );
    }

    #[test]
    fn download_suggestions_are_visible_filenames() {
        assert_eq!(suggested_name("../a/b:c.png"), "_a_b_c.png");
        assert_eq!(suggested_name(".."), "Download");
        assert_eq!(suggested_name("movie\u{202e}.mp4"), "movie_.mp4");
        assert_eq!(suggested_name("Scene 2.mov"), "Scene 2.mov");
    }

    #[test]
    fn dashboard_only_and_safe_popups() {
        let office = "http://localhost:4600/dashboard";
        assert_eq!(
            route(&format!("{office}#worker=lead"), 4600, false),
            Route::Dashboard
        );
        for suffix in ["?token=x", "/", "/../admin", "%2f.."] {
            assert_eq!(
                route(&format!("{office}{suffix}"), 4600, false),
                Route::Deny
            );
        }
        for raw in [
            "file:///tmp/a",
            "javascript:alert(1)",
            "data:text/html,x",
            "https://a:b@example.org",
            "http://a@localhost:4600/dashboard",
            "blob:https://example.org/abc",
        ] {
            for popup in [false, true] {
                assert_eq!(route(raw, 4600, popup), Route::Deny);
            }
        }
        assert!(matches!(route(office, 4600, true), Route::Browser(_)));
        for raw in [
            "https://example.org",
            "mailto:a@example.org",
            "http://localhost:4601/dashboard",
        ] {
            assert!(matches!(route(raw, 4600, false), Route::Browser(_)));
        }
    }

    #[test]
    fn clamps_to_best_screen_and_centers_on_disconnect() {
        let screens = [
            Area {
                x: 0,
                y: 24,
                width: 1440,
                height: 876,
            },
            Area {
                x: -1280,
                y: -40,
                width: 1280,
                height: 960,
            },
        ];
        let saved = json!({"x":-1300,"y":-150,"width":1000,"height":1200,"fullScreen":true});
        let b = restore(Some(saved.clone()), &screens);
        assert_eq!(
            (b.x, b.y, b.height, b.full_screen),
            (Some(-1280), Some(-40), 960, true)
        );
        let b = restore(Some(saved), &screens[..1]);
        assert_eq!((b.x, b.y, b.height), (Some(220), Some(24), 876));
        for invalid in [
            json!({"width":900,"height":500,"x":0}),
            json!({"width":9.1,"height":50}),
            json!({"width":3,"height":1,"maximized":1}),
        ] {
            assert_eq!(restore(Some(invalid), &screens), restore(None, &screens));
        }
        let b = restore(Some(json!({"width":3,"height":1})), &screens);
        assert_eq!((b.width, b.height), (720, 480));
    }

    #[test]
    fn retries_coalesce_and_recovery_preserves_crash_budget() {
        let mut r = Recovery::default();
        let mut now = Instant::now();
        for delay in [500, 1500, 3000] {
            assert!(r.failed(now));
            assert!(r.failed(now));
            now += Duration::from_millis(delay);
            assert!(!r.due(now - Duration::from_millis(1)));
            assert!(r.due(now));
            assert!(!r.due(now));
        }
        assert!(!r.failed(now));
        assert!(!r.repeated_crash(now));
        assert!(r.failed(now));
        r.loaded();
        assert!(!r.due(now + Duration::from_secs(1)));
        assert!(r.repeated_crash(now + Duration::from_secs(59)));
        assert!(!r.repeated_crash(now + Duration::from_secs(119)));
    }
}
