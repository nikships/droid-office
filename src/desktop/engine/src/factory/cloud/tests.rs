use super::*;

fn seat(cloud: &mut Cloud) -> Value {
    let desk = json!({"desk":"d","hold":true});
    assert_eq!(cloud.call("reserve", &desk).unwrap(), Value::Null);
    assert!(cloud.call("reserve", &desk).unwrap().is_string());
    let added=cloud.call("add",&json!({"worker":{"deskId":"d","sessionId":"s","cloud":{"computerId":"c","computerName":"VM","intro":true}},"pool":{"names":["Ann","Bob"]},"here":["Ann 🐚"]})).unwrap();
    assert_eq!(added["name"], "Bob");
    added["id"].clone()
}
fn question(cloud: &mut Cloud, id: &Value, request: &str) -> Value {
    let ask=cloud.call("question.parse",&json!({"requestId":request,"params":{"toolCallId":"call","questions":[{"question":"Where?","options":["Here","There"]}]}})).unwrap();
    cloud.call("ask.set", &json!({"id":id,"ask":ask})).unwrap();
    cloud.workers[0].info["cloud"]["menu"].clone()
}
#[test]
fn late_send_and_poll_cannot_undo_a_new_prompt() {
    let mut c = Cloud::new(&json!({"desks":[{"id":"d"}]}));
    let id = seat(&mut c);
    let first = c
        .call("startSend", &json!({"id":id,"message":"first","now":4000}))
        .unwrap();
    let rev = first["result"]["token"].clone();
    c.call("startSend", &json!({"id":id,"message":"second","now":5000}))
        .unwrap();
    c.call("endSend", &json!({"id":id,"token":rev,"error":"timeout"}))
        .unwrap();
    let poll = c
        .call(
            "poll.apply",
            &json!({"id":id,"revision":rev,"session":{"status":"idle"},"at":100000}),
        )
        .unwrap();
    assert_eq!(poll["result"]["skip"], true);
    assert_eq!(c.workers[0].info["activity"], "second");
    assert_eq!(c.workers[0].turn["sentAt"], 5000);
}
#[test]
fn reconnect_keeps_the_new_question_after_a_late_answer() {
    let mut c = Cloud::new(&json!({"desks":[{"id":"d"}]}));
    let id = seat(&mut c);
    let shown = question(&mut c, &id, "original");
    let request = json!({"id":id,"shown":shown,"reply":{"choice":2}});
    let pending = c.call("ask.begin", &request).unwrap();
    assert_eq!(pending["result"]["answers"][0]["answer"], "There");
    question(&mut c, &id, "replacement");
    c.call(
        "ask.end",
        &json!({"id":id,"ok":true,"token":pending["result"]["token"]}),
    )
    .unwrap();
    assert_eq!(
        c.call("ask.begin", &request).unwrap()["result"]["requestId"],
        "replacement"
    );
}
#[test]
fn restart_keeps_the_turn_without_live_subscribers_or_questions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("cloud-workers.json");
    let config = json!({"desks":[{"id":"d"}],"cloudFile":path});
    let mut c = Cloud::new(&config);
    let id = seat(&mut c);
    c.call("attach", &json!({"id":id,"watch":true,"client":"browser"}))
        .unwrap();
    c.call("startSend", &json!({"id":id,"message":"begin","now":11}))
        .unwrap();
    question(&mut c, &id, "a");
    c.call("stop", &Value::Null).unwrap();
    assert!(c.call("add", &json!({})).is_err());
    assert!(!fs::read_to_string(path).unwrap().contains("Where?"));
    let reopened = Cloud::new(&config);
    assert_eq!(reopened.workers[0].info["open"], false);
    assert_eq!(reopened.workers[0].turn["sentAt"], 11);
    assert!(!reopened.workers[0].waiting());
}
