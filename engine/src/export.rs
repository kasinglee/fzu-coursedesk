use crate::model::{Catalog, Course};
use serde_json::{Value, json};
use std::fmt::Write;

fn escape(t: &str) -> String {
    t.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
fn csv(t: &str) -> String {
    let safe =
        if t.trim_start().starts_with(['=', '+', '-', '@']) || t.starts_with(['\t', '\r', '\n']) {
            "'"
        } else {
            ""
        };
    format!("\"{safe}{}\"", t.replace('"', "\"\""))
}
const HEAD: [&str; 14] = [
    "课程编号",
    "课程名称",
    "课程类型",
    "任课教师",
    "学时",
    "学分",
    "上课时间",
    "教室",
    "人数上限",
    "备注",
    "选课状态",
    "教材",
    "教学大纲",
    "授课计划",
];
fn fields(c: &Course) -> [&str; 14] {
    [
        &c.kcdm,
        &c.course_name,
        &c.course_type,
        &c.teacher,
        &c.hours,
        &c.credit,
        &c.time_info,
        &c.classroom,
        &c.max_students,
        &c.notes,
        &c.status,
        &c.textbook,
        &c.syllabus,
        &c.plan,
    ]
}

impl Catalog {
    pub fn export(&self, fmt: &str, ids: &[usize], week: u8, only: bool) -> Result<Value, String> {
        if ids.iter().any(|&i| i >= self.rows.len()) {
            return Err("课程编号无效".into());
        }
        let mut ids = ids.to_vec();
        ids.sort_unstable();
        ids.dedup();
        let all = (0..self.rows.len()).collect::<Vec<_>>();
        let indices = if only { &ids } else { &all };
        if indices.is_empty() {
            return Err("请先勾选课程".into());
        }
        let rows = indices.iter().map(|&i| &self.rows[i]).collect::<Vec<_>>();
        match fmt {
            "flat" => {
                return Ok(
                    json!({"term":self.term,"scrape_time":self.time,"total":rows.len(),"courses":rows}),
                );
            }
            "selection" => {
                return Ok(
                    json!({"current_week":week,"selected_orders":if only{(0..ids.len()).collect::<Vec<_>>()}else{ids.clone()},
                 "selected_courses":ids.iter().map(|&i|{let r=&self.rows[i];json!({"course_name":r.course_name,"teacher":r.teacher,
                 "credit":r.credit,"type":r.course_type,"time_info":r.time_info})}).collect::<Vec<_>>() }),
                );
            }
            "merged" => {
                let mut groups = vec![];
                for g in &self.groups {
                    let mut teachers = vec![];
                    let mut base = None;
                    for id in &g.ids {
                        if only && ids.binary_search(id).is_err() {
                            continue;
                        }
                        let c = &self.rows[*id];
                        base.get_or_insert(c);
                        teachers.push(json!({"teacher":c.teacher,"classroom":c.classroom,"time_info":c.time_info,"max_students":c.max_students,
                        "notes":c.notes,"status":c.status,"textbook":c.textbook,"plan":c.plan,"syllabus":c.syllabus}))
                    }
                    if let Some(c) = base {
                        groups.push(json!({"kcdm":c.kcdm,"course_name":c.course_name,"course_type":c.course_type,"hours":c.hours,"credit":c.credit,
                            "syllabus":c.syllabus,"teachers":teachers}))
                    }
                }
                return Ok(
                    json!({"term":self.term,"scrape_time":self.time,"total_courses":groups.len(),"total_records":rows.len(),"courses":groups}),
                );
            }
            _ => (),
        }
        let mut buf = String::new();
        match fmt {
            "csv" => {
                buf.push('\u{feff}');
                buf.push_str(&HEAD.join(","));
                buf.push_str("\r\n");
                for c in rows {
                    buf.push_str(&fields(c).map(csv).join(","));
                    buf.push_str("\r\n")
                }
            }
            "html" | "md" | "txt" => {
                if fmt == "html" {
                    buf.push_str("<!doctype html><html lang=zh-CN><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>福大课程资料</title><style>body{margin:3em auto;padding:0 1em;max-width:880px;font:15px/1.8 system-ui;color:#253146}article{border-bottom:1px solid #ccd4de;padding:1em 0;break-before:page}h2{color:#235bc4}dt{font-weight:600}dd{margin:0 0 .7em;white-space:pre-wrap;overflow-wrap:anywhere}</style><body><h1>福大课程资料</h1>")
                }
                for c in rows {
                    if fmt == "html" {
                        let _ = write!(
                            buf,
                            "<article><h2>{} · {}</h2><dl>",
                            escape(&c.course_name),
                            escape(&c.teacher)
                        );
                    } else if fmt == "md" {
                        let _ = writeln!(
                            buf,
                            "## {} · {}\n",
                            escape(&c.course_name),
                            escape(&c.teacher)
                        );
                    } else {
                        let _ = writeln!(buf, "{} · {}\n", c.course_name, c.teacher);
                    }
                    for (k, v) in HEAD.into_iter().zip(fields(c)) {
                        if v.is_empty() {
                            continue;
                        }
                        match fmt {
                            "html" => {
                                let _ = write!(buf, "<dt>{k}</dt><dd>{}</dd>", escape(v));
                            }
                            "md" => {
                                let _ = writeln!(
                                    buf,
                                    "**{k}**\n\n{}\n",
                                    escape(v).replace('\n', "  \n")
                                );
                            }
                            _ => {
                                let _ = writeln!(buf, "【{k}】\n{v}\n");
                            }
                        }
                    }
                    if fmt == "html" {
                        buf.push_str("</dl></article>")
                    } else {
                        buf.push_str("\n---\n\n")
                    }
                }
                if fmt == "html" {
                    buf.push_str("</body></html>")
                }
            }
            _ => return Err("未知导出格式".into()),
        }
        Ok(Value::String(buf))
    }
}
