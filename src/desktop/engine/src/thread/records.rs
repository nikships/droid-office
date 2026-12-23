//! Project individual transcript records, including correlated tool results
//! that appear later than the page cursor.
use super::*;

pub(super) fn leaf(e: &Value) -> String {
    text(e, "name")
        .rsplit(['.', ':', '/'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase()
}
fn picture(content: &Value) -> bool {
    let Some(s) = content
        .as_str()
        .filter(|s| s.starts_with("{\"type\":\"image\""))
    else {
        return false;
    };
    serde_json::from_str::<Value>(s)
        .is_ok_and(|v| v["type"] == "image" && v["source"]["type"] == "base64")
}
impl Thread {
    pub(super) fn record(&mut self, row: &Value, images: &Value) {
        if self.label.is_some() && row["type"] != "message" {
            return;
        }
        let id = clean(text(row, "id"), 160, false);
        let id = if id.is_empty() {
            format!("record:{}", self.seq)
        } else {
            id
        };
        let before = self.last;
        let at = stamp(row);
        self.last = at.or(before);
        match text(row,"type"){
            "agent_turn_outcome"=>{
                let reason=clean(text(row,"reason"),80,false);
                let turn=clean(text(row,"turnId"),160,false);
                let body=match reason.as_str(){"cancelled"=>"Turn cancelled".into(),""=>"Turn ended".into(),_=>format!("Turn ended · {reason}")};
                self.add(json!({"id":format!("turn:{}:{reason}",if turn.is_empty(){id}else{turn}),"role":"system","kind":"notice","text":body}),self.last);
            }
            "todo_state"=>{
                let lines=list(&row["todos"]["todos"]).iter().take(100).enumerate().map(|(index,item)|{
                    let status=match text(item,"status"){"completed"=>"completed","in_progress"=>"in progress",_=>"pending"};
                    format!("{}. [{status}] {}",index+1,clean(text(item,"content"),FIELD,false))
                }).collect::<Vec<_>>().join("\n");
                let body=clean(&lines,FIELD,false);
                if !body.is_empty(){self.add(json!({"id":format!("{id}:todo"),"role":"system","kind":"todo","text":body}),at);}
            }
            "compaction_state" if row["summaryKind"]!="provider_switch_serialization"=>self.add(json!({"id":format!("compaction:{id}"),"role":"system","kind":"notice","name":"compaction","text":"Compacted"}),at),
            "message"=>{
                let msg=&row["message"];
                let role=text(msg,"role");
                if !visible(row){
                    if self.label.is_none()&&matches!(role,"user"|"assistant")&&msg["hookEventName"]=="Stop"{
                        for result in list(&msg["hookResults"]).iter().take(16){
                            if let Ok(out)=serde_json::from_str::<Value>(text(result,"stdout"))&&out["decision"]=="block"&&text(&out,"reason").starts_with("Droid Office"){
                                self.blocked=Some(clean(text(&out,"reason"),FIELD,false));
                            }
                        }
                    }
                    return;
                }
                if let Some(label)=&mut self.label{
                    if self.since==0||at.is_some_and(|t|t>=self.since){
                        for raw in parts(msg){
                            let value=clean(raw,usize::MAX,role=="user");
                            if !value.is_empty(){*label=tail(&format!("{label}\n\n{role}: {}",tail(&value,self.label_limit)),self.label_limit).to_owned();}
                        }
                    }
                    return;
                }
                if let Some(s)=msg["content"].as_str(){self.message(format!("{id}:text"),role,s,at);return;}
                for (i,part) in list(&msg["content"]).iter().take(1024).enumerate(){
                    let part_id=format!("{id}:{i}");
                    let pictures=&images[i.to_string()];
                    match text(part,"type"){
                        "tool_result"=>self.result(part,pictures,at),
                        "tool_use"=>{
                            let name=clean(text(part,"id"),160,false);
                            if name.is_empty(){continue;}
                            let exec=&part["script_execution"];
                            let mut outer=clean(text(exec,"outer_tool_use_id"),160,false);
                            if outer.is_empty(){outer=clean(text(exec,"run_id"),160,false);}
                            let step=&msg["scriptCalls"][&name]["step"];
                            let desc=clean(text(step,"text"),500,false).split_whitespace().collect::<Vec<_>>().join(" ");
                            let mut entry=json!({"id":format!("tool:{name}"),"role":"assistant","kind":"tool","name":clean(text(part,"name"),160,false),"input":pretty(part.get("input"))});
                            if !outer.is_empty(){entry["scriptId"]=json!(format!("tool:{outer}"));}
                            if !desc.is_empty(){
                                let offset=if step["offset"].is_number(){step["offset"].to_string()}else{"0".into()};
                                entry["stepId"]=json!(format!("{}:{offset}",if outer.is_empty(){&id}else{&outer}));
                                entry["stepText"]=json!(desc);
                            }
                            self.add(entry,at);
                        }
                        "image"=>{
                            let mut entry=json!({"id":part_id,"role":role,"kind":"notice","text":IMAGE});
                            if !list(pictures).is_empty(){entry["images"]=pictures.clone();}
                            self.add(entry,at);
                        }
                        "text"=>self.message(part_id,role,text(part,"text"),at),
                        "thinking"=>{
                            let body=clean(text(part,"thinking"),FIELD,false);
                            if body.is_empty(){continue;}
                            let mut entry=json!({"id":part_id,"role":role,"kind":"thinking","text":body});
                            if let (Some(at),Some(previous))=(at,before)&&at>=previous{entry["tookMs"]=json!(at-previous);}
                            self.add(entry,at);
                        }
                        _=>()
                    }
                }
            }
            _=>()
        }
    }
    fn message(&mut self, id: String, role: &str, raw: &str, at: Option<i64>) {
        let body = clean(raw, FIELD, role == "user");
        let blocked = self.blocked.as_ref() == Some(&body);
        if role == "user" && (blocked || office(&body)) {
            if blocked {
                self.blocked = None;
            }
            self.add(
                json!({"id":format!("office:{id}"),"role":"system","kind":"notice","text":""}),
                at,
            );
        } else if !body.is_empty() {
            if role == "user" && self.drops && self.seq < self.before {
                self.prompts.push(json!({"seq":self.seq,"text":body}));
            }
            self.add(json!({"id":id,"role":role,"kind":"text","text":body}), at);
        }
    }
    fn result(&mut self, part: &Value, images: &Value, at: Option<i64>) {
        let id = format!("tool:{}", clean(text(part, "tool_use_id"), 160, false));
        let Some(index) = self.tools.get(&id).and_then(|seq| self.index(*seq)) else {
            return;
        };
        let seq = self.seq;
        self.edit(index, |e| {
            e["output"] = json!(if picture(&part["content"]) {
                IMAGE.to_string()
            } else {
                content(&part["content"])
            });
            e["error"] = json!(part["is_error"] == true);
            if list(images).is_empty() {
                e.as_object_mut().unwrap().remove("images");
            } else {
                e["images"] = images.clone();
            }
            e["resultSeq"] = json!(seq);
            if let Some(done) = at {
                e["doneAt"] = json!(done);
            }
        });
        if !list(images).is_empty() && leaf(&self.entries[index]) == "script" {
            self.distribute(index, images);
        }
        self.trim();
    }
    fn distribute(&mut self, script: usize, images: &Value) {
        let id = &self.entries[script]["id"];
        let mut scope = self
            .entries
            .iter()
            .enumerate()
            .filter(|(_, e)| e["kind"] == "tool" && &e["scriptId"] == id)
            .map(|(i, _)| i)
            .collect::<Vec<_>>();
        if scope.is_empty() {
            scope = (script + 1..self.entries.len())
                .take_while(|i| {
                    let e = &self.entries[*i];
                    e["kind"] != "tool" || leaf(e) != "script"
                })
                .collect();
        }
        scope.retain(|i| {
            let e = &self.entries[*i];
            e["kind"] == "tool" && e["images"].is_null() && e["output"] == IMAGE
        });
        let Some(&last) = scope.last() else {
            return;
        };
        if scope.len() == list(images).len() {
            for (i, img) in scope.into_iter().zip(list(images)) {
                self.edit(i, |e| e["images"] = json!([img]));
            }
        } else {
            self.edit(last, |e| e["images"] = images.clone());
        }
        self.edit(script, |e| {
            e.as_object_mut().unwrap().remove("images");
        });
    }
}
