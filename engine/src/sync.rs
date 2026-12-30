//! Three-way merge of a local draft, its original portal state and a fresh read.
use crate::{
    domain::*,
    receipt,
    storage::{self, Sheet},
};
use regex::Regex;
use serde_json::{Value, json};
use std::{
    collections::{BTreeSet, HashMap},
    path::Path,
    sync::LazyLock,
};
fn compact(v: &Value) -> String {
    clean(&string(v)).replace('（', "(").replace('）', ")")
}
fn code(r: &Value) -> String {
    match text(&r["kcdm"]) {
        "" | "unknown" => format!("name:{}", compact(&r["course_name"])),
        s => s.to_owned(),
    }
}
fn identity(r: &Value) -> String {
    static TEACHER: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"任课教师[:：]\s*([^\s,，;；。]+)").unwrap());
    let mut teacher = text(&r["teacher"]).to_string();
    if teacher.is_empty()
        && let Some(m) = TEACHER.captures(text(&r["notes"]))
    {
        teacher = m[1].into()
    }
    [
        compact(&json!(code(r))),
        compact(&r["course_name"]),
        compact(&json!(teacher)),
        compact(&r["time_info"]),
        compact(&r["hours"]),
        compact(&r["credit"]),
    ]
    .join("|")
}
fn key(r: &Value) -> String {
    format!("{}|{}", identity(r), compact(&r["notes"]))
}
fn term(v: &Value) -> String {
    compact(v)
        .replace(['-', '–', '—', '－', '·', '第'], "")
        .replacen("学年0", "学年", 1)
        .replacen('一', "1", 1)
        .replacen('二', "2", 1)
        .replacen('三', "3", 1)
}
pub fn normalized(data: &Value) -> Value {
    static TERM: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new("([0-9]{4})[-–—－]([0-9]{4})学年·?第?0?([一二三123])学期").unwrap()
    });
    let mut out = data.clone();
    for field in
        std::iter::once(&data["term"]).chain(list(&data["courses"]).iter().map(|r| &r["plan"]))
    {
        if let Some(m) = TERM.captures(&compact(field)) {
            let part = match &m[3] {
                "1" => "一",
                "2" => "二",
                "3" => "三",
                x => x,
            };
            out["term"] = json!(format!("{}–{} 学年 · 第{}学期", &m[1], &m[2], part));
            break;
        }
    }
    out
}
pub fn compatible(old: &Value, data: &Value, rules: &Value) -> bool {
    let prior = &old["selection"]["rules"];
    if !prior["round"].is_null() && !rules["round"].is_null() && prior["round"] != rules["round"] {
        return false;
    }
    let label = |d: &Value, r: &Value| {
        term(if text(&d["term"]).is_empty() {
            &r["term"]
        } else {
            &d["term"]
        })
    };
    let a = label(&old["data"], prior);
    let b = label(data, rules);
    if !a.is_empty() && !b.is_empty() {
        return a == b;
    }
    let sorted = |d: &Value| {
        let mut keys = list(&d["courses"]).iter().map(key).collect::<Vec<_>>();
        keys.sort();
        keys
    };
    sorted(&old["data"]) == sorted(data)
}
struct Group {
    code: String,
    g: String,
    name: String,
    ids: Vec<usize>,
}
fn groups(rows: &[Value]) -> Vec<Group> {
    let mut groups: Vec<Group> = vec![];
    let mut idx = HashMap::new();
    for (i, r) in rows.iter().enumerate() {
        let k = code(r);
        let pos = *idx.entry(k.clone()).or_insert_with(|| {
            groups.push(Group {
                code: k,
                g: groups.len().to_string(),
                name: string(&r["course_name"]),
                ids: vec![],
            });
            groups.len() - 1
        });
        groups[pos].ids.push(i);
    }
    groups
}
fn state(rows: &[Value], g: &Group, s: &Value, original: bool) -> Vec<(String, String, String)> {
    g.ids
        .iter()
        .filter_map(|&i| {
            let r = &s["rules"]["original"][i];
            if original {
                yes(&r[1]).then(|| (key(&rows[i]), string(&r[2]), string(&r[3])))
            } else {
                has(&s["selected_orders"], i).then(|| {
                    (
                        key(&rows[i]),
                        string(&s["draft"]["scores"][&g.g]),
                        string(&s["draft"]["materials"][&g.g]),
                    )
                })
            }
        })
        .collect()
}
fn rematch(src: &Value, rows: &[Value], ids: &[usize]) -> Option<usize> {
    let id = identity(src);
    let mut valid = ids
        .iter()
        .copied()
        .filter(|&i| identity(&rows[i]) == id)
        .collect::<Vec<_>>();
    if valid.len() != 1 {
        let k = key(src);
        valid.retain(|&i| key(&rows[i]) == k)
    }
    if valid.len() == 1 { valid.pop() } else { None }
}
pub fn reconcile(old: &Value, data: &Value, edit: &Value) -> Result {
    let rules = &edit["rules"];
    let mut draft = edit["draft"].clone();
    let mut tips = vec![];
    let mut restored = 0;
    let mut chosen = json_ids(&edit["selected"])?
        .into_iter()
        .collect::<BTreeSet<_>>();
    if old.is_null() {
        return Ok(
            json!({"draft":draft,"selected":edit["selected"],"tips":[],"restored":0,"week":1}),
        );
    }
    let prev = &old["selection"];
    let before = list(&old["data"]["courses"]);
    let after = list(&data["courses"]);
    let base = json!({"selected_orders":edit["selected"],"draft":edit["draft"]});
    let all = groups(after)
        .into_iter()
        .map(|g| (g.code.clone(), g))
        .collect::<HashMap<_, _>>();
    let live = yes(&rules["live"]);
    let was_live = yes(&prev["rules"]["live"]);
    for g in groups(before) {
        let local = state(before, &g, prev, false);
        let orig = state(before, &g, prev, true);
        let prior = g
            .ids
            .iter()
            .copied()
            .filter(|&i| has(&prev["selected_orders"], i))
            .collect::<Vec<_>>();
        let score = text(&prev["draft"]["scores"][&g.g]);
        let book = text(&prev["draft"]["materials"][&g.g]);
        let teachers = prior
            .iter()
            .map(|&i| match text(&before[i]["teacher"]) {
                "" => "教师待定",
                n => n,
            })
            .collect::<Vec<_>>()
            .join("、");
        let mut prefix = g.name.clone();
        if !teachers.is_empty() {
            prefix += &format!(" · {teachers}")
        }
        if !score.is_empty() {
            prefix += &format!(" · {score} 分")
        }
        let mut note = |reason: &str| tips.push(format!("{prefix}，{reason}"));
        let Some(next) = all
            .get(&g.code)
            .filter(|n| compact(&json!(n.name)) == compact(&json!(g.name)))
        else {
            if !prior.is_empty() && local != orig {
                note("本轮未找到这门课，原预选仍保留。")
            }
            continue;
        };
        let curr = state(after, next, &base, false);
        let n = &next.g;
        if next.ids.iter().any(|&i| has(&rules["locked"], i)) {
            if !local.is_empty() && local != orig && local != curr {
                note("教务已锁定班级，已保留学校的安排。")
            }
            continue;
        }
        if live && was_live && local == orig {
            if orig != curr {
                note("官网记录已更新，已采用本次读取的记录。")
            }
            if local.is_empty() && curr.is_empty() && !score.is_empty() {
                draft["scores"][n] = json!(score)
            }
            continue;
        }
        if !was_live && local.is_empty() {
            continue;
        }
        if curr == local {
            if !local.is_empty() {
                restored += 1
            }
            continue;
        }
        if live && ((!curr.is_empty() && !was_live) || (was_live && orig != curr)) {
            note("官网和本机记录均有变化，已采用官网记录，请核对。");
            continue;
        }
        if prior.len() > 1 {
            note("原方案有多个教学班，请重新选择。");
            continue;
        }
        let to = prior
            .first()
            .and_then(|&i| rematch(&before[i], after, &next.ids));
        if !prior.is_empty() && to.is_none_or(|i| has(&rules["disabled"], i)) {
            note("教师、时间或班级状态变化，请重新选班。");
            continue;
        }
        for id in &next.ids {
            chosen.remove(id);
        }
        for k in ["scores", "materials"] {
            remove(&mut draft[k], n)
        }
        if let Some(i) = to {
            chosen.insert(i);
        }
        if !score.is_empty() {
            draft["scores"][n] = json!(score)
        }
        let opts = &rules["materials"][to.map(|i| i.to_string()).unwrap_or_default()];
        if !book.is_empty() && (!live || to.is_none() || list(opts).iter().any(|b| b == book)) {
            draft["materials"][n] = json!(book)
        } else if !book.is_empty() && opts.is_array() {
            draft["materials"][n] = json!("");
            note("教材获取方式变化，请重新选择。")
        } else if prev["draft"]["materials"][&g.g] == "" && to.is_some() {
            draft["materials"][n] = json!("")
        }
        restored += 1;
    }
    Ok(
        json!({"draft":draft,"selected":chosen,"tips":tips,"restored":restored,"week":number(&prev["current_week"]).max(1)}),
    )
}
pub fn latest(
    root: &Path,
    idx: &mut Value,
    result: &Value,
    default: &Value,
) -> Result<(Sheet, bool)> {
    let mut data = normalized(&result["data"]);
    let edit = result["edit"].is_object();
    let mut current = if edit {
        result["edit"].clone()
    } else {
        json!({"rules":{"preview":true},"draft":{"scores":{},"materials":{}},"selected":[]})
    };
    let source = if edit { "教务投分" } else { "教务预览" };
    if !text(&data["term"]).is_empty() {
        current["rules"]["term"] = data["term"].clone()
    } else if current["rules"]["term"].is_null() {
        current["rules"]["term"] = json!("")
    }
    let rules = &current["rules"];
    let mut old = Value::Null;
    let mut entry = Value::Null;
    let mut candidates = list(&idx["entries"])
        .iter()
        .filter(|e| matches!(text(&e["source"]), "教务投分" | "教务预览"))
        .collect::<Vec<_>>();
    candidates.sort_by_key(|e| e["id"] != result["resumeId"]);
    for e in candidates {
        if !text(&e["term"]).is_empty()
            && !text(&data["term"]).is_empty()
            && term(&e["term"]) != term(&data["term"])
        {
            continue;
        }
        let snapshot = storage::snapshot(root, text(&e["id"]), idx)?;
        if compatible(&snapshot, &data, rules) {
            old = snapshot;
            entry = e.clone();
            break;
        }
    }
    if !old.is_null() {
        let prev = list(&old["data"]["courses"]);
        let mut by_key = HashMap::new();
        for r in prev {
            by_key
                .entry(key(r))
                .and_modify(|v| *v = None)
                .or_insert(Some(r));
        }
        let rows = data["courses"].as_array_mut().ok_or("课程格式错误")?;
        for row in rows.iter_mut() {
            if let Some(Some(r)) = by_key.get(&key(row)) {
                for field in ["textbook", "syllabus", "plan"] {
                    if text(&row[field]).is_empty() && !text(&r[field]).is_empty() {
                        row[field] = r[field].clone()
                    }
                }
            }
        }
        let unchanged = entry["source"] == source
            && old["selection"]["rules"] == *rules
            && prev.len() == rows.len()
            && prev.iter().zip(rows).all(|(r, n)| {
                key(r) == key(n)
                    && [
                        "max_students",
                        "course_type",
                        "status",
                        "textbook",
                        "syllabus",
                        "plan",
                    ]
                    .iter()
                    .all(|&k| string(&r[k]) == string(&n[k]))
            });
        if unchanged {
            let mut s = storage::open(root, idx, text(&entry["id"]), default, true)?;
            let count = list(&s.plan["selected"])
                .iter()
                .filter(|id| !has(&rules["locked"], number(id)))
                .count();
            let sync = receipt::reconcile(
                &merge(s.sync.clone(), json!({"refreshed":now(),"restored":count})),
                rules,
            );
            s.save(&s.plan, &s.bid, &sync)?;
            s.sync = sync;
            return Ok((s, true));
        }
    }
    let migrated = reconcile(&old, &data, &current)?;
    let mut sync = json!({"refreshed":now(),"tips":migrated["tips"],"restored":migrated["restored"],"previous":entry["id"]});
    let last = &old["selection"]["sync"];
    if last["receipt"].is_object() && edit {
        sync["receipt"] = last["receipt"].clone();
        if let Some(value) = last.get("attempt") {
            sync["attempt"] = value.clone()
        }
        sync = receipt::reconcile(&sync, rules)
    } else if last["attempt"].is_number()
        && list(&sync["tips"]).is_empty()
        && number(&migrated["restored"]) > 0
    {
        sync["tips"] = json!(["之前发起过提交，请核对本轮教务记录，避免重复提交。"])
    }
    let saved = json!({"current_week":migrated["week"],"selected_orders":migrated["selected"],"draft":migrated["draft"],"rules":rules,"sync":sync});
    Ok((
        storage::create(root, idx, &data, &saved, &json!(source), default)?,
        false,
    ))
}
