use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

#[derive(Default, Debug, Clone, Deserialize, Serialize)]
#[serde(default)]
pub struct Course {
    pub kcdm: String,
    pub course_name: String,
    pub course_type: String,
    pub teacher: String,
    pub hours: String,
    pub credit: String,
    pub time_info: String,
    pub classroom: String,
    pub max_students: String,
    pub notes: String,
    pub status: String,
    pub textbook: String,
    pub syllabus: String,
    pub plan: String,
}
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Meeting {
    pub from: u8,
    pub to: u8,
    pub day: u8,
    pub start: u8,
    pub end: u8,
    pub parity: String,
    pub room: String,
    #[serde(skip)]
    pub weeks: u64,
}
static TIME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"([0-9]{1,2})\s*[-~至—－]\s*([0-9]{1,2})\s*周?\s*(?:星期|周)([1-7一二三四五六日天])\s*[:：]\s*([0-9]{1,2})(?:\s*[-~至—－]\s*([0-9]{1,2}))?\s*节(?:\s*[(（]\s*([单双])周?\s*[)）])?"
).unwrap()
});
static TEACHER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"任课教师[:：]\s*([^\s,，;；。]+)").unwrap());
static TERM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(\d{4})\s*[-—－]\s*(\d{4})\s*学年\s*第?0?([1-3一二三])\s*学期").unwrap()
});
static BOOK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([0-9Xx-]{10,17})\s+(.+?)\s+(\S*(?:出版社|杂志社|报社)\S*)\s+(.+?)\s+(\S*版)\s+(\d{4}.*)$")
        .unwrap()
});

pub fn parse_time(info: &str) -> Vec<Meeting> {
    let caps = TIME.captures_iter(info).collect::<Vec<_>>();
    let mut out = vec![];
    for (i, c) in caps.iter().enumerate() {
        let from = c[1].parse::<u8>().unwrap();
        let to = c[2].parse::<u8>().unwrap();
        let day = match &c[3] {
            "一" => 1,
            "二" => 2,
            "三" => 3,
            "四" => 4,
            "五" => 5,
            "六" => 6,
            "日" | "天" => 7,
            d => d.parse().unwrap(),
        };
        let start = c[4].parse::<u8>().unwrap();
        let end = c.get(5).map_or(start, |p| p.as_str().parse().unwrap());
        if from < 1 || from > to || to > 64 || start == 0 || end < start || end > 24 {
            continue;
        }
        let parity = c.get(6).map_or("", |p| p.as_str());
        let room = info[c.get(0).unwrap().end()
            ..caps
                .get(i + 1)
                .map_or(info.len(), |n| n.get(0).unwrap().start())]
            .trim_matches(|c: char| c.is_whitespace() || "，,;；".contains(c))
            .to_string();
        let weeks = (from..=to)
            .filter(|w| match parity {
                "单" => w % 2 == 1,
                "双" => w % 2 == 0,
                _ => true,
            })
            .fold(0u64, |bits, w| bits | (1u64 << (w - 1)));
        if weeks != 0 {
            out.push(Meeting {
                from,
                to,
                day,
                start,
                end,
                parity: parity.to_string(),
                room,
                weeks,
            })
        }
    }
    out
}

pub fn books(text: &str) -> Vec<Value> {
    text.lines().filter_map(|l|{
        let l=l.trim();
        if l.is_empty() || (l.to_uppercase().starts_with("ISBN") && l.contains("教材名称")) || matches!(l,"(页面无内容)"|"无"|"暂无教材"|"未提供") || l.starts_with("(获取失败"){return None}
        Some(if let Some(m)=BOOK.captures(l) {
            json!({"isbn":&m[1],"name":&m[2],"publisher":&m[3],"author":&m[4],"edition":&m[5],"date":&m[6]})
        }else{json!({"name":l})})
    }).collect()
}

#[derive(Serialize)]
pub struct Group {
    pub ids: Vec<usize>,
}
pub struct Catalog {
    pub time: String,
    pub term: String,
    pub rows: Vec<Course>,
    pub meetings: Vec<Vec<Meeting>>,
    pub groups: Vec<Group>,
    pub group_of: Vec<usize>,
    pub max_week: u8,
    pub periods: u8,
}
// DOM extraction can insert spaces around line breaks that older JSON omitted.
fn same_text(current: &str, saved: &Value) -> bool {
    saved.as_str().is_some_and(|old| {
        current == old
            || current
                .chars()
                .filter(|c| !c.is_whitespace())
                .eq(old.chars().filter(|c| !c.is_whitespace()))
    })
}
fn field(v: &Value) -> String {
    match v {
        Value::String(s) => s.trim().to_owned(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}
fn flat_course(v: &Value) -> Result<Course, String> {
    let mut object = v.as_object().ok_or("课程记录格式有误")?.clone();
    for value in object.values_mut() {
        if !value.is_string() {
            *value = Value::String(field(value))
        }
    }
    let mut row: Course =
        serde_json::from_value(Value::Object(object)).map_err(|_| "无法解析课程字段")?;
    row.course_name = row.course_name.trim().to_string();
    if row.course_name.is_empty() {
        return Err("课程名称为空，请选择课程列表 JSON".into());
    }
    if row.teacher.trim().is_empty()
        && let Some(c) = TEACHER.captures(&row.notes)
    {
        row.teacher = c[1].to_string()
    }
    Ok(row)
}
impl Catalog {
    pub fn new(data: &Value) -> Result<Self, String> {
        let courses = data["courses"]
            .as_array()
            .or_else(|| data.as_array())
            .ok_or("缺少 courses 列表，请选择 courses_flat.json 或 courses_merged.json")?;
        let mut rows = vec![];
        for item in courses {
            if let Some(teachers) = item["teachers"].as_array() {
                let mut base = item.clone();
                base.as_object_mut().unwrap().remove("teachers");
                for teacher in teachers {
                    let mut merged = base.clone();
                    for (k, v) in teacher.as_object().ok_or("教师字段有误")? {
                        merged[k] = v.clone()
                    }
                    rows.push(flat_course(&merged)?);
                }
            } else {
                rows.push(flat_course(item)?);
            }
        }
        if rows.is_empty() || rows.len() > 10000 {
            return Err("课程数据为空或超出 10000 条".into());
        }
        let mut groups: Vec<Group> = vec![];
        let mut index = HashMap::new();
        let mut group_of = vec![];
        let mut meetings = vec![];
        let (mut max_week, mut periods) = (1, 11);
        let mut term = field(&data["term"]);
        for (id, row) in rows.iter_mut().enumerate() {
            let key = if matches!(row.kcdm.as_str(), "" | "unknown") {
                format!("name:{}", row.course_name)
            } else {
                row.kcdm.clone()
            };
            let g = *index.entry(key).or_insert_with(|| {
                groups.push(Group { ids: vec![] });
                groups.len() - 1
            });
            group_of.push(g);
            groups[g].ids.push(id);
            if term.is_empty()
                && let Some(m) = TERM.captures(&row.plan)
            {
                term = format!(
                    "{}–{} 学年 · 第{}学期",
                    &m[1],
                    &m[2],
                    match &m[3] {
                        "1" => "一",
                        "2" => "二",
                        "3" => "三",
                        s => s,
                    }
                );
            }
            let mut slots = parse_time(&row.time_info);
            for m in &mut slots {
                max_week = max_week.max(m.to);
                periods = periods.max(m.end);
                if m.room.is_empty() {
                    m.room = row.classroom.clone()
                }
            }
            if let Some(slot) = slots.first() {
                row.classroom = slot.room.clone()
            }
            meetings.push(slots);
        }
        Ok(Self {
            time: field(&data["scrape_time"]),
            term,
            rows,
            meetings,
            groups,
            group_of,
            max_week,
            periods,
        })
    }
    // The renderer only gets the heavy syllabus and teaching plan on demand.
    pub fn summary(&self) -> Value {
        let rows=self.rows.iter().enumerate().map(|(id,r)|json!({
            "id":id,"group":self.group_of[id],"name":r.course_name,"type":r.course_type,
            "code":r.kcdm,"teacher":r.teacher,"credit":r.credit,"hours":r.hours,
            "capacity":r.max_students,"notes":r.notes,"status":r.status,"rawTime":r.time_info,
            "meetings":self.meetings[id],"books":books(&r.textbook)
        })).collect::<Vec<_>>();
        json!({"rows":rows,"groups":self.groups,"maxWeek":self.max_week,"periods":self.periods,"time":self.time,"term":self.term})
    }
    pub fn restore(&self, saved: &Value) -> Vec<usize> {
        let mut ids = vec![];
        let old = saved["selected_orders"].as_array();
        if let Some(details) = saved["selected_courses"]
            .as_array()
            .filter(|a| !a.is_empty())
        {
            // Rematch by identity when a later capture has different row ordering.
            for (i, d) in details.iter().enumerate() {
                let original = old
                    .and_then(|a| a.get(i))
                    .and_then(Value::as_u64)
                    .map(|x| x as usize);
                let matches = |r: &Course| {
                    same_text(&r.course_name, &d["course_name"])
                        && same_text(&r.time_info, &d["time_info"])
                        && (same_text(&r.teacher, &d["teacher"])
                            || (!r.teacher.is_empty()
                                && d["teacher"]
                                    .as_str()
                                    .is_some_and(|s| s.starts_with(&format!("{}。", r.teacher)))))
                };
                let best = original
                    .filter(|n| self.rows.get(*n).is_some_and(matches))
                    .or_else(|| self.rows.iter().position(matches));
                if let Some(n) = best {
                    ids.push(n)
                }
            }
        } else if let Some(old) = old {
            ids.extend(
                old.iter()
                    .filter_map(Value::as_u64)
                    .map(|n| n as usize)
                    .filter(|&n| n < self.rows.len()),
            )
        }
        ids
    }
    pub fn plan(&self, mut selected: Vec<usize>, week: u8) -> Result<Value, String> {
        if selected.iter().any(|&n| n >= self.rows.len()) {
            return Err("课程编号不存在".into());
        }
        selected.sort_unstable();
        selected.dedup();
        let week = week.clamp(1, self.max_week);
        let mut credits = 0.;
        let mut groups = HashSet::new();
        let mut pending = vec![];
        let mut slots = vec![];
        let mut weekly = vec![0u32; self.max_week as usize];
        for &id in &selected {
            if groups.insert(self.group_of[id]) {
                credits += self.rows[id]
                    .credit
                    .parse::<f64>()
                    .ok()
                    .filter(|x| x.is_finite())
                    .unwrap_or(0.);
            }
            if self.meetings[id].is_empty() {
                pending.push(id)
            }
            for (idx, m) in self.meetings[id].iter().enumerate() {
                slots.push((id, idx, m));
                let mut active = m.weeks;
                while active != 0 {
                    weekly[active.trailing_zeros() as usize] += (m.end - m.start + 1) as u32;
                    active &= active - 1;
                }
            }
        }
        slots.sort_by_key(|(id, _, m)| (m.day, m.start, m.end, *id));
        let mut conflicts = vec![];
        let mut visible: Vec<Value> = vec![];
        // Sweep by weekday and period. A single bitwise AND includes odd/even rules.
        for (i, &(a, idx, x)) in slots.iter().enumerate() {
            for &(b, _, y) in &slots[i + 1..] {
                if y.day != x.day || y.start > x.end {
                    break;
                }
                let shared = x.weeks & y.weeks;
                if a == b || shared == 0 {
                    continue;
                }
                if conflicts.len() >= 10000 {
                    return Err("重叠时间超过 10000 处，请分批排课".into());
                }
                let weeks = (1..=self.max_week)
                    .filter(|w| shared & (1u64 << (w - 1)) != 0)
                    .collect::<Vec<_>>();
                conflicts.push(json!({"a":a,"b":b,"day":x.day,"start":y.start,"end":x.end.min(y.end),"weeks":weeks}))
            }
            if x.weeks & (1u64 << (week - 1)) == 0 {
                continue;
            }
            let item = json!({"id":a,"index":idx});
            if let Some(last) = visible.last_mut()
                && last["day"] == x.day
                && last["end"].as_u64().unwrap() >= x.start as u64
            {
                last["items"].as_array_mut().unwrap().push(item);
                if last["end"].as_u64().unwrap() < x.end as u64 {
                    last["end"] = json!(x.end)
                }
            } else {
                visible.push(json!({"day":x.day,"start":x.start,"end":x.end,"items":[item]}))
            }
        }
        Ok(
            json!({"week":week,"selected":selected,"count":groups.len(),"credits":(credits*100.0).round()/100.0,
            "pending":pending,"conflicts":conflicts,"visible":visible,"weekly":weekly}),
        )
    }
}
