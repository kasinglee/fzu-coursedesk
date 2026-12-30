//! Receipts are compared only against a separately fetched portal response.
use crate::domain::*;
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashMap;

fn row(key: &str, status: &str, score: &Value, book: &Value) -> Value {
    let columns: Vec<_> = key.split('|').collect();
    json!({"key":key,"name":columns.first(),"teacher":columns.get(2),"time":columns.get(4),
 "status":status,"score":string(score),"material":text(book)})
}
fn school(rules: &Value) -> Vec<Value> {
    list(&rules["original"])
        .iter()
        .enumerate()
        .map(|(i, r)| {
            row(
                text(&r[0]),
                if has(&rules["locked"], i) {
                    "won"
                } else if yes(&r[1]) {
                    "selected"
                } else {
                    "absent"
                },
                &r[2],
                &r[3],
            )
        })
        .collect()
}
pub fn intent(rules: &Value, picks: &Value) -> Value {
    let mut desired = vec![];
    for (i, r) in school(rules).into_iter().enumerate() {
        if r["status"] == "won" {
            desired.push(r)
        } else if let Some(p) = list(picks).iter().find(|p| number(&p["id"]) == i) {
            desired.push(row(
                text(&r["key"]),
                "selected",
                &p["score"],
                &p["material"],
            ))
        } else if r["status"] == "selected" {
            desired.push(row(text(&r["key"]), "absent", &Value::Null, &Value::Null))
        }
    }
    let mut v =
        json!({"attempt":now(),"term":text(&rules["term"]),"desired":desired,"state":"pending"});
    if let Some(round) = rules.get("round") {
        v["round"] = round.clone()
    }
    v
}
fn check(order: &Value, rows: Vec<Value>) -> Value {
    let mut counted = HashMap::new();
    let mut actual = HashMap::<&str, Vec<&Value>>::new();
    for r in list(&order["desired"]) {
        *counted.entry(text(&r["key"])).or_insert(0) += 1;
    }
    for r in &rows {
        actual.entry(text(&r["key"])).or_default().push(r)
    }
    let mut out = vec![];
    for wanted in list(&order["desired"]) {
        let key = text(&wanted["key"]);
        if counted[key] != 1 || actual.get(key).is_none_or(|a| a.len() != 1) {
            out.push(json!({"wanted":wanted,"issue":"无法唯一匹配班级","uncertain":true}));
            continue;
        }
        let found = actual[key][0];
        let mut issues = vec![];
        if wanted["status"] == "absent" {
            if found["status"] != "absent" {
                issues.push("学校仍有记录")
            }
        } else if found["status"] == "absent" {
            issues.push("学校未勾选")
        } else if wanted["status"] == "won" {
            if found["status"] != "won" {
                issues.push("中选状态变化")
            }
        } else {
            if wanted["score"] != found["score"] {
                issues.push("分数不同")
            }
            if wanted["material"] != found["material"] {
                issues.push("教材方式不同")
            }
        }
        out.push(json!({"wanted":wanted,"found":found,"issue":issues.join("、")}));
    }
    for r in &rows {
        if r["status"] != "absent" && !counted.contains_key(text(&r["key"])) {
            out.push(json!({"found":r,"issue":"学校另有记录"}))
        }
    }
    let count = out.iter().filter(|r| !text(&r["issue"]).is_empty()).count();
    let state = if out.is_empty() || out.iter().any(|r| yes(&r["uncertain"])) {
        "pending"
    } else if count > 0 {
        "different"
    } else {
        "matched"
    };
    merge(
        order.clone(),
        json!({"state":state,"results":out,"count":count,"checked":now()}),
    )
}
pub fn reconcile(sync: &Value, rules: &Value) -> Value {
    let prior = &sync["receipt"];
    if prior.is_null()
        || !yes(&rules["live"])
        || list(&rules["original"]).is_empty()
        || ["term", "round"].iter().any(|&k| {
            !string(&prior[k]).is_empty() && !string(&rules[k]).is_empty() && prior[k] != rules[k]
        })
    {
        return sync.clone();
    }
    let receipt = check(prior, school(rules));
    let mut v = sync.clone();
    if receipt["state"] == "matched" {
        remove(&mut v, "attempt")
    } else {
        v["attempt"] = receipt["attempt"].clone()
    }
    v["receipt"] = receipt;
    v
}
pub fn read_back(order: &Value, snapshot: &Value) -> Value {
    if !yes(&snapshot["actionable"])
        || yes(&snapshot["paged"])
        || list(&snapshot["rows"]).is_empty()
    {
        return order.clone();
    }
    let info = text(&snapshot["info"]);
    if let Some(round) = Regex::new("第([一二12])轮").unwrap().captures(info)
        && !order["round"].is_null()
        && number(&order["round"]) != if "一1".contains(&round[1]) { 1 } else { 2 }
    {
        return order.clone();
    }
    let norm = |s: &str| {
        clean(s)
            .replace(['·', '第'], "")
            .replace(['–', '—', '－'], "-")
            .replacen('一', "1", 1)
            .replacen('二', "2", 1)
            .replacen('三', "3", 1)
            .replacen("学年0", "学年", 1)
    };
    if let Some(term) = Regex::new(r"[0-9]{4}-[0-9]{4}学年[123]学期")
        .unwrap()
        .find(&norm(info))
        && !text(&order["term"]).is_empty()
        && norm(text(&order["term"])) != term.as_str()
    {
        return order.clone();
    }
    check(
        order,
        list(&snapshot["rows"])
            .iter()
            .map(|r| {
                row(
                    text(&r["key"]),
                    if yes(&r["locked"]) {
                        "won"
                    } else if yes(&r["checked"]) {
                        "selected"
                    } else {
                        "absent"
                    },
                    &r["score"],
                    &r["selected"],
                )
            })
            .collect(),
    )
}
pub fn results(rules: &Value, sync: &Value) -> Value {
    let public = |r: &Value| {
        if r.is_null() {
            return Value::Null;
        }
        let mut v = r.clone();
        remove(&mut v, "key");
        v
    };
    let rows = school(rules)
        .into_iter()
        .filter(|r| r["status"] != "absent")
        .map(|r| public(&r))
        .collect::<Vec<_>>();
    let rc = &sync["receipt"];
    let receipt = if rc.is_object() {
        let lines = if rc["results"].is_array() {
            list(&rc["results"]).iter().map(|r|{
      let mut line=json!({"submitted":public(&r["wanted"]),"school":public(&r["found"]),"difference":if text(&r["issue"]).is_empty(){&Value::Null}else{&r["issue"]}});
      if r["wanted"].is_null(){remove(&mut line,"submitted")}if r["found"].is_null(){remove(&mut line,"school")}line
    }).collect::<Vec<_>>()
        } else {
            list(&rc["desired"])
                .iter()
                .map(|r| json!({"submitted":public(r),"school":null}))
                .collect()
        };
        json!({"state":rc["state"],"attempt":rc["attempt"],"checked":rc["checked"],"rows":lines})
    } else {
        Value::Null
    };
    json!({"hasOfficialSnapshot":yes(&rules["live"]),"lastSyncedSelection":rows,"locked":rows.iter().filter(|r|r["status"]=="won").count(),"unresolvedAttempt":sync["attempt"],"receipt":receipt,
 "note":"上次同步与提交后核对分列。selected 是学校勾选，won 是已中选，matched 仅表示核对一致。"})
}
