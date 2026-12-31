use crate::desk::Desk;
use course_engine::domain::Result;
use serde_json::json;
pub fn seed(d: &mut Desk) -> Result<()> {
    let names = [
        "数据结构",
        "大学英语",
        "编译原理",
        "离散数学",
        "软件工程",
        "工程实践",
        "程序设计",
        "计算机网络",
        "图像处理",
        "计算机组成",
        "体系结构",
        "模式识别",
        "算法设计",
        "操作系统",
        "高等数学",
        "数值计算",
        "信号与系统",
        "线性代数",
        "概率统计",
        "设计基础",
        "网络工程",
        "信息技术",
        "系统实践",
    ];
    let mut rows = vec![];
    for i in 0..35 {
        let g = i % names.len();
        let p = 2 * (g / 7) + if i >= 23 { 3 } else { 1 };
        rows.push(json!({
            "course_name":names[g],"kcdm":format!("DEMO{g}"),"course_type":if g<7{"学科必修"}else{"专业选修"},
            "time_info":format!("01-16 星期{}:{}-{}节 示例楼 {}",g%7+1,p,p+1,101+i),
            "teacher":format!("示例教师 {}",i+1),"hours":"32","credit":"2","max_students":"100",
            "textbook":"示例教材 ISBN 9787040619867","syllabus":"预览用教学大纲","plan":"预览用授课计划"
        }));
    }
    let term = "示例学年 · 第二学期";
    let data = json!({"courses":rows,"term":term});
    let mut scores = json!({});
    for i in 0..11 {
        scores[i.to_string()] = json!("10");
    }
    for n in 0..2 {
        d.save_user(&if n == 0 {
            json!({"id":"self","name":"示例甲"})
        } else {
            json!({"name":"示例乙","use":true})
        })?;
        let selected = if n == 0 {
            vec![0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
        } else {
            vec![0, 1, 2, 3, 4, 5, 6, 7, 8, 10]
        };
        d.load(&d.active(),"create_sheet",json!({"source":"离线示例","data":data,
            "selection":{"current_week":5,"selected_orders":selected},
            "draft":{"scores":scores,"materials":{}},
            "rules":{"preview":true,"term":term,"locked":[],"disabled":[],"caps":[140,320],"totals":[140,320],"pools":{},"limits":{},"materials":{"1":["自行购买","委托教材供应商统一购买","从其他渠道获取教材"]}}
        }))?;
    }
    d.action("switch_account", &json!("self"))?;
    Ok(())
}
pub const SMOKE: &str = r#"addEventListener("DOMContentLoaded",()=>{
const check=setInterval(()=>{
const q=s=>document.querySelector(s);
if(!q('.slot'))return;
clearInterval(check);
q('#modes [data-act=duo]').click();
const both=setInterval(()=>{
if(!q('.twins .pair-card')||!q('#peer-editor .bidgroup'))return;
clearInterval(both);
window.__TAURI_INTERNALS__.invoke('course',{method:'preview_smoke',args:typeof require==='undefined'&&!!q('#editor .bidgroup')})
},50)
},50)
})"#;
