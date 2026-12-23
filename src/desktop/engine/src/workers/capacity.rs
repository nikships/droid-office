use super::{Value, json, read_json, text, write_json};
use std::{collections::VecDeque, path::PathBuf};

const HISTORY: usize = 60;
const CPU_WINDOW: usize = 6;
const PRESSURE: u64 = 90;
const SAMPLE_MS: u64 = 5000;

pub struct Capacity {
    file: PathBuf,
    ceiling: Option<i64>,
    saved: Value,
    cores: u64,
    memory: f64,
    used: f64,
    last: Option<(f64, f64)>,
    cpu: u64,
    history: VecDeque<(u64, u64)>,
}
fn number(v: &Value) -> f64 {
    v.as_f64().unwrap_or_default()
}
impl Capacity {
    pub fn new(p: Value) -> Self {
        let file = PathBuf::from(text(&p["dataDir"])).join("machine.json");
        let raw = read_json(&file);
        let limit = raw["limit"]
            .as_f64()
            .or_else(|| text(&raw["limit"]).trim().parse().ok());
        let saved = match limit {
            Some(n) if n.fract() == 0.0 && n >= 1.0 && n <= number(&p["maximum"]) => {
                json!({"limit":n as i64,"by":raw["by"].as_str().unwrap_or("someone"),"at":raw["at"].as_i64().unwrap_or_default()})
            }
            _ => Value::Null,
        };
        Self {
            file,
            saved,
            ceiling: p["ceiling"].as_i64(),
            cores: p["cores"].as_u64().unwrap_or_default(),
            memory: number(&p["total"]),
            used: number(&p["used"]),
            last: None,
            cpu: 0,
            history: VecDeque::new(),
        }
    }
    fn limit(&self) -> Option<i64> {
        let saved = self.saved["limit"].as_i64();
        match (self.ceiling, saved) {
            (Some(c), Some(s)) => Some(c.min(s)),
            _ => self.ceiling.or(saved),
        }
    }
    fn memory_percent(&self) -> u64 {
        if self.memory > 0.0 {
            (self.used / self.memory * 100.).round() as u64
        } else {
            0
        }
    }
    fn pressure(&self) -> Option<String> {
        let mut why = vec![];
        let memory = self.memory_percent();
        if memory >= PRESSURE {
            why.push(format!("memory is {memory}% used"));
        }
        if self.history.len() >= CPU_WINDOW {
            let recent = self
                .history
                .iter()
                .rev()
                .take(CPU_WINDOW)
                .map(|(cpu, _)| cpu)
                .sum::<u64>();
            let cpu = (recent as f64 / CPU_WINDOW as f64).round() as u64;
            if cpu >= PRESSURE {
                why.push(format!(
                    "the CPU has been {cpu}% busy for the last {} seconds",
                    CPU_WINDOW as u64 * SAMPLE_MS / 1000
                ));
            }
        }
        (!why.is_empty()).then(|| why.join(" and "))
    }
    pub fn call(&mut self, action: &str, p: Value) -> Result<Value, String> {
        let limit = self.limit();
        let workers = p.as_i64().unwrap_or_default();
        Ok(match action{
            "sampleMs"=>json!(SAMPLE_MS),
            "limit"=>json!(limit),
            "room"=>json!(limit.map(|n|n.saturating_sub(workers))),
            "full"=>json!(limit.filter(|&n|workers>=n).map(|n|format!("The office is at its limit of {n} worker{} on this machine — send one home before hiring another",if n==1{""}else{"s"}))),
            "set"=>{
                if let (Some(n),Some(c))=(p["limit"].as_i64(),self.ceiling) && n>c{
                    return Ok(json!(format!("The office was started with --max-workers {c}, so the limit can't go above {c}")));
                }
                self.saved=if p["limit"].is_null(){Value::Null}else{p};
                let empty = json!({}); let _ = write_json(&self.file, if self.saved.is_null(){&empty}else{&self.saved});
                Value::Null
            }
            "cpu"=>{
                let (idle,total)=(number(&p["idle"]),number(&p["total"]));
                if let Some((last_idle,last_total))=self.last.replace((idle,total)) && total>last_total{
                    self.cpu=((1.-(idle-last_idle)/(total-last_total))*100.).round().clamp(0.,100.) as u64;
                }
                Value::Null
            }
            "memory"=>{
                self.used=(number(&p["total"])-number(&p["available"])).max(0.);
                if p["record"]==true{
                    self.history.push_back((self.cpu,self.memory_percent()));
                    if self.history.len()>HISTORY{self.history.pop_front();}
                }
                Value::Null
            }
            "state"=>{
                let mut out=json!({"cpu":self.cpu,"cores":self.cores,"memUsed":self.used,"memTotal":self.memory,"history":self.history,"workers":workers});
                if let Some(max)=limit{out["limit"]=json!(max);}
                if let Some(c)=self.ceiling{out["ceiling"]=json!(c);}
                if !self.saved.is_null(){out["set"]=self.saved.clone();}
                if let Some(why)=self.pressure(){out["pressure"]=json!(why);}
                out
            }
            _=>return Err(format!("unknown machine action: {action}")),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pressure_requires_sustained_cpu_but_reports_memory_immediately() {
        let tmp = tempfile::tempdir().unwrap();
        let mut m = Capacity::new(json!({"dataDir":tmp.path(),"total":100,"used":90}));
        assert_eq!(m.pressure().as_deref(), Some("memory is 90% used"));
        for i in 0..=65 {
            m.call("cpu", json!({"total":i*100,"idle":0})).unwrap();
            m.call("memory", json!({"total":100,"available":100,"record":i>0}))
                .unwrap();
            assert_eq!(m.pressure().is_some(), i >= CPU_WINDOW);
        }
        assert_eq!(m.history.len(), HISTORY);
    }
}
