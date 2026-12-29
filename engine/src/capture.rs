use regex::Regex;
use scraper::{ElementRef, Html, Selector};
use serde_json::{Value, json};
use std::sync::LazyLock;

static POP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)pop1\s*\(\s*['"]([^"']+)['"]"#).unwrap());
static CODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)[?&]kcdm=([\w-]+)").unwrap());

fn link(a: ElementRef) -> String {
    for source in ["href", "onclick"] {
        if let Some(attr) = a.attr(source) {
            if let Some(m) = POP.captures(attr) {
                return m[1].to_string();
            }
            if source == "href"
                && !attr.to_ascii_lowercase().starts_with("javascript:")
                && attr.contains(".aspx")
            {
                return attr.to_string();
            }
        }
    }
    String::new()
}
fn text(el: ElementRef) -> String {
    el.text()
        .flat_map(str::split_whitespace)
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn table(html: &str) -> Result<Value, String> {
    let doc = Html::parse_document(html);
    let editing = doc
        .select(&Selector::parse("table#ContentPlaceHolder1_DataList_kc").unwrap())
        .next()
        .is_some();
    let rows = Selector::parse(if editing {
        "table#ContentPlaceHolder1_DataList_kc tr"
    } else {
        "table#ContentPlaceHolder1_DataList_xxk tr"
    })
    .unwrap();
    let anchors = Selector::parse("a").unwrap();
    let mut result = vec![];
    for row in doc.select(&rows) {
        let cols: Vec<_> = row
            .child_elements()
            .filter(|c| c.value().name() == "td")
            .collect();
        let (name, kind, teacher, book, detail, time, capacity, notes) = if editing {
            (0, 6, 3, 2, 4, 7, 8, 9)
        } else {
            (2, 5, 6, 4, 7, 10, 11, 12)
        };
        if cols.len() <= notes || text(cols[name]).is_empty() {
            continue;
        }
        let (hours, credit) = if editing {
            let Some((h, c)) = text(cols[5])
                .split_once('/')
                .map(|(h, c)| (h.trim().to_string(), c.trim().to_string()))
            else {
                continue;
            };
            (h, c)
        } else {
            (text(cols[8]), text(cols[9]))
        };
        if row.attr("onmouseover").is_none() && !credit.chars().any(|c| c.is_ascii_digit()) {
            continue;
        }
        let textbook = cols[book]
            .select(&anchors)
            .next()
            .map(link)
            .unwrap_or_default();
        let (mut syllabus, mut plan) = (String::new(), String::new());
        for a in cols[detail].select(&anchors) {
            let label = text(a);
            if label.contains("大纲") {
                syllabus = link(a)
            }
            if label.contains("计划") {
                plan = link(a)
            }
        }
        let code = [&textbook, &syllabus, &plan]
            .iter()
            .find_map(|s| CODE.captures(s).map(|m| m[1].to_string()))
            .unwrap_or_default();
        result.push(json!({"kcdm":code,"course_name":text(cols[name]),"course_type":text(cols[kind]),"teacher":text(cols[teacher]),
            "hours":hours,"credit":credit,"time_info":text(cols[time]),"max_students":text(cols[capacity]),
            "status":text(cols[1]),"notes":text(cols[notes]),"links":{"textbook":textbook,"syllabus":syllabus,"plan":plan}}));
    }
    if result.is_empty() {
        return Err("没有找到课程，请在教务窗口打开「学期选课」，等列表显示后再读取。".into());
    }
    Ok(Value::Array(result))
}

// Extract readable text only. Scripts, hidden inputs, styles and URLs never reach the viewer.
pub fn detail(html: &str) -> Result<Value, String> {
    let doc = Html::parse_document(html);
    if doc
        .select(&Selector::parse("input[type=password]").unwrap())
        .next()
        .is_some()
    {
        return Err("登录已过期，请重新登录教务系统".into());
    }
    let body = doc
        .select(&Selector::parse("body").unwrap())
        .next()
        .ok_or("页面为空")?;
    let mut out = String::new();
    for node in body.descendants() {
        if node.ancestors().filter_map(ElementRef::wrap).any(|a| {
            matches!(
                a.value().name(),
                "script" | "style" | "noscript" | "template" | "svg" | "head" | "iframe"
            ) || a.attr("hidden").is_some()
                || a.attr("style")
                    .is_some_and(|s| s.replace(' ', "").contains("display:none"))
        }) {
            continue;
        }
        if let Some(t) = node.value().as_text() {
            for part in t.split_whitespace() {
                if !out.ends_with(['\n', ' ']) {
                    out.push(' ')
                }
                out.push_str(part);
            }
        } else if let Some(e) = ElementRef::wrap(node)
            && matches!(
                e.value().name(),
                "tr" | "div" | "br" | "p" | "h1" | "h2" | "h3" | "li" | "table" | "section"
            )
            && !out.ends_with('\n')
        {
            out.push('\n')
        }
    }
    Ok(Value::String(out.trim().to_string()))
}
