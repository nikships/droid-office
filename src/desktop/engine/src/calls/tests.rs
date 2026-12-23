use super::*;
fn live() -> Calls {
    let mut c = Calls::new(V::Null).unwrap();
    c.call("command", json!({"message":{"t":"start"}})).unwrap();
    c.call("begin", json!({"enabled":true,"now":0})).unwrap();
    c.call("ready", json!({"startedAt":0})).unwrap();
    c
}
#[test]
fn stop_invalidates_frame_writes_and_late_rewrites() {
    let mut call = live();
    let rewrite = call.call("enqueue", json!({"id":"a","text":"Hi"})).unwrap();
    let frame = call
        .call(
            "rewritten",
            json!({"token":rewrite[0]["token"],"lines":["hello"]}),
        )
        .unwrap();
    assert_eq!(frame[0]["op"], "frame");
    let media = call.media();
    assert_eq!(
        call.call(
            "command",
            json!({"message":{"t":"stop-speaking","generationId":call.generation}})
        )
        .unwrap()[0]["op"],
        "reset"
    );
    assert!(media.frame(&frame[0]["key"], Some(vec![1])).is_err());
    assert_eq!(
        call.call("frame", json!({"token":frame[0]["token"],"failed":true}))
            .unwrap(),
        json!([])
    );
    assert_eq!(
        call.call(
            "rewritten",
            json!({"token":rewrite[0]["token"],"lines":["stale"]})
        )
        .unwrap(),
        json!([])
    );
    assert_eq!(call.call("stop", V::Null).unwrap()[0]["op"], "close");
    assert_eq!(call.call("stop", V::Null).unwrap(), json!([]));
}
#[test]
fn retries_coalesce_and_never_cancel_a_different_turn() {
    let mut c = live();
    let turn = json!({"working":true,"id":"old"});
    let effects = c
        .call(
            "command",
            json!({"message":{"t":"type","text":"hello"},"turn":turn}),
        )
        .unwrap();
    assert_eq!(effects[0]["op"], "cancel");
    assert_eq!(effects[1]["op"], "retry");
    c.call("cancelled", json!({"id":"old","note":true,"now":0}))
        .unwrap();
    assert_eq!(c.call("flush", turn).unwrap(), json!([]));
    assert_eq!(
        c.call("retry", json!({"working":true,"id":"new"})).unwrap(),
        json!([{"op":"retry","ms":200}])
    );
    let prompt = c.call("retry", json!({"working":false})).unwrap();
    assert_eq!(prompt[0]["value"]["text"], "hello");
    assert!(prompt[0]["value"]["note"].is_string());
    assert_eq!(
        c.call("flush", json!({"working":false})).unwrap(),
        json!([])
    );
}
#[test]
fn replaced_source_discards_pending_records() {
    let mut scan = Calls::default();
    let a = json!({"sessionId":"a","cwd":"/one"});
    let b = json!({"sessionId":"a","cwd":"/two"});
    assert_eq!(scan.call("scan.begin", a).unwrap()["changed"], true);
    assert_eq!(scan.call("scan.begin", b.clone()).unwrap(), V::Null);
    assert_eq!(
        scan.call(
            "scan.read",
            json!({"current":b,"file":"log","records":[{"role":"assistant","text":"stale"}]})
        )
        .unwrap(),
        V::Null
    );
    assert_eq!(scan.call("scan.done", V::Null).unwrap(), true);
    assert_eq!(scan.call("scan.begin", b).unwrap()["changed"], true);
    scan.call("scan.stop", V::Null).unwrap();
    assert_eq!(scan.call("scan.wake", V::Null).unwrap(), V::Null);
}
#[test]
fn heartbeat_requires_a_reply() {
    let mut call = Calls::default();
    assert_eq!(call.call("ping", V::Null).unwrap(), true);
    call.call("pong", V::Null).unwrap();
    assert_eq!(call.call("ping", V::Null).unwrap(), true);
    assert_eq!(call.call("ping", V::Null).unwrap(), false);
}
#[test]
fn setup_filters_installed_models_and_chooses_an_eligible_floor() {
    let mut service = Calls::default();
    let mut p = json!({"platform":"darwin","arch":"arm64","local":"kokoro","ready":true,
        "models":[{"id":"kokoro"},{"id":"drama-3"}],"providers":[{"id":"drama-3","ready":true}],
        "floors":[{"id":"a","plain":true},{"id":"b"},{"id":"c"}],"current":"c"});
    assert_eq!(
        service.call("provider.models", p.clone()).unwrap(),
        json!(["kokoro"])
    );
    assert_eq!(
        service.call("provider.floor", p.clone()).unwrap()["floorId"],
        "c"
    );
    p["current"] = json!("a");
    assert_eq!(
        service.call("provider.floor", p.clone()).unwrap()["floorId"],
        "b"
    );
    p["arch"] = json!("x64");
    assert_eq!(
        service.call("provider.models", p.clone()).unwrap(),
        json!([])
    );
    assert!(service.call("provider.floor", p).unwrap()["error"].is_string());
}
#[test]
fn provider_notes_are_merged_only_for_the_selected_ready_provider() {
    let mut service = Calls::default();
    let mut p = json!({"selected":{"provider":"local","providerNotes":"Second"},"provider":{"id":"local","ready":true,"notes":"First"}});
    assert_eq!(
        service.call("provider.config", p.clone()).unwrap()["profile"]["providerNotes"],
        "First\n\nSecond"
    );
    p["provider"]["id"] = json!("other");
    assert!(service.call("provider.config", p).unwrap()["error"].is_string());
}
