//! Command surface shared by the desktop editor and the MCP bridge.
//! The two input shapes (incremental tools and full local working drafts)
//! converge on one planner, one evaluator and one atomic write.
use crate::{
    domain::*,
    model::Catalog,
    receipt,
    storage::{self, Sheet},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
const LABELS: [&str; 2] = ["必修", "选修"];
fn course(rows: &Value, id: &Value) -> Result {
    let i = id.as_u64().ok_or("该教学班不存在，请重新查课。")? as usize;
    let row = rows.get(i).ok_or("该教学班不存在，请重新查课。")?;
    Ok(ids(row))
}
fn ids(row: &Value) -> Value {
    json!({"classId":row["id"],"courseId":row["group"],"course":row["name"],"teacher":row["teacher"]})
}
fn relevant(needle: &Value, parts: &[&Value]) -> bool {
    let q = text(needle);
    q.is_empty()
        || parts
            .iter()
            .map(|x| text(x))
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
            .contains(&q.to_lowercase())
}
fn page(items: Vec<Value>, a: &Value) -> Result {
    let offset = match a.get("offset") {
        None => 0,
        Some(v) => v.as_u64().ok_or("分页参数无效。")? as usize,
    };
    let limit = a.get("limit").map_or(20, number);
    if offset > 9007199254740991 || !(1..=50).contains(&limit) {
        return Err("分页参数无效。".into());
    }
    let end = offset + limit;
    let n = items.len();
    Ok(
        json!({"total":n,"offset":offset,"nextOffset":if end<n{json!(end)}else{Value::Null},"items":&items[offset.min(n)..end.min(n)]}),
    )
}
fn info(s: &Sheet, r: &Value) -> Value {
    let id = number(&r["id"]);
    let g = number(&r["group"]);
    let entry = &s.bid["groups"][g];
    let picked = has(&entry["chosen"], id);
    let mut warning = s.bid["warnings"][id].clone();
    if warning.is_object() {
        warning["other"] = ids(&s.summary["rows"][number(&warning["other"])]);
    }
    let score = &s.bid["draft"]["scores"][g.to_string()];
    let opts = &s.rules["materials"][id.to_string()];
    merge(
        ids(r),
        json!({
 "code":r["code"],"type":r["type"],"credits":r["credit"],"hours":r["hours"],"capacity":r["capacity"],
 "pool":LABELS[number(&entry["pool"])],"selected":picked,"locked":has(&s.rules["locked"],id),
 "unavailable":yes(&entry["locked"])||has(&s.rules["disabled"],id),
 "score":if picked&&!text(score).is_empty(){score}else{&Value::Null},
 "noScoreRequired":entry["free"],"material":if picked{&entry["material"]}else{&Value::Null},
 "materialDefaulted":picked&&yes(&entry["materialDefaulted"]),"materialOptions":list(opts),
 "meetings":r["meetings"],"unscheduled":list(&r["meetings"]).is_empty(),"timeText":r["rawTime"],"conflictIfChosen":warning}),
    )
}
fn courses(s: &Sheet, a: &Value) -> Result {
    let matches = list(&s.summary["rows"])
        .iter()
        .filter(|r| {
            (!yes(&a["selectedOnly"]) || has(&s.plan["selected"], number(&r["id"])))
                && relevant(&a["teacher"], &[&r["teacher"]])
                && relevant(
                    &a["query"],
                    &[
                        &r["name"],
                        &r["code"],
                        &r["teacher"],
                        &r["type"],
                        &r["rawTime"],
                    ],
                )
        })
        .map(|r| info(s, r))
        .collect();
    page(matches, a)
}
fn teachers(s: &Sheet, a: &Value) -> Result {
    let mut out = vec![];
    let mut indices = HashMap::new();
    for r in list(&s.summary["rows"]) {
        if !relevant(&a["course"], &[&r["name"], &r["code"]]) {
            continue;
        }
        let label = match text(&r["teacher"]) {
            "" => "教师待定",
            n => n,
        };
        let names = label
            .split([',', '，', '、', ';', '；'])
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .collect::<Vec<_>>();
        let mut seen = HashSet::new();
        for name in &names {
            if !seen.insert(name)
                || !relevant(&a["teacher"], &[&json!(name)])
                || !relevant(&a["query"], &[&json!(name), &r["name"], &r["code"]])
            {
                continue;
            }
            let idx = *indices.entry(*name).or_insert_with(|| {
                out.push(json!({"name":name,"classes":[]}));
                out.len() - 1
            });
            out[idx]["classes"].as_array_mut().unwrap().push(json!({"classId":r["id"],"course":r["name"],"coTeachers":names.iter().filter(|n|*n!=name).collect::<Vec<_>>(),"timeText":r["rawTime"],"selected":has(&s.plan["selected"],number(&r["id"]))}));
        }
    }
    page(out, a)
}
fn conflicts(rows: &Value, plan: &Value, week: Option<(usize, usize)>) -> Vec<Value> {
    list(&plan["conflicts"])
        .iter()
        .filter(|x| {
            week.is_none_or(|(w, d)| has(&x["weeks"], w) && (d == 0 || number(&x["day"]) == d))
        })
        .map(|x| {
            let mut item = x.clone();
            for (key, label) in [("a", "first"), ("b", "second")] {
                item[label] = ids(&rows[number(&x[key])]);
                remove(&mut item, key);
            }
            item
        })
        .collect()
}
fn timetable(s: &Sheet, a: &Value) -> Result {
    let w = if a["week"].is_null() {
        number(&s.plan["week"])
    } else {
        number(&a["week"])
    };
    let day = number(&a["day"]);
    let max = s.catalog.max_week;
    if w == 0 || w > max as usize {
        return Err(format!("该课表可查询第 1 至 {max} 周。"));
    }
    let rows = &s.summary["rows"];
    let other;
    let plan = if number(&s.plan["week"]) == w {
        &s.plan
    } else {
        other = s.catalog.plan(json_ids(&s.plan["selected"])?, w as u8)?;
        &other
    };
    let mut lessons = vec![];
    for slot in list(&plan["visible"]) {
        if day != 0 && day != number(&slot["day"]) {
            continue;
        }
        for item in list(&slot["items"]) {
            let row = &rows[number(&item["id"])];
            lessons.push(merge(
                ids(row),
                row["meetings"][number(&item["index"])].clone(),
            ));
        }
    }
    Ok(
        json!({"week":w,"weekSource":if a["week"].is_null(){"课表保存的周次"}else{"指定教学周"},"maxWeek":max,"lessons":lessons,
 "unscheduled":list(&plan["pending"]).iter().map(|n|ids(&rows[number(n)])).collect::<Vec<_>>(),"conflicts":conflicts(rows,plan,Some((w,day)))}),
    )
}
pub fn week_view(d: &Value, week: usize) -> Result {
    if list(&d["profiles"]).iter().any(|p| p["sheet"].is_null()) {
        return Err("有账号尚无课表，请先同步。".into());
    }
    let weeks = list(&d["weeks"]);
    if week == 0 || week > weeks.len() {
        return Err(format!("请在第 1 至 {} 周中选择。", weeks.len()));
    }
    let w = &weeks[week - 1];
    let person = |i: usize| {
        let p = &d["profiles"][i];
        let s = &d["sides"][i];
        json!({"accountId":p["account"],"name":p["name"],"sheetId":p["sheet"],"term":s["term"],"unscheduled":s["pending"],"periods":w["counts"][i],"conflictingPeriods":w["conflicts"][i]})
    };
    let lessons=list(&w["cards"]).iter().map(|c|{
   let names=|i:usize| list(&c["items"][i]).iter().map(|n|{
      let row=&d["sides"][i]["lessons"][number(n)];
      json!({"name":row["name"],"teacher":row["teacher"],"room":row["meeting"]["room"]})
   }).collect::<Vec<_>>();
   let left=names(0);let right=names(1);
   json!({"day":c["day"],"start":c["start"],"end":c["end"],"left":left,"right":right,"shared":!left.is_empty()&&!right.is_empty(),"overlap":yes(&c["half"])})
 }).collect::<Vec<_>>();
    Ok(
        json!({"week":week,"left":person(0),"right":person(1),"differentTerms":d["differentTerms"],"samePeriods":w["shared"],"differentPeriods":w["different"],"lessons":lessons}),
    )
}

fn selection(s: &Sheet, plan: &Value, bid: &Value) -> Value {
    let rows = &s.summary["rows"];
    let chosen=list(&plan["selected"]).iter().map(|id|{
   let i=number(id);let r=&rows[i];let g=number(&r["group"]);let e=&bid["groups"][g];
   let score=&bid["draft"]["scores"][g.to_string()];
   merge(ids(r),json!({"time":r["rawTime"],"pool":LABELS[number(&e["pool"])],"locked":has(&s.rules["locked"],i),"score":if text(score).is_empty(){&Value::Null}else{score},"material":e["material"],"materialDefaulted":e["materialDefaulted"],"noScoreRequired":e["free"]}))
 }).collect::<Vec<_>>();
    let removed = list(&s.rules["original"])
        .iter()
        .enumerate()
        .filter(|(i, r)| yes(&r[1]) && !has(&plan["selected"], *i))
        .map(|(i, r)| {
            merge(
                ids(&rows[i]),
                json!({"schoolScore":r[2],"schoolMaterial":r[3]}),
            )
        })
        .collect::<Vec<_>>();
    let issues=list(&bid["errors"]).iter().map(|e|if let Some(g)=e["group"].as_u64(){json!({"courseId":g,"course":s.catalog.rows[s.catalog.groups[g as usize].ids[0]].course_name,"message":e["message"]})}else{json!({"message":e["message"]})}).collect::<Vec<_>>();
    let pools = list(&bid["pools"])
        .iter()
        .enumerate()
        .map(|(i, p)| merge(p.clone(), json!({"type":LABELS[i]})))
        .collect::<Vec<_>>();
    let picked = |p: &Value| ids(&rows[number(&p["id"])]);
    let one = list(&bid["picks"])
        .iter()
        .filter(|p| p["pool"] == 0 && p["score"] == 1)
        .map(picked)
        .collect::<Vec<_>>();
    let books = list(&bid["picks"])
        .iter()
        .filter(|p| text(&p["material"]).contains("统一购买"))
        .map(picked)
        .collect::<Vec<_>>();
    json!({"courses":plan["count"],"credits":plan["credits"],"materialDefault":if text(&bid["materialDefault"]).is_empty(){&Value::Null}else{&bid["materialDefault"]},
 "pools":pools,"selected":chosen,"wouldRemoveFromSchool":removed,"unresolvedAttempt":s.sync["attempt"],"conflicts":conflicts(rows,plan,None),
 "unscheduled":list(&plan["pending"]).iter().map(|n|ids(&rows[number(n)])).collect::<Vec<_>>(),"issues":issues,"validDraft":issues.is_empty(),"onePointRequired":one,"bookOrders":books})
}

pub fn evaluate(
    c: &Catalog,
    plan: &Value,
    draft: &Value,
    rules: &Value,
    default: &Value,
) -> Result {
    let mut config = if rules.is_object() {
        std::borrow::Cow::Borrowed(rules)
    } else {
        std::borrow::Cow::Owned(json!({}))
    };
    if !text(default).is_empty() || config.get("materialDefault").is_some() {
        config.to_mut()["materialDefault"] = json!(text(default))
    }
    c.bid_for_plan(json_ids(&plan["selected"])?, draft, &config, plan)
}
fn batch(s: &Sheet, changes: &Value) -> Result<(Vec<usize>, Value)> {
    let mut selected = json_ids(&s.plan["selected"])?;
    let mut draft = s.bid["draft"].clone();
    let mut seen = HashSet::new();
    if !(1..=100).contains(&list(changes).len()) {
        return Err("请提供 1 至 100 条修改。".into());
    }
    for c in list(changes) {
        if c.as_object().is_none_or(|o| {
            o.keys()
                .any(|k| !matches!(k.as_str(), "classId" | "selected" | "score" | "material"))
        }) || c.get("selected").is_some_and(|x| !x.is_boolean())
            || ["selected", "score", "material"]
                .iter()
                .all(|k| c.get(k).is_none())
        {
            return Err("请明确指定选班、投分或教材修改。".into());
        }
        let id = c["classId"]
            .as_u64()
            .ok_or("该教学班不存在，请重新查课。")? as usize;
        let Some(&group) = s.catalog.group_of.get(id) else {
            return Err("该教学班不存在，请重新查课。".into());
        };
        if !seen.insert(group) {
            return Err("同一门课请只指定一个目标教学班，换班只需选择新班。".into());
        }
        let g = group.to_string();
        let name = &s.catalog.rows[id].course_name;
        let entry = &s.bid["groups"][group];
        if yes(&entry["locked"]) || has(&s.rules["disabled"], id) {
            return Err(format!("「{name}」已锁定或该班不可选。"));
        }
        let picked = selected.contains(&id);
        if !yes(&c["selected"]) && !picked {
            return Err(format!("「{name}」尚未选中该班，请先明确选班。"));
        }
        if c["selected"] == false {
            if c.get("score").is_some() || c.get("material").is_some() {
                return Err("取消选课时不应同时填写分数或教材。".into());
            }
            selected.retain(|&x| x != id);
            if !selected.iter().any(|&x| s.catalog.group_of[x] == group) {
                for k in ["materials", "scores"] {
                    remove(&mut draft[k], &g);
                }
            }
            continue;
        }
        if c["selected"] == true {
            selected.retain(|&x| s.catalog.group_of[x] != group);
            selected.push(id);
            if !picked {
                remove(&mut draft["materials"], &g);
                if list(&entry["chosen"]).is_empty() {
                    remove(&mut draft["scores"], &g)
                }
            }
        }
        if let Some(score) = c.get("score") {
            if score.is_null() {
                remove(&mut draft["scores"], &g)
            } else {
                if !score.as_u64().is_some_and(|n| (1..=99999).contains(&n))
                    || score.to_string().len()
                        > s.rules["limits"][id.to_string()].as_u64().unwrap_or(5) as usize
                {
                    return Err("积分应为官网限制内的正整数。".into());
                }
                if yes(&entry["free"]) || has(&s.rules["free"], id) {
                    return Err("该课程无需投分。".into());
                }
                draft["scores"][&g] = json!(score.to_string());
            }
        }
        if let Some(book) = c.get("material") {
            if !book.is_null()
                && (!book.is_string()
                    || !list(&s.rules["materials"][id.to_string()]).contains(book))
            {
                return Err("请从该教学班的教材方式中选择。".into());
            }
            draft["materials"][&g] = json!(text(book));
        }
    }
    Ok((selected, draft))
}

// Cache the immutable portion of the optimistic concurrency token. It is
// never a credential and never sufficient to authorize a school submission.
pub fn seed(root: &std::path::Path, id: &str, summary: &Value, rules: &Value) -> Sha256 {
    let mut h = Sha256::new();
    let basis = list(&summary["rows"])
        .iter()
        .map(|r| [&r["code"], &r["name"], &r["teacher"], &r["rawTime"]])
        .collect::<Vec<_>>();
    h.update(serde_json::to_vec(&(root, id, basis, rules)).unwrap_or_default());
    h
}
pub fn revision(s: &Sheet) -> String {
    let mut h = s.seed.clone();
    h.update(
        serde_json::to_vec(&(
            &s.plan["selected"],
            &s.bid["draft"],
            &s.bid["materialDefault"],
        ))
        .unwrap_or_default(),
    );
    format!("{:x}", h.finalize())
}
fn protect(s: &Sheet, mut selected: Vec<usize>) -> Result<Vec<usize>> {
    let locked = list(&s.rules["locked"]);
    let disabled = list(&s.rules["disabled"]);
    if !locked.is_empty() || !disabled.is_empty() {
        let groups = locked
            .iter()
            .filter_map(|n| s.catalog.group_of.get(number(n)))
            .collect::<HashSet<_>>();
        selected.retain(|i| {
            !has(&s.rules["disabled"], *i)
                && s.catalog
                    .group_of
                    .get(*i)
                    .is_none_or(|g| !groups.contains(g))
        });
        selected.extend(locked.iter().map(number));
    }
    selected.sort_unstable();
    selected.dedup();
    if selected.last().is_some_and(|n| *n >= s.catalog.rows.len()) {
        return Err("课程编号不存在".into());
    }
    Ok(selected)
}
// An interactive draft can contain incomplete fields and comparison classes.
// Keep those edits separate from the stricter external batch contract.
fn gesture(s: &Sheet, action: &Value) -> Result<Vec<usize>> {
    let mut selected = json_ids(&s.plan["selected"])?;
    let op = text(&action["op"]);
    match op {
        "clear" => return Ok(vec![]),
        "all" => {
            return Ok(s
                .catalog
                .groups
                .iter()
                .map(|g| {
                    g.ids
                        .iter()
                        .find(|i| selected.contains(i))
                        .copied()
                        .unwrap_or(g.ids[0])
                })
                .collect());
        }
        "unpick" => {
            let group = action["group"].as_u64().ok_or("课程编号不存在")? as usize;
            if group >= s.catalog.groups.len() {
                return Err("课程编号不存在".into());
            }
            selected.retain(|&id| s.catalog.group_of[id] != group);
        }
        "choose" | "toggle" | "compare" => {
            let id = action["classId"].as_u64().ok_or("课程编号不存在")? as usize;
            let group = *s.catalog.group_of.get(id).ok_or("课程编号不存在")?;
            if op != "choose" && selected.contains(&id) {
                selected.retain(|&n| n != id)
            } else {
                if op != "compare" {
                    selected.retain(|&n| s.catalog.group_of[n] != group);
                }
                selected.push(id)
            }
        }
        _ => return Err("不支持的选课操作".into()),
    }
    Ok(selected)
}
fn edit(s: &mut Sheet, a: &Value, save: bool) -> Result {
    let is_batch = a.get("changes").is_some();
    let (ids, draft) = if is_batch {
        batch(s, &a["changes"])?
    } else {
        let ids = if let Some(action) = a.get("gesture") {
            gesture(s, action)?
        } else {
            json_ids(&a["selected"])?
        };
        let mut draft = a.get("draft").unwrap_or(&s.bid["draft"]).clone();
        if let Some(field) = a.get("field") {
            let group = field["group"].as_u64().ok_or("课程编号不存在")? as usize;
            if group >= s.catalog.groups.len() {
                return Err("课程编号不存在".into());
            }
            let k = text(&field["key"]);
            let v = field["value"].as_str().ok_or("投分设置无效")?;
            if k == "materials" && v == "@default" {
                remove(&mut draft["materials"], &group.to_string())
            } else if matches!(k, "scores" | "materials") {
                draft[k][group.to_string()] = json!(v)
            } else {
                return Err("投分设置无效".into());
            }
        }
        (ids, draft)
    };
    let ids = protect(s, ids)?;
    let week = if is_batch {
        number(&s.plan["week"])
    } else {
        a["week"].as_u64().ok_or("周次有误")?.clamp(1, 64) as usize
    };
    let same = week == number(&s.plan["week"])
        && ids
            .iter()
            .copied()
            .eq(list(&s.plan["selected"]).iter().map(number));
    let plan = if same {
        s.plan.clone()
    } else {
        s.catalog.plan(ids, week as u8)?
    };
    let bid = evaluate(
        &s.catalog,
        &plan,
        &draft,
        &s.rules,
        &s.bid["materialDefault"],
    )?;
    let mut response = if is_batch {
        json!({"output":selection(s,&plan,&bid)})
    } else {
        json!({})
    };
    if save {
        s.save(&plan, &bid, &s.sync)?;
        s.plan = plan;
        s.bid = bid;
        response["plan"] = s.plan.clone();
        response["bid"] = s.bid.clone();
        response["revision"] = json!(revision(s));
    }
    Ok(response)
}

pub fn dispatch(s: &mut Sheet, method: &str, a: &Value) -> Result {
    if let Some(stamp) = a.get("revision")
        && *stamp != revision(s)
    {
        return Err("课表或预选已变化，请重新读取再核对修改。".into());
    }
    match method {
        "get_timetable" => timetable(s, a),
        "get_class_details" => {
            let id = &a["classId"];
            let rows = &s.summary["rows"];
            course(rows, id)?;
            let i = number(id);
            let r = &rows[i];
            let row = &s.catalog.rows[i];
            Ok(merge(
                info(s, r),
                json!({"notes":r["notes"],"books":r["books"],"syllabus":row.syllabus,"plan":row.plan,"textbook":row.textbook}),
            ))
        }
        "list_courses" => courses(s, a),
        "list_teachers" => teachers(s, a),
        "get_selection" => Ok(selection(s, &s.plan, &s.bid)),
        "get_results" => Ok(receipt::results(&s.rules, &s.sync)),
        "preview_changes" | "save_selection" => edit(s, a, method == "save_selection"),
        "prepare_submission" => {
            if !yes(&s.rules["live"]) {
                return Err("请先连接当前账号的投分页。".into());
            }
            if !a["allowPending"].as_bool().unwrap_or(false) && s.sync["attempt"].is_number() {
                return Err("上一次提交仍待核对。请先查看结果并重新同步，不要重复提交。".into());
            }
            if !list(&s.bid["errors"]).is_empty() {
                return Err("当前方案尚未通过检查。请用 get_selection 查看待处理项。".into());
            }
            Ok(json!({"selection":selection(s,&s.plan,&s.bid),"bid":s.bid}))
        }
        "evaluate" => {
            let plan = s.catalog.plan(json_ids(&a["selected"])?, 1)?;
            evaluate(
                &s.catalog,
                &plan,
                &a["draft"],
                &s.rules,
                &a["materialDefault"],
            )
        }
        "refresh_default" => {
            s.bid = evaluate(
                &s.catalog,
                &s.plan,
                &s.bid["draft"],
                &s.rules,
                &a["materialDefault"],
            )?;
            Ok(json!({"bid":s.bid,"revision":revision(s)}))
        }
        "save_sync" => {
            let sync = obj(&a["sync"]);
            s.save(&s.plan, &s.bid, &sync)?;
            s.sync = sync;
            Ok(s.sync.clone())
        }
        "export_files" => storage::export(s, a),
        _ => Err("不支持的课程命令".into()),
    }
}
