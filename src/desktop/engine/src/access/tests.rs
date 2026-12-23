use super::*;
use tempfile::tempdir;

#[test]
fn credentials_precede_loopback_and_guest_provenance_precedes_everything() {
    let tmp = tempdir().unwrap();
    let init = json!({"kind":"devices","dataDir":tmp.path()});
    let mut store = Access::new(init.clone()).unwrap();
    let pair = store
        .call(
            "pair",
            json!({"now":0,"name":"\u{feff} 123\n📞", "kind":"browser"}),
        )
        .unwrap();
    assert_eq!(pair["device"]["name"], "123 📞");
    assert_eq!(pair["device"]["kind"], "browser");
    assert_eq!(pair["device"]["pairedAt"], "1970-01-01T00:00:00.000Z");
    let disk = fs::read_to_string(tmp.path().join("devices.json")).unwrap();
    assert!(!disk.contains(pair["token"].as_str().unwrap()));
    let mut reopened = Access::new(init).unwrap();
    let mut req = json!({"desktop":true,"host":"localhost:4600","device":pair["token"],"token":"lan","candidate":"lan"});
    let decision = reopened.call("access", req.clone()).unwrap();
    assert_eq!(
        decision,
        json!({"ok":true,"device":pair["device"],"header":false})
    );
    req["authorization"] = json!("Bearer wrong");
    assert_eq!(
        reopened.call("access", req.clone()).unwrap(),
        json!({"ok":false,"unpaired":true})
    );
    req["authorization"] = json!(format!("bearer {}", pair["token"].as_str().unwrap()));
    assert_eq!(
        reopened.call("access", req.clone()).unwrap()["header"],
        true
    );
    req["guest"] = json!(true);
    assert_eq!(reopened.call("access", req).unwrap(), json!({"ok":false}));
}
#[test]
fn forwarded_and_rebound_requests_never_inherit_owner_rights() {
    let mut access = Access::new(json!({"kind":"policy"})).unwrap();
    let mut req = json!({"remote":"127.0.0.1","host":"localhost:8080","origin":"http://localhost:8080","site":"same-origin"});
    assert_eq!(access.call("ownerPage", req.clone()).unwrap(), true);
    assert_eq!(access.call("statusRequest", req.clone()).unwrap(), false);
    req["origin"] = json!("http://bad.test");
    req["forwardedHost"] = json!("bad.test");
    assert_eq!(access.call("sameOrigin", req.clone()).unwrap(), false);
    req["trustProxy"] = json!(true);
    assert_eq!(access.call("sameOrigin", req.clone()).unwrap(), true);
    req["proxied"] = json!(true);
    assert_eq!(access.call("ownerPage", req.clone()).unwrap(), false);
    req["origin"] = Value::Null;
    assert_eq!(access.call("statusRequest", req).unwrap(), false);
    let tmp = tempdir().unwrap();
    let mut devices = Access::new(json!({"kind":"devices","dataDir":tmp.path()})).unwrap();
    let mut request = json!({"desktop":true,"host":"localhost.bad.test","token":"secret"});
    assert_eq!(
        devices.call("access", request.clone()).unwrap(),
        json!({"ok":false,"rebound":true})
    );
    request["candidate"] = json!("secret");
    assert_eq!(devices.call("access", request).unwrap(), json!({"ok":true}));
}
#[test]
fn guest_grants_preserve_expiry_and_cannot_store_open_ended_corrupt_credentials() {
    let tmp = tempdir().unwrap();
    let init = json!({"kind":"guests","dataDir":tmp.path(),"now":0});
    let mut guests = Access::new(init.clone()).unwrap();
    guests
        .call("setOn", json!({"enabled":true,"now":0}))
        .unwrap();
    let result=guests.call("create",json!({"now":0,"input":{"label":"review","preset":"view-floor","floorIds":["a","b","a"],"expiry":"1h"},"open":["a","b"]})).unwrap();
    let verify = json!({"now":1,"token":result["token"]});
    let expected = json!({"scope":"floor","floorIds":["a","b"],"floorId":"a","preset":"view-floor","write":false,"missionControl":false,"expiresAt":"1970-01-01T01:00:00.000Z"});
    assert_eq!(
        guests.call("verify", verify.clone()).unwrap()["grant"]["session"],
        expected
    );
    let expired = guests.call("sweep", json!({"now":3_600_000})).unwrap();
    assert_eq!(expired["expired"], json!([result["link"]["id"]]));
    assert_eq!(
        guests.call("sweep", json!({"now":3_600_001})).unwrap()["changed"],
        false
    );
    let file = tmp.path().join("guest-links.json");
    let mut data = read(&file);
    data["links"][0]["expiresAt"] = json!("invalid");
    assert!(save(&file, data));
    assert_eq!(
        Access::new(init).unwrap().call("verify", verify).unwrap()["ok"],
        false
    );
}

#[test]
fn serve_rejects_funnel_and_wrong_user_even_with_valid_origin() {
    let mut access = Access::new(json!({"kind":"policy"})).unwrap();
    let mut req = json!({"transport":"serve","remote":"127.0.0.1","host":"mac.ts.net:8443","expected":"https://mac.ts.net:8443","origin":"https://mac.ts.net:8443","login":" user@example.com ","owner":"User@example.com"});
    assert_eq!(access.call("ingress", req.clone()).unwrap(), true);
    req["login"] = json!("other@example.com");
    assert_eq!(access.call("ingress", req.clone()).unwrap(), false);
    req["login"] = Value::Null;
    req["funnel"] = json!(true);
    assert_eq!(access.call("ingress", req.clone()).unwrap(), false);
    req["transport"] = json!("guest");
    assert_eq!(access.call("ingress", req.clone()).unwrap(), true);
    req["origin"] = json!("http://mac.ts.net:8443");
    assert_eq!(access.call("ingress", req).unwrap(), false);
}

#[test]
fn guest_http_and_websocket_deny_unknown_and_out_of_scope_operations() {
    let mut policy = Access::new(json!({"kind":"policy"})).unwrap();
    let mut payload = json!({"grant":{"preset":"edit-floor","floorId":"a"},"path":"/api/thread/image","method":"GET","worker":"w","world":{"open":{"a":true,"b":true},"workers":{"w":{"floor":"a","repos":["a","b"]}}}});
    let mut call = |action: &str, p: &Value| policy.call(action, p.clone()).unwrap();
    assert_eq!(call("guest.authorize", &payload)["status"], 404);
    payload["world"]["workers"]["w"]["repos"] = json!(["a"]);
    assert_eq!(call("guest.authorize", &payload)["route"], "floor");
    payload["msg"] = json!({"t":"future.admin"});
    assert_eq!(call("guest.admit", &payload), Value::Null);
    assert_eq!(call("guest.outbound", &payload), Value::Null);
    assert_eq!(
        call(
            "guest.owner",
            &json!({"path":"/api/guest-links","method":"PUT","manage":"limited","body":{"on":true}})
        )["status"],
        403
    );
}
