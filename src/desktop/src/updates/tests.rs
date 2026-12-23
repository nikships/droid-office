use super::*;

fn feed(version: &str) -> String {
    let file = format!("Droid-Office-{version}-arm64.zip");
    let hash = format!("{}==", "a".repeat(86));
    format!(
        "version: {version}\nfiles:\n  - url: {file}\n    sha512: {hash}\n    size: 2048\npath: {file}\nsha512: {hash}\nminimumSystemVersion: 23.0.0\n"
    )
}
fn available(automatic: bool) -> Updates {
    let mut updates = Updates::new(
        "1.0.9".into(),
        Some("/Applications/Droid Office.app".into()),
        PathBuf::new(),
    );
    updates.receive(
        Ok(Event::Checked(
            Offer::parse(&feed("1.0.10"), "1.0.9").unwrap(),
            automatic,
        )),
        SystemTime::now(),
    );
    updates
}

#[test]
fn validates_release_metadata_and_orders_versions_numerically() {
    let parse = |input: &str| Offer::parse(input, "1.0.9");
    let valid = feed("1.0.10");
    assert_eq!(parse(&valid).unwrap().unwrap().version, "1.0.10");
    for v in ["0.2.9", "1.0.9"] {
        assert!(parse(&feed(v)).unwrap().is_none());
    }
    for v in [
        "1.00.10",
        "2.1",
        "2.1.1+build",
        "2.1.1/../../other",
        "2.1.1.1",
        "1.0.+10",
    ] {
        assert!(parse(&feed(v)).is_err());
    }
    assert!(parse(&valid.replace("path: ", "path: https://other/")).is_err());
    assert!(parse(&valid.replace("==", "[]")).is_err());
    assert!(parse(&valid.replace("aa==", "é==")).is_err());
    assert!(parse(&valid.replace("2048", "9999999999")).is_err());
    assert!(parse(&format!("{valid}version: 1.0.10\n")).is_err());
}

#[test]
fn remote_rejects_stale_versions_and_keeps_checks_offscreen() {
    let mut updates = available(false);
    assert!(!updates.local);
    let state = updates.remote(json!({"action":"status"})).unwrap();
    assert_eq!(state["phase"], "available");
    assert_eq!(state["canInstall"], true);
    assert_eq!(state["version"], "1.0.10");
    assert!(state.get("progress").is_none());
    for command in [
        json!({"action":"install","version":"1.0.11"}),
        json!({"action":"install"}),
        json!({"action":"execute"}),
    ] {
        assert!(updates.remote(command).is_err());
    }
    updates.receive(Ok(Event::Progress(500, 1000)), SystemTime::now());
    let state = updates.remote(json!({"action":"check"})).unwrap();
    assert_eq!(state["progress"], 0.5);
    assert_eq!(state["busy"], true);
    assert!(!updates.local);
    assert!(
        updates
            .remote(json!({"action":"install","version":"1.0.10"}))
            .is_err()
    );
    updates.check();
    assert!(updates.local);
    assert!(matches!(updates.phase, Phase::Downloading(..)));
    updates.receive(
        Err(io::Error::other("offline\nother details")),
        SystemTime::now(),
    );
    assert_eq!(updates.state()["detail"], "offline");
    assert!(updates.can_install());
}

#[test]
fn automatic_offer_dismissal_is_version_specific_and_wake_defers_overdue_checks() {
    let mut updates = available(true);
    assert!(updates.local);
    updates.act(Action::Later);
    let now = SystemTime::now();
    updates.receive(Ok(Event::Checked(updates.offer.clone(), true)), now);
    assert!(!updates.local);
    updates.schedule(now + INTERVAL, true);
    assert!(updates.events.is_none());
    updates.schedule(now + INTERVAL, false);
    assert_eq!(updates.due, now + INTERVAL + FIRST_CHECK);
    assert!(updates.events.is_none());
    updates.receive(
        Ok(Event::Checked(
            Offer::parse(&feed("1.1.0"), "1.0.9").unwrap(),
            true,
        )),
        now,
    );
    assert!(updates.local);
}

#[test]
fn cancelled_transfers_cannot_start_the_installer() {
    let mut updates = available(true);
    let (tx, rx) = mpsc::channel();
    updates.events = Some(rx);
    updates.phase = Phase::Downloading(1, 2);
    tx.send(Ok(Event::Downloaded(tempfile::tempfile().unwrap())))
        .unwrap();
    updates.act(Action::Close);
    assert!(!updates.tick(false));
    assert!(tx.send(Ok(Event::Ready)).is_err());
    assert_eq!(updates.phase, Phase::Idle);
    assert!(updates.state().get("version").is_none());
    assert!(!updates.can_install());
}

#[test]
fn restart_requires_preparation_and_cannot_be_cancelled_mid_exchange() {
    let mut updates = available(false);
    updates.phase = Phase::Preparing;
    updates.act(Action::Close);
    assert_eq!(updates.phase, Phase::Preparing);
    assert!(!updates.tick(false));
    let (tx, rx) = mpsc::channel();
    updates.events = Some(rx);
    tx.send(Ok(Event::Ready)).unwrap();
    assert!(updates.tick(false));
    assert_eq!(updates.phase, Phase::Restarting);
}

#[test]
fn isolated_run_never_starts_a_check_or_install() {
    let mut updates = Updates::new("0.0.0".into(), None, PathBuf::new());
    let state = updates.remote(json!({"action":"check"})).unwrap();
    assert_eq!(state["supported"], false);
    assert_eq!(state["phase"], "unpackaged");
    assert!(
        updates
            .remote(json!({"action":"install","version":"1.0.10"}))
            .is_err()
    );
    updates.act(Action::Install);
    updates.act(Action::Retry);
    assert!(updates.events.is_none());
}
