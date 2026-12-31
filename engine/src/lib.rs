pub mod bid;
pub mod capture;
pub mod commands;
pub mod domain;
pub mod duo;
pub mod export;
pub mod model;
pub mod reading;
pub mod receipt;
pub mod school;
pub mod storage;
pub mod sync;
pub mod transfer;
pub mod update;
use model::Catalog;
use serde_json::{Value, json};
pub fn handle(state: &mut domain::Slot, req: &Value) -> Result<Value, String> {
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
#[cfg(test)]
mod tests;
