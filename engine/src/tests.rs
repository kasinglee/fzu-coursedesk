use super::*;
#[test]
fn concatenated_time() {
    let m = model::parse_time(
        "01-14 星期1:3-4节 旗山东3-30710-14 星期3:7-8节 旗山数计3-30101-09 星期3:7-8节 旗山东3-307",
    );
    assert_eq!(m.len(), 3);
    assert_eq!(m[0].room, "旗山东3-307");
    assert_eq!(m[1].from, 10);
    assert_eq!(m[2].to, 9);
    assert!(model::parse_time("01-65 星期1:1-2节").is_empty());
}
#[test]
fn conflict_window() {
    let c=Catalog::new(&json!({"courses":[{"course_name":"一","time_info":"1-8 星期一：1-2节（单）"},
        {"course_name":"二","time_info":"02-08 星期1:1-2节(双)"},{"course_name":"三","time_info":"05-06 星期1:2-3节"}]})).unwrap();
    let plan = c.plan(vec![0, 1, 2], 6).unwrap();
    assert_eq!(plan["conflicts"].as_array().unwrap().len(), 2);
    assert_eq!(plan["conflicts"][0]["weeks"], json!([5]));
    assert_eq!(plan["conflicts"][1]["weeks"], json!([6]));
    assert_eq!(plan["conflicts"][1]["end"], 2);
    assert_eq!(plan["visible"][0]["items"].as_array().unwrap().len(), 2);
    assert!(c.plan(vec![4], 1).is_err());
}
#[test]
fn one_point_only_for_new_required_picks() {
    let c = Catalog::new(&json!({"courses":[
        {"course_name":"必修甲","course_type":"必修"},
        {"course_name":"选修","course_type":"选修"},
        {"course_name":"已中选","course_type":"必修"},
        {"course_name":"免投分","course_type":"必修"},
        {"course_name":"未勾选","course_type":"必修"}
    ]})).unwrap();
    let rules = json!({"live":true,"caps":[100,320],"locked":[2],"free":[3]});
    let bid = |scores| c.bid(vec![0,1,2,3],&json!({"scores":scores}),&rules).unwrap();
    let selected = bid(json!({}));
    assert_eq!(selected["draft"]["scores"],json!({"0":"1"}));
    assert_eq!(selected["pools"][0]["remaining"],99);
    assert_eq!(selected["groups"][1]["issue"],"待投分");
    assert_eq!(selected["groups"][4]["issue"],"必修课尚未选班");
    assert_eq!(bid(json!({"0":"73"}))["groups"][0]["score"],73);
    assert_eq!(bid(json!({"0":""}))["groups"][0]["score"],1);
    assert_eq!(bid(json!({"0":"0"}))["groups"][0]["issue"],"请输入正整数");
}
#[test]
fn details_are_plain_text() {
    assert_eq!(capture::detail("<body><div> ISBN&nbsp;名称</div><script>bad()</script><table><tr><td>111</td><td>教材</td></tr></table><p hidden>hidden</p></body>").unwrap(),"ISBN 名称\n111 教材");
    assert!(capture::detail("<input type=password>").is_err());
}
#[test]
fn reordered_selection_and_new_spaces() {
    let c = Catalog::new(&json!({"courses":[
        {"course_name":"示例","teacher":"甲","time_info":"01-02 星期1:1-2节 D101"},
        {"course_name":"示例","teacher":"乙","time_info":"01-02 星期1:1-2节 D101 03-04 星期2:1-2节 D103"}
    ]})).unwrap();
    let saved = json!({"selected_orders":[0],"selected_courses":[
        {"course_name":"示例","teacher":"乙","time_info":"01-02 星期1:1-2节 D10103-04 星期2:1-2节 D103"}
    ]});
    assert_eq!(c.restore(&saved), vec![1]);
}
