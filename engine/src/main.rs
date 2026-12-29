mod bid;
mod capture;
mod duo;
mod export;
mod model;
mod reading;
use model::Catalog;
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};

fn handle(state: &mut Option<Catalog>, req: &Value) -> Result<Value, String> {
    let op = req["op"].as_str().unwrap_or_default();
    let html = || req["html"].as_str().ok_or("缺少页面内容");
    match op {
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
                *state = Some(c)
            }
            return Ok(result);
        }
        _ => (),
    }
    let c = state.as_ref().ok_or("尚未载入课程")?;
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
    let mut state = None;
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let req = serde_json::from_str::<Value>(&line).unwrap_or(Value::Null);
        let res = match handle(&mut state, &req) {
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
