use super::*;
use std::{net::TcpListener, os::unix::fs::PermissionsExt};
use tempfile::tempdir;

static LIVE: AtomicBool = AtomicBool::new(false);

fn vacant() -> Office {
    let port = TcpListener::bind(("127.0.0.1", 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    assert_eq!(probe(port), Port::Free);
    Office {
        port,
        daemon: None,
        endpoint: None,
        listener: None,
    }
}

fn node_fixture(dir: &Path, script: &str) -> Runtime {
    let mut runtime = Runtime::discover().unwrap();
    runtime.cli = dir.join("office child.cjs");
    fs::write(&runtime.cli, script).unwrap();
    runtime
}

// Exercise Node's actual process.send and process.on('message') framing, not
// just a Rust echo server. The child also reports what it heard over HTTP.
const SERVER: &str = r#"
const http = require('node:http');
const messages = [];
process.on('message', msg => messages.push(msg));
for (const signal of ['SIGTERM','SIGINT']) {
  process.on(signal, () => { require('node:fs').writeSync(1, signal); process.exit(0); });
}
http.createServer((req,res) => {
  if (req.url === '/dashboard') res.end('<title>Droid Office</title>');
  else if (req.url === '/api/status') res.end(JSON.stringify({messages,args:process.argv.slice(2)}));
  else res.writeHead(404).end();
}).listen(Number(process.argv.at(-1)), '127.0.0.1', () => {
  process.send({t:'office.listening'});
  process.send({t:'host.update',id:'abc',command:{action:'check'}});
});
"#;

#[test]
fn node_ipc_signals_and_isolated_attachment() {
    let tmp = tempdir().unwrap();
    let dir = tmp.path();
    let runtime = node_fixture(dir, SERVER);
    let log = dir.join("office.log");
    let mut office = vacant();
    let port = office.port;
    office
        .start(runtime.command(&log, &LIVE).unwrap(), dir, &log, &LIVE)
        .unwrap();
    assert!(office.owned());
    assert_eq!(office.url(), format!("http://localhost:{port}/"));
    office.report_error("crash", "gone", Some(9));
    let deadline = Instant::now() + Duration::from_secs(5);
    let state = loop {
        office.pump(|cmd| {
            assert_eq!(cmd, json!({"action":"check"}));
            Ok(json!({"phase":"checking"}))
        });
        let result = status(port).unwrap();
        if result["messages"].as_array().unwrap().len() == 2 {
            break result;
        }
        assert!(Instant::now() < deadline, "IPC timed out: {result}");
        thread::sleep(Duration::from_millis(10));
    };
    assert_eq!(
        state["args"],
        json!(["--home", dir, "--port", port.to_string()])
    );
    assert_eq!(
        state["messages"],
        json!([
            {"t":"desktop.error","surface":"mac-companion","kind":"crash","reason":"gone (exit 9)"},
            {"t":"host.update.result","id":"abc","state":{"phase":"checking"}}
        ])
    );
    let settings = Settings {
        port: Some(port),
        ..Settings::default()
    };
    let mut attached = Office::open(&settings, dir, dir, true, &LIVE).unwrap();
    assert!(!attached.owned());
    let endpoint = dir.join("quick-send.json");
    assert_eq!(
        fs::metadata(&endpoint).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&endpoint).unwrap()).unwrap(),
        json!({"pid":process::id(),"port":port})
    );
    attached.stop(false);
    assert!(!endpoint.exists());
    assert_eq!(probe(port), Port::Office);
    office.stop(true);
    assert_eq!(log_tail(&log).unwrap(), "SIGTERM");
    assert_eq!(probe(port), Port::Free);
    assert!(Office::open(&settings, dir, dir, true, &LIVE).is_err());
    assert!(Office::open(&Settings::default(), dir, dir, true, &LIVE).is_err());
    fs::create_dir(dir.join(".droid-office")).unwrap();
    fs::write(dir.join(".droid-office/local-floor.json"), "{}").unwrap();
    office
        .start(runtime.command(&log, &LIVE).unwrap(), dir, &log, &LIVE)
        .unwrap();
    assert_eq!(
        status(port).unwrap()["args"],
        json!([dir, "--port", port.to_string()])
    );
    office.stop(false);
    assert_eq!(log_tail(&log).unwrap(), "SIGINT");
}

#[test]
fn owned_listener_recovery() {
    let tmp = tempdir().unwrap();
    let dir = tmp.path();
    let runtime = node_fixture(dir, SERVER);
    let mut office = vacant();
    let log = dir.join("office.log");
    office
        .start(runtime.command(&log, &LIVE).unwrap(), dir, &log, &LIVE)
        .unwrap();
    let pid = office.daemon.as_ref().unwrap().0.id() as i32;
    assert!(matches_runtime(pid, &runtime, &LIVE));
    let other = Runtime {
        node: runtime.node.clone(),
        cli: runtime.cli.with_extension("js"),
    };
    assert!(!matches_runtime(pid, &other, &LIVE));
    assert!(!stop_left(office.port, &other, &LIVE).unwrap());
    // lsof is a system utility on macOS and optional on Linux CI.
    if cfg!(target_os = "macos") || Path::new("/usr/bin/lsof").exists() {
        let port = office.port;
        assert_eq!(listener(port, &LIVE), Some(pid));
        let (mut child, _channel) = office.daemon.take().unwrap();
        let waiter = thread::spawn(move || child.wait().unwrap());
        assert!(stop_left(port, &runtime, &LIVE).unwrap());
        assert!(waiter.join().unwrap().success());
        assert_eq!(log_tail(&log).unwrap(), "SIGTERM");
    }
}

#[test]
fn startup_exit_and_cancel() {
    let tmp = tempdir().unwrap();
    let dir = tmp.path();
    let runtime = node_fixture(
        dir,
        "for(let n=0;n<20;n++) console.error('fail '+n); process.exitCode=1",
    );
    let log = dir.join("office.log");
    let mut office = vacant();
    let err = office
        .start(runtime.command(&log, &LIVE).unwrap(), dir, &log, &LIVE)
        .unwrap_err();
    assert!(err.contains("fail 19") && !err.contains("fail 7"), "{err}");
    assert_eq!(log_tail(&log).unwrap().lines().count(), 12);
    let cancelled = AtomicBool::new(true);
    assert!(Office::open(&Settings::default(), dir, dir, false, &cancelled).is_err());
}

#[test]
fn settings_are_independent_and_preserve_existing_fields() {
    let temp = tempdir().unwrap();
    let data = temp.path();
    let settings = Settings {
        office_dir: Some(data.into()),
        port: Some(4677),
        notify: false,
        menu_bar_explained: true,
        companion_bounds: Some(json!({"width":900,"height":700,"fullScreen":true})),
    };
    settings.save(data).unwrap();
    let loaded = Settings::load(data);
    assert_eq!(
        serde_json::to_value(loaded).unwrap(),
        serde_json::to_value(&settings).unwrap()
    );
    fs::write(
        data.join("settings.json"),
        r#"{"port":99999,"notify":"no","menuBarExplained":true,"officeDir":32}"#,
    )
    .unwrap();
    let loaded = Settings::load(data);
    assert!(
        loaded.port.is_none()
            && loaded.office_dir.is_none()
            && loaded.notify
            && loaded.menu_bar_explained
    );
    assert!(!settings::is_project(data));
    settings::write_json(
        &data.join(".droid-office/floors.json"),
        &json!([{"dir":data}]),
    )
    .unwrap();
    assert!(settings::is_project(data));
}

#[test]
fn probe_rejects_redirects_and_unrelated_services() {
    use std::io::Write;
    for status in ["200 OK", "302 Found"] {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let worker = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0; 2048];
            let count = stream.read(&mut buf).unwrap();
            assert!(count > 0);
            let body = if status.starts_with("200") {
                "another app"
            } else {
                "<title>Droid Office</title>"
            };
            write!(
                stream,
                "HTTP/1.1 {status}\r\nLocation: /dashboard\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        });
        assert_eq!(probe(port), Port::Other);
        worker.join().unwrap();
    }
}

#[test]
fn built_office_dashboard_tray_and_host_update() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    if !root.join("dist").exists() {
        eprintln!(
            "Build the shared server and dashboard with npm run build for the CLI smoke test."
        );
        return;
    }
    // Same isolation as the checkout smoke in release.yml. Do not inherit the
    // developer's credentials, projects, services, or browser installation.
    let tmp = tempdir().unwrap();
    // Make the disposable office itself a project so its dashboard has a
    // floor, even when the machine running the test has no projects.
    let state = tmp.path().join("office/.droid-office");
    fs::create_dir_all(&state).unwrap();
    fs::write(state.join("local-floor.json"), "{}").unwrap();
    let mut office = Office::smoke(tmp.path()).unwrap();
    let port = office.port;
    let snapshot = status(port).expect("missing /api/status");
    assert!(
        crate::tray::Status::parse(&snapshot).is_some(),
        "{snapshot}"
    );
    // Real browser protocol through the Rust listener, including a full upgrade,
    // origin rejection by the office engine and public asset validation.
    use tungstenite::{client::IntoClientRequest, http::HeaderValue};
    let base = format!("http://127.0.0.1:{port}");
    let mut ws = format!("ws://127.0.0.1:{port}/ws?client=dashboard")
        .into_client_request()
        .unwrap();
    ws.headers_mut().insert(
        "origin",
        HeaderValue::from_static("https://unrelated.example"),
    );
    assert!(
        tungstenite::connect(ws.clone()).is_err(),
        "foreign origin accepted"
    );
    ws.headers_mut()
        .insert("origin", HeaderValue::from_str(&base).unwrap());
    ws.headers_mut().insert(
        "sec-websocket-extensions",
        HeaderValue::from_static("permessage-deflate"),
    );
    let (mut client, response) = tungstenite::connect(ws).unwrap();
    assert_eq!(response.headers()["upgrade"], "websocket");
    assert!(response.headers().get("sec-websocket-extensions").is_none());
    if let tungstenite::stream::MaybeTlsStream::Plain(socket) = client.get_mut() {
        socket
            .set_read_timeout(Some(Duration::from_secs(15)))
            .unwrap();
    }
    let welcome = (0..8)
        .find_map(|_| {
            let message = client.read().unwrap();
            let payload: Value = serde_json::from_str(message.to_text().ok()?).ok()?;
            (payload["t"] == "welcome").then_some(payload)
        })
        .expect("missing dashboard welcome");
    assert_eq!(welcome["localOwner"], true);
    assert!(welcome["floors"].is_array());
    use tungstenite::Message;
    client
        .send(Message::Ping(b"probe".to_vec().into()))
        .unwrap();
    assert!(
        (0..32).any(
            |_| matches!(client.read().unwrap(),Message::Pong(data) if data.as_ref()==b"probe")
        )
    );
    let mut exchange = |input: Value, expected: &str| -> Value {
        client.send(Message::text(input.to_string())).unwrap();
        for _ in 0..80 {
            let message = client.read().unwrap();
            if let Message::Text(msg) = message {
                let row: Value = serde_json::from_str(&msg).unwrap();
                if row["t"] == expected {
                    return row;
                }
            }
        }
        panic!("missing {expected}");
    };
    let spawned = exchange(
        json!({"t":"worker.spawn","kind":"shell","deskId":"auto","requestId":"smoke"}),
        "action.result",
    );
    assert_eq!(spawned["ok"], true, "{spawned}");
    let worker = spawned["workerId"].as_str().unwrap();
    let snapshot = exchange(
        json!({"t":"worker.attach","workerId":worker}),
        "term.snapshot",
    );
    assert_eq!(snapshot["format"], "ghostty-v1");
    // A terminal echo of the submitted command must not pass this check.
    client
        .send(Message::text(
            json!({"t":"term.input","workerId":worker,"data":"printf 'native-%s\\n' channel\r"})
                .to_string(),
        ))
        .unwrap();
    let mut output = String::new();
    for _ in 0..80 {
        if let Message::Text(msg) = client.read().unwrap() {
            let row: Value = serde_json::from_str(&msg).unwrap();
            if row["t"] == "term.data" && row["workerId"] == worker {
                output.push_str(row["data"].as_str().unwrap());
                if output.contains("native-channel") {
                    break;
                }
            }
        }
    }
    assert!(output.contains("native-channel"));
    client.close(None).unwrap();
    // The native listener forwards a complete message to the call session.
    // This isolated office must return the no-credentials response. The
    // answer and close code exercise both directions of the Unix channel.
    let mut voice = format!("ws://127.0.0.1:{port}/ws/voice")
        .into_client_request()
        .unwrap();
    voice
        .headers_mut()
        .insert("origin", HeaderValue::from_str(&base).unwrap());
    let connect_call = || {
        let (mut call, _) = tungstenite::connect(voice.clone()).unwrap();
        if let tungstenite::stream::MaybeTlsStream::Plain(socket) = call.get_mut() {
            socket
                .set_read_timeout(Some(Duration::from_secs(6)))
                .unwrap();
        }
        call
    };
    let mut call = connect_call();
    call.send(Message::text(r#"{"t":"start"}"#)).unwrap();
    let mut ended = false;
    for _ in 0..12 {
        match call.read().unwrap() {
            Message::Text(message) => {
                let row: Value = serde_json::from_str(&message).unwrap();
                if row["t"] == "ended" {
                    ended = true;
                }
            }
            Message::Close(Some(reason)) => {
                assert_eq!(u16::from(reason.code), 1000);
                break;
            }
            _ => {}
        }
    }
    assert!(ended);
    for (len, code) in [(1, 1003), (256 * 1024 + 1, 1009)] {
        let mut call = connect_call();
        call.send(Message::Binary(vec![0; len].into())).unwrap();
        assert!((0..8).any(|_|matches!(call.read().unwrap(),Message::Close(Some(reason)) if u16::from(reason.code)==code)));
    }
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .proxy(None)
            .max_redirects(0)
            .http_status_as_error(false)
            .build(),
    );
    let wasm = format!("{base}/terminal/ghostty-vt.wasm");
    let response = agent.head(&wasm).call().unwrap();
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers()["content-type"], "application/wasm");
    let tag = response.headers()["etag"].to_str().unwrap();
    assert_eq!(
        agent
            .get(&wasm)
            .header("if-none-match", tag)
            .call()
            .unwrap()
            .status(),
        304
    );
    let redirect = agent.get(format!("{base}/?floor=1")).call().unwrap();
    assert_eq!(redirect.headers()["location"], "/dashboard?floor=1");
    let mut updates =
        crate::updates::Updates::new("1.2.3".into(), None, tmp.path().join("updates.log"));
    let expected = updates.remote(json!({"action":"status"})).unwrap();
    let request = thread::spawn(move || get(port, "api/host/update", 65536));
    let mut received = false;
    while !request.is_finished() {
        office.pump(|command| {
            assert_eq!(command, json!({"action":"status"}));
            received = true;
            updates.remote(command)
        });
        thread::sleep(Duration::from_millis(10));
    }
    let reply = request.join().unwrap().unwrap();
    assert!(received);
    assert_eq!(serde_json::from_slice::<Value>(&reply).unwrap(), expected);
    office.stop(false);
    assert_eq!(probe(port), Port::Free);
}
