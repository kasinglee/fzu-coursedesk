use crate::model::Catalog;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Rules {
    materials: HashMap<usize, Vec<String>>,
    material_default: String,
    // None means the live page did not supply the corresponding cap.
    caps: [Option<u32>; 2],
    totals: [Option<u32>; 2],
    limits: HashMap<usize, usize>,
    locked: HashSet<usize>,
    disabled: HashSet<usize>,
    free: HashSet<usize>,
    pools: HashMap<usize, usize>,
    live: bool,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
struct Draft {
    materials: HashMap<usize, String>,
    caps: [Option<u32>; 2],
    scores: HashMap<usize, String>,
    pools: HashMap<usize, usize>,
}
fn no_rules(v: &Value) -> Value {
    if v.is_null() { json!({}) } else { v.clone() }
}

impl Catalog {
    // Show a conflicting class before a switch. The section being replaced
    // belongs to the same course and does not block the candidate.
    fn candidate_warnings(&self, selected: &HashSet<usize>) -> Vec<Value> {
        let mut busy = vec![Vec::new(); 8 * 25];
        let index = |day: u8, period: u8| day as usize * 25 + period as usize;
        for (id, meetings) in self.meetings.iter().enumerate() {
            if selected.contains(&id) {
                for t in meetings {
                    for period in t.start..=t.end {
                        busy[index(t.day, period)].push((id, t.weeks));
                    }
                }
            }
        }
        self.meetings.iter().enumerate().map(|(id,meetings)|{
            if !selected.contains(&id){
                for t in meetings{
                    for period in t.start..=t.end{
                        for &(other,weeks) in &busy[index(t.day,period)]{
                            let overlap=t.weeks & weeks;
                            if overlap!=0 && self.group_of[id]!=self.group_of[other] {
                                return json!({"other":other,"week":overlap.trailing_zeros()+1,"day":t.day,"period":period})
                            }
                        }
                    }
                }
            }
            Value::Null
        }).collect()
    }
    pub fn bid(&self, ids: Vec<usize>, draft: &Value, rules: &Value) -> Result<Value, String> {
        let plan = self.plan(ids.clone(), 1)?;
        self.bid_for_plan(ids, draft, rules, &plan)
    }
    pub fn bid_for_plan(
        &self,
        ids: Vec<usize>,
        draft: &Value,
        rules: &Value,
        plan: &Value,
    ) -> Result<Value, String> {
        let rules =
            serde_json::from_value::<Rules>(no_rules(rules)).map_err(|_| "教务规则格式不正确")?;
        let mut draft =
            serde_json::from_value::<Draft>(no_rules(draft)).map_err(|_| "分数或额度格式不正确")?;
        let valid = |group: &usize| *group < self.groups.len();
        if draft.scores.iter().any(|(g, x)| !valid(g) || x.len() > 14)
            || draft.pools.iter().any(|(g, p)| !valid(g) || *p > 1)
            || rules.pools.iter().any(|(g, p)| !valid(g) || *p > 1)
            || draft.caps.iter().flatten().any(|&n| n > 99999)
        {
            return Err("投分设置无效".into());
        }
        let selected = ids.iter().copied().collect::<HashSet<_>>();
        let mut estimated = [0u32; 2];
        let mut used = [0u64; 2];
        let mut entries = vec![];
        let mut errors = vec![];
        let mut picks = vec![];
        for (g, group) in self.groups.iter().enumerate() {
            let c = &self.rows[group.ids[0]];
            let pool = rules
                .pools
                .get(&g)
                .or_else(|| draft.pools.get(&g))
                .copied()
                .unwrap_or_else(|| {
                    usize::from(!c.course_type.contains("必修") && !c.course_type.contains("必选"))
                });
            let chosen = group
                .ids
                .iter()
                .copied()
                .filter(|i| selected.contains(i))
                .collect::<Vec<_>>();
            let locked = group.ids.iter().any(|i| rules.locked.contains(i));
            let available = group.ids.iter().any(|i| !rules.disabled.contains(i));
            let required = pool == 0 && available;
            let free = locked
                || (!rules.live && pool == 0 && group.ids.len() == 1)
                || chosen.first().is_some_and(|i| rules.free.contains(i));
            if available && !locked {
                estimated[pool] += 20
            }
            let mut message = "";
            let mut score = None;
            if group
                .ids
                .iter()
                .any(|i| rules.locked.contains(i) && !selected.contains(i))
            {
                message = "教务已锁定该班，不能移除"
            } else if chosen.len() > 1 {
                message = "同一课程只能提交一个教学班"
            } else if chosen.is_empty() {
                if required {
                    message = "必修课尚未选班"
                }
            } else if rules.disabled.contains(&chosen[0]) && !rules.locked.contains(&chosen[0]) {
                message = "该班目前不可投分"
            } else if !free {
                // Only one eligible class is selected here. Preserve every
                // existing non-empty score, including manually edited values.
                if required && draft.scores.get(&g).is_none_or(String::is_empty) {
                    draft.scores.insert(g, "1".to_string());
                }
                let raw = draft.scores.get(&g).map(String::as_str).unwrap_or("");
                if raw.is_empty() {
                    message = "待投分"
                } else if let Some(n) = raw
                    .parse::<u32>()
                    .ok()
                    .filter(|n| *n > 0 && *n <= 99999 && raw.bytes().all(|b| b.is_ascii_digit()))
                {
                    score = Some(n);
                    used[pool] += n as u64;
                    if rules
                        .limits
                        .get(&chosen[0])
                        .is_some_and(|&limit| n.to_string().len() > limit)
                    {
                        message = "分数超出官网输入位数"
                    }
                } else {
                    message = "请输入正整数"
                }
            }
            // A missing entry follows the device. Explicit choices, including
            // "clear", stay in the draft. Never infer a supplier by index.
            let options = chosen.first().and_then(|id| rules.materials.get(id));
            let defaulted = chosen.len() == 1
                && !locked
                && !rules.disabled.contains(&chosen[0])
                && !draft.materials.contains_key(&g)
                && !rules.material_default.is_empty()
                && options.is_some_and(|list| list.contains(&rules.material_default));
            let material = if defaulted {
                Some(&rules.material_default)
            } else {
                draft.materials.get(&g).filter(|value| {
                    !value.is_empty() && options.is_some_and(|list| list.contains(value))
                })
            };
            if message.is_empty() && !locked && options.is_some() && material.is_none() {
                message = "请选择教材获取方式";
            }
            if !message.is_empty() {
                errors.push(json!({"group":g,"message":message}))
            }
            if chosen.len() == 1 && !locked {
                picks.push(
                    json!({"id":chosen[0],"material":material,"score":score,"pool":pool,"group":g}),
                )
            }
            entries.push(json!({"pool":pool,"chosen":chosen,"free":free,"locked":locked,"available":available,"issue":message,"score":score,"material":material,"materialDefaulted":defaulted}))
        }
        let pools=(0..2).map(|i|{
      let cap=rules.caps[i].or(draft.caps[i]).unwrap_or(estimated[i]);
      let total=rules.totals[i].unwrap_or(cap);
      let remaining=cap as i64-used[i] as i64;
      let label=if i==0{"必修"}else{"选修"};
      if remaining<0{errors.push(json!({"message":format!("{}超出 {} 分",label,-remaining)}))}
      for p in &picks{
         if p["pool"]==i && p["score"].as_u64().is_some_and(|n|n > u64::from(total)){
           let g=p["group"].as_u64().unwrap() as usize;
           let msg = format!("单门投分不能超过{label}总分 {total} 分");
           entries[g]["issue"]=json!(msg);
           errors.push(json!({"group":g,"message":msg}));
         }
      }
      json!({"cap":cap,"total":total,"used":used[i],"remaining":remaining,"source":if rules.caps[i].is_some(){"官网"}else if draft.caps[i].is_some(){"手动"}else{"估算"}})
    }).collect::<Vec<_>>();
        if picks.is_empty() {
            errors.push(json!({"message":"没有可提交的选课"}))
        }
        if plan["conflicts"].as_array().is_some_and(|v| !v.is_empty()) {
            errors.push(json!({"message":"请先处理上课时间冲突"}))
        }
        Ok(
            json!({"materialDefault":rules.material_default,"warnings":self.candidate_warnings(&selected),"groups":entries,"pools":pools,"errors":errors,"picks":picks,"draft":draft,"pending":plan["pending"],"conflicts":plan["conflicts"]}),
        )
    }
}
