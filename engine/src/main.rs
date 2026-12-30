mod bid;
mod capture;
mod commands;
mod domain;
mod duo;
mod export;
mod model;
mod reading;
mod receipt;
mod school;
mod storage;
mod sync;
mod transfer;
mod update;
use model::Catalog;
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};

fn handle(state: &mut domain::Slot, req: &Value) -> Result<Value, String> {
    let op = req["op"].as_str().unwrap_or_default();
    let html = || req["html"].as_str().ok_or("缺少页面内容");
    match op {
        "domain" => return state.invoke(req),
        "readLoginImage" => {
            return Ok(
                reading::expression(req["mask"].as_str().unwrap_or("")).unwrap_or(Value::Null)
            );
        }
        "duo" => return duo::compare(&req["sides"]),
        "table" => return capture::table(html()?),
        "parseDetail" => return capture::detail(html()?),
        "load" | "prepare" => {
            let c = Catalog::new(&req["data"])?;
            let saved = &req["selection"];
            let week = saved["current_week"].as_u64().unwrap_or(1).clamp(1, 64) as u8;
            let plan = c.plan(c.restore(saved), week)?;
            let mut result = json!({"catalog":c.summary(),"plan":plan});
            if op == "prepare" {
                result["flat"] = c.export("flat", &[], 1, false)?
            } else {
                state.standalone = Some(c)
            }
            return Ok(result);
        }
        _ => (),
    }
    let c = state.catalog()?;
    if op == "detail" {
        let row = req["row"]
            .as_u64()
            .and_then(|i| c.rows.get(i as usize))
            .ok_or("课程不存在")?;
        return Ok(json!({"syllabus":row.syllabus,"plan":row.plan,"textbook":row.textbook}));
    }
    let ids = serde_json::from_value::<Vec<usize>>(req["selected"].clone())
        .map_err(|_| "勾选列表有误")?;
    if op == "bid" {
        return c.bid(ids, &req["draft"], &req["rules"]);
    }
    let week = req["week"].as_u64().ok_or("周次有误")?.clamp(1, 64) as u8;
    match op {
        "plan" => c.plan(ids, week),
        "export" => c.export(
            req["format"].as_str().unwrap_or_default(),
            &ids,
            week,
            req["only"].as_bool().unwrap_or(false),
        ),
        _ => Err("未知操作".into()),
    }
}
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
#[cfg(test)]
mod tests;
