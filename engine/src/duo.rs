//! Read-only two-person timetable. No changes to the live single-account catalog.
use crate::model::{Catalog, Meeting};
use serde::Serialize;
use serde_json::{Value, json};

#[derive(Serialize)]
struct Lesson {
    group: usize,
    name: String,
    teacher: String,
    code: String,
    notes: String,
    credit: String,
    meeting: Meeting,
    #[serde(skip)]
    match_key: Option<(String, String)>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Schedule {
    term: String,
    lessons: Vec<Lesson>,
    pending: Vec<String>,
    count: usize,
    week: u8,
    #[serde(skip)]
    periods: u8,
    #[serde(skip)]
    max_week: u8,
}

fn clean(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '（' => '(',
            '）' => ')',
            '，' | '、' | ';' | '；' => ',',
            _ => c,
        })
        .collect()
}
fn teacher_key(name: &str, teacher: &str) -> Option<(String, String)> {
    let normalized = clean(teacher);
    if matches!(
        normalized.as_str(),
        "" | "-"
            | "--"
            | "无"
            | "待定"
            | "未定"
            | "暂无"
            | "未知"
            | "任课教师待定"
            | "教师待定"
            | "待安排"
    ) {
        return None;
    }
    let mut people = normalized
        .split(',')
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>();
    people.sort_unstable();
    (!people.is_empty()).then(|| (clean(name), people.join(",")))
}
fn term_key(term: &str) -> String {
    term.chars()
        .filter(|c| !c.is_whitespace() && !"-—–－·.第".contains(*c))
        .map(|c| match c {
            '一' => '1',
            '二' => '2',
            '三' => '3',
            _ => c,
        })
        .collect()
}
impl Schedule {
    fn read(input: &Value) -> Result<Self, String> {
        if input.is_null() {
            return Ok(Self::default());
        }
        let catalog = Catalog::new(&input["data"])?;
        let selection = &input["selection"];
        let mut selected = catalog.restore(selection);
        selected.sort_unstable();
        selected.dedup();
        let mut schedule = Self {
            term: catalog.term.clone(),
            max_week: catalog.max_week,
            periods: catalog.periods,
            count: selected.len(),
            week: selection["current_week"].as_u64().unwrap_or(1).clamp(1, 64) as u8,
            ..Default::default()
        };
        for i in selected {
            let c = &catalog.rows[i];
            if catalog.meetings[i].is_empty() {
                schedule.pending.push(c.course_name.clone())
            }
            for m in &catalog.meetings[i] {
                schedule.lessons.push(Lesson {
                    group: catalog.group_of[i],
                    name: c.course_name.clone(),
                    teacher: c.teacher.clone(),
                    code: c.kcdm.clone(),
                    notes: c.notes.clone(),
                    credit: c.credit.clone(),
                    meeting: m.clone(),
                    match_key: teacher_key(&c.course_name, &c.teacher),
                });
            }
        }
        Ok(schedule)
    }
}

#[derive(Serialize)]
struct Card {
    day: u8,
    start: u8,
    end: u8,
    half: bool,
    // Indexes into each person's own lessons. Only a shared card has both sides.
    items: [Vec<usize>; 2],
}
fn extend(lane: &mut Vec<Card>, day: u8, period: u8, half: bool, left: &[usize], right: &[usize]) {
    if let Some(last) = lane.last_mut()
        && last.day == day
        && last.end + 1 == period
        && last.half == half
        && last.items[0] == left
        && last.items[1] == right
    {
        last.end = period;
    } else {
        lane.push(Card {
            day,
            start: period,
            end: period,
            half,
            items: [left.to_vec(), right.to_vec()],
        })
    }
}
#[derive(Default, Serialize)]
struct Week {
    cards: Vec<Card>,
    counts: [u16; 2],
    shared: u16,
    different: u16,
    conflicts: [u16; 2],
}

pub fn compare(sides: &Value) -> Result<Value, String> {
    let inputs = sides
        .as_array()
        .filter(|s| s.len() == 2)
        .ok_or("请选择左右账号")?;
    let pair = [Schedule::read(&inputs[0])?, Schedule::read(&inputs[1])?];
    let periods = pair[0].periods.max(pair[1].periods).max(11);
    let weeks = pair[0].max_week.max(pair[1].max_week).max(1);
    let different_terms = !pair[0].term.is_empty()
        && !pair[1].term.is_empty()
        && term_key(&pair[0].term) != term_key(&pair[1].term);
    let mut output = Vec::new();
    let mut entries = 0usize;
    for w in 0..weeks {
        let mut week = Week::default();
        let mut slots = vec![[Vec::new(), Vec::new()]; 7 * periods as usize];
        for (side, schedule) in pair.iter().enumerate() {
            for (index, lesson) in schedule.lessons.iter().enumerate() {
                let m = &lesson.meeting;
                if m.weeks & (1u64 << w) == 0 {
                    continue;
                }
                for p in m.start..=m.end {
                    entries += 1;
                    if entries > 250_000 {
                        return Err("课表安排数量过多，请缩小对比范围".into());
                    }
                    slots[(m.day - 1) as usize * periods as usize + (p - 1) as usize][side]
                        .push(index)
                }
            }
        }
        // Track both halves separately: a change of class on the right should
        // not split an otherwise continuous class on the left.
        let mut lanes = [Vec::new(), Vec::new(), Vec::new()];
        for (index, items) in slots.iter().enumerate() {
            let day = (index / periods as usize + 1) as u8;
            let p = (index % periods as usize + 1) as u8;
            for (side, ids) in items.iter().enumerate() {
                week.counts[side] += u16::from(!ids.is_empty());
                week.conflicts[side] += u16::from(ids.len() > 1);
            }
            let [left, right] = items;
            let both = !left.is_empty() && !right.is_empty();
            let shared = !different_terms
                && left.len() == 1
                && right.len() == 1
                && pair[0].lessons[left[0]]
                    .match_key
                    .as_ref()
                    .is_some_and(|key| pair[1].lessons[right[0]].match_key.as_ref() == Some(key));
            if shared {
                week.shared += 1;
                extend(&mut lanes[2], day, p, false, left, right);
            } else {
                week.different += u16::from(both);
                if !left.is_empty() {
                    extend(&mut lanes[0], day, p, both, left, &[])
                }
                if !right.is_empty() {
                    extend(&mut lanes[1], day, p, both, &[], right)
                }
            }
        }
        week.cards = lanes.into_iter().flatten().collect();
        week.cards
            .sort_by_key(|c| (c.day, c.start, c.items[0].is_empty()));
        output.push(week)
    }
    Ok(json!({"sides":pair,"periods":periods,"differentTerms":different_terms,"weeks":output}))
}
