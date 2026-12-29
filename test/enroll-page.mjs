export const online =
  "https://jwcjwxt1.fzu.edu.cn/student/glxk/xqxk/xqxk_kclist.aspx";
export const formBody = `<html><head><meta charset="utf-8"><style>tr:not([bgcolor="#FFFFFF"]) td{background:rgb(238,242,251)}</style></head>
<body>蓝灰底色的课程是必选课程，白色底色的课程是选修课程。<p>必修课积分：总分 100 分，当前可用积分： 100 分；选修课积分：总分 320 分，当前可用积分：320 分</p>
<form method=post action="./xqxk_kclist.aspx">
<table id="ContentPlaceHolder1_DataList_kc">
<tr><td colspan=10></td></tr>
<tr>${["课程", "选课", "教材购买方式", "任课教师", "教学大纲 授课计划", "学时/学分", "选修类型", "上课时间", "限选人数", "备注"].map((x) => "<td>" + x + "</td>").join("")}</tr>
${[
  ["系统实验", "实践必修", "林老师", 3, "#F4FBA6", "A01"],
  ["编译原理", "学科必修", "陈老师", 1, "", "A02"],
  ["编译原理", "学科必修", "郑老师", 2, "", "A02"],
  ["数据挖掘", "专业方向（限选）1", "刘老师", 1, "#FFFFFF", "A03"],
  ["人机交互", "专业选修", "张老师", 5, "#FFFFFF", "A04"],
]
  .map(
    (
      [name, type, teacher, day, color, code],
      i,
    ) => `<tr><td colspan=10></td></tr><tr bgcolor="${color}" onmouseover="void(0)">
<td>${name}</td><td><input type=radio name="r${i}" onclick="this.dataset.clicked='1'" ${i === 0 ? "checked disabled" : ""}>${i === 0 ? "已中选" : ""}
<input type=text name="f${i}" maxlength="3" ${i === 0 ? "disabled" : ""}></td>
<td>${code === "A02" ? '<select name="book"><option></option><option>委托教材供应商统一购买</option><option>自行购买</option><option>从其他渠道获取教材</option></select>' : ""}
<a href="javascript:pop1('jc_view.aspx?kcdm=${code}')">查看教材</a></td>
<td>${teacher}</td><td>教学大纲</td><td>40 / 2.5</td><td>${type}</td><td>01-14 星期${day}:1-2节 旗山西3-20${i}</td><td>65</td><td></td></tr>`,
  )
  .join("")}
</table><input type=submit id=ContentPlaceHolder1_Button1 value="确定选课"><input type=submit value="返回"></form>
<div id=feedback></div>
<script>
let count=0
document.querySelector('form').onsubmit=e=>{
 e.preventDefault()
 const rows=[...document.querySelectorAll('tr[bgcolor]')].filter(r=>r.querySelector('input').checked)
 document.getElementById('feedback').textContent=JSON.stringify([++count,...rows.map(r=>[r.cells[0].innerText,r.cells[3].innerText,r.querySelector('input[type=text]').value,r.querySelector('select')?.value,r.querySelector('input').dataset.clicked])])
}
</script></body></html>`;
export function fixture(url) {
  const path = new URL(url).pathname;
  if (path === "/login.htm")
    return "<form><input id=UserName type=text><button type=button onclick=\"location.href='/Home/index'\">模拟登录</button></form>";
  if (path === "/Home/index")
    return `<a>各类选课</a><a onclick="document.querySelector('iframe').src='https://jwcjwxt1.fzu.edu.cn/student/jscp/TeaList.aspx'">学期选课</a><iframe></iframe>`;
  if (path === "/student/jscp/TeaList.aspx")
    return `<input type=button id=ContentPlaceHolder1_Button_xk value="开始选课" onclick="location.href='${online}'">`;
  if (url === online) return formBody;
  throw Error("unexpected test route");
}
