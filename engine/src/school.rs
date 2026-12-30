use crate::domain::*;
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::LazyLock;

pub fn totals(info: &str) -> Value {
    static POINTS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(必修|选修)课积分[:：]总分([0-9]{1,5})分[,，]当前可用积分[:：]([0-9]{1,5})分")
            .unwrap()
    });
    let cleaned = clean(info);
    let matches = POINTS.captures_iter(&cleaned).collect::<Vec<_>>();
    Value::Array(["必修","选修"].iter().map(|name|{
   let group=matches.iter().filter(|m|&m[1]==*name).collect::<Vec<_>>();
   if group.len()==1{json!({"total":group[0][2].parse::<u32>().unwrap(),"available":group[0][3].parse::<u32>().unwrap()})}else{Value::Null}
 }).collect())
}
pub fn map_form(a: &Value) -> Result {
    let snap = &a["snapshot"];
    let records = list(&a["records"]);
    if snap.is_null() || list(&snap["rows"]).len() != records.len() {
        return Ok(Value::Null);
    }
    let funds = totals(text(&snap["info"]));
    let mut editable = [0u64; 2];
    let mut groups = HashMap::new();
    let mut rules = json!({"live":true,"locked":[],"disabled":[],"free":[],"pools":{},"materials":{},"limits":{}});
    let mut scores = json!({});
    let mut materials = json!({});
    let mut selected = vec![];
    let mut original = vec![];
    for (i, (row, c)) in list(&snap["rows"]).iter().zip(records).enumerate() {
        let name = string(&c["course_name"]);
        let key = [
            name.clone(),
            string(&c["course_type"]),
            string(&c["teacher"]),
            format!("{}/{}", string(&c["hours"]), string(&c["credit"])),
            string(&c["time_info"]),
            string(&c["notes"]),
        ]
        .map(|s| clean(&s))
        .join("|");
        if key != row["key"] {
            return Ok(Value::Null);
        }
        let code = match text(&c["kcdm"]) {
            "" | "unknown" => format!("name:{name}"),
            s => s.into(),
        };
        let n = groups.len();
        let g = groups.entry(code).or_insert(n).to_string();
        let k = i.to_string();
        for field in ["locked", "disabled"] {
            if yes(&row[field]) {
                rules[field].as_array_mut().unwrap().push(json!(i))
            }
        }
        if !row["pool"].is_null() {
            let prior = &rules["pools"][&g];
            if !row["pool"].as_u64().is_some_and(|n| n <= 1)
                || (!prior.is_null() && *prior != row["pool"])
            {
                return Ok(Value::Null);
            }
            rules["pools"][&g] = row["pool"].clone()
        }
        if !list(&row["options"]).is_empty() {
            rules["materials"][&k] = if yes(&row["materialDisabled"]) {
                if text(&row["selected"]).is_empty() {
                    json!([])
                } else {
                    json!([row["selected"]])
                }
            } else {
                row["options"].clone()
            }
        }
        if number(&row["limit"]) > 0 {
            rules["limits"][&k] = row["limit"].clone()
        }
        if yes(&row["checked"]) && !yes(&row["disabled"]) {
            selected.push(i);
            let raw = string(&row["score"]);
            if !yes(&row["locked"]) && !raw.is_empty() && raw != "0" {
                if raw.len() > 5
                    || !raw.bytes().all(|c| c.is_ascii_digit())
                    || row["pool"].is_null()
                {
                    return Ok(Value::Null);
                }
                scores[&g] = json!(raw);
                editable[number(&row["pool"])] += raw.parse::<u64>().unwrap();
            }
            if !text(&row["selected"]).is_empty() {
                materials[&g] = row["selected"].clone()
            }
        }
        original.push(json!([
            row["key"],
            row["checked"],
            row["score"],
            row["selected"],
            c["kcdm"]
        ]));
    }
    for f in ["total", "available"] {
        rules[if f == "total" { "totals" } else { "available" }] = json!([funds[0][f], funds[1][f]])
    }
    rules["caps"] = Value::Array(
        (0..2)
            .map(|i| {
                let f = &funds[i];
                let free = number(&f["available"]);
                let total = number(&f["total"]);
                if f.is_null() || free > total {
                    Value::Null
                } else {
                    json!((free as u64 + editable[i]).min(total as u64))
                }
            })
            .collect(),
    );
    if yes(&a["bind"]) {
        rules["original"] = Value::Array(original);
        let info = format!("{}\n{}", text(&snap["info"]), text(&a["overview"]));
        rules["term"] = if let Some(m) =
            Regex::new(r"([0-9]{4})[-–—]([0-9]{4})学年第?0?([一二三123])学期")
                .unwrap()
                .captures(&info)
        {
            json!(format!("{}–{} 学年 · 第{}学期", &m[1], &m[2], &m[3]))
        } else {
            json!(text(&a["term"]))
        };
        let rounds = Regex::new("第([一二12])轮")
            .unwrap()
            .captures_iter(text(&snap["info"]))
            .map(|m| if "一1".contains(&m[1]) { 1 } else { 2 })
            .collect::<std::collections::HashSet<_>>();
        if rounds.len() == 1 {
            rules["round"] = json!(rounds.iter().next())
        }
    }
    Ok(json!({"rules":rules,"selected":selected,"draft":{"scores":scores,"materials":materials}}))
}
