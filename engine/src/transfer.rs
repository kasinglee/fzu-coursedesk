//! Match across accounts by visible class identity, never by local row id.
use crate::{domain::*, storage::Sheet};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

fn key(r: &Value) -> String {
    let mut times = list(&r["meetings"])
        .iter()
        .map(|m| {
            json!([
                m["day"],
                m["start"],
                m["end"],
                m["from"],
                m["to"],
                m["parity"],
                clean(text(&m["room"]))
            ])
            .to_string()
        })
        .collect::<Vec<_>>();
    times.sort_unstable();
    let time = if times.is_empty() {
        clean(text(&r["rawTime"]))
    } else {
        times.join("|")
    };
    json!([
        clean(text(&r["code"])),
        clean(text(&r["name"])),
        clean(text(&r["teacher"])),
        time
    ])
    .to_string()
}
pub fn copy(from: &Sheet, to: &Sheet, a: &Value) -> Result {
    if a["from"] != from.id || a["to"] != to.id || from.root == to.root {
        return Err("课表已变化，请重新核对".into());
    }
    let rows = list(&from.summary["rows"]);
    let dest = list(&to.summary["rows"]);
    let mut selected = json_ids(&to.plan["selected"])?;
    let mut order = vec![];
    let mut pending = HashMap::<usize, Vec<usize>>::new();
    let mut changed = HashMap::new();
    let filter = |r: &Value| {
        let pool = if from.bid["groups"][number(&r["group"])]["pool"] == 0 {
            "必修"
        } else {
            "选修"
        };
        let kind = match text(&r["type"]) {
            "" => "其他",
            x => x,
        };
        let label = format!("{pool}/{kind}");
        list(&a["types"]).iter().any(|t| *t == label)
    };
    let now = json_ids(&from.plan["selected"])?;
    for &id in &now {
        let r = &rows[id];
        if !filter(r) {
            continue;
        }
        let g = number(&r["group"]);
        pending
            .entry(g)
            .or_insert_with(|| {
                order.push(g);
                vec![]
            })
            .push(id);
    }
    if a["before"].is_array() {
        let before = json_ids(&a["before"])?;
        for &id in before.iter().chain(&now) {
            let r = rows.get(id).ok_or("课表已变化，请重新核对")?;
            if before.contains(&id) == now.contains(&id) || !filter(r) {
                continue;
            }
            let g = number(&r["group"]);
            changed.entry(g).or_insert(id);
            pending.entry(g).or_insert_with(|| {
                order.push(g);
                vec![]
            });
        }
        order.retain(|g| changed.contains_key(g));
    }
    let mut lookup = HashMap::new();
    for (i, r) in dest.iter().enumerate() {
        lookup.entry(key(r)).or_insert_with(Vec::new).push(i)
    }
    let original = selected.iter().copied().collect::<HashSet<_>>();
    let mut details = vec![];
    let mut count = 0;
    for group in order {
        let picks = &pending[&group];
        let Some(&first) = picks.first().or_else(|| changed.get(&group)) else {
            continue;
        };
        let row = &rows[first];
        let mut report = |status: &str, apply: bool, old: Option<&Value>| {
            details.push(json!({"row":row,"status":status,"apply":apply,"old":old}));
            if apply {
                count += 1
            }
        };
        if picks.len() > 1 {
            report("来源多选，跳过", false, None);
            continue;
        }
        let Some(candidates) = lookup.get(&key(row)) else {
            report("无匹配班次", false, None);
            continue;
        };
        if candidates.len() != 1 {
            report("班次不唯一", false, None);
            continue;
        }
        let id = candidates[0];
        let group = to.catalog.group_of[id];
        let prior = to.catalog.groups[group]
            .ids
            .iter()
            .filter(|i| original.contains(i))
            .copied()
            .collect::<Vec<_>>();
        if picks.is_empty() && !original.contains(&id) {
            continue;
        }
        if !picks.is_empty() && original.contains(&id) {
            report("已一致", false, None);
            continue;
        }
        if yes(&to.bid["groups"][group]["locked"]) || has(&to.rules["disabled"], id) {
            report("已锁定或不可选", false, None);
            continue;
        }
        if prior.len() > 1 {
            report("目标多选，跳过", false, None);
            continue;
        }
        selected.retain(|x| !prior.contains(x));
        if !picks.is_empty() {
            selected.push(id)
        }
        report(
            if picks.is_empty() {
                "取消预选"
            } else if !prior.is_empty() {
                "换班"
            } else {
                "新增"
            },
            true,
            prior.first().map(|&i| &dest[i]),
        );
    }
    Ok(json!({"selected":selected,"details":details,"count":count}))
}
