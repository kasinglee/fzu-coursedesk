use course_engine::{domain, handle, transfer};
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};

fn main() {
    let mut slots = std::collections::HashMap::<u64, domain::Slot>::new();
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let req = serde_json::from_str::<Value>(&line).unwrap_or(Value::Null);
        let slot = req["slot"].as_u64().unwrap_or(0);
        let answer = if req["op"] == "domain" && req["method"] == "copy_plan" {
            let a = &req["args"];
            let get = |key: &str| {
                a[key]
                    .as_u64()
                    .and_then(|id| slots.get(&id))
                    .and_then(|x| x.sheet.as_ref())
            };
            match (get("sourceSlot"), get("targetSlot")) {
                (Some(from), Some(to)) => transfer::copy(from, to, a),
                _ => Err("课表已变化，请重新核对".into()),
            }
        } else if req["op"] == "close_slot" {
            slots.remove(&slot);
            Ok(Value::Null)
        } else {
            handle(slots.entry(slot).or_default(), &req)
        };
        let res = match answer {
            Ok(v) => json!({"id":req["id"],"result":v}),
            Err(err) => json!({"id":req["id"],"error":err}),
        };
        if serde_json::to_writer(&mut out, &res).is_err()
            || out.write_all(b"\n").is_err()
            || out.flush().is_err()
        {
            break;
        }
    }
}
