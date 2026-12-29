export const base =
  "https://jwcjwxt2.fzu.edu.cn:81/student/jscp/TeaList.aspx?bj=xqxk";
export const table = `<table id="ContentPlaceHolder1_DataList_xxk"><tr><th>课程</th></tr>
  ${["陈老师", "林老师"]
    .map(
      (teacher, i) => `<tr onmouseover="void(0)">
  <td></td><td>可选</td><td>程序设计</td><td></td>
  <td><a href="javascript:pop1('jc_view.aspx?kcdm=0123&amp;kkjhid=7')">教材</a></td>
  <td>学科必修</td><td>${teacher}</td>
  <td><a href="javascript:pop1('/pyfa/jxdg/TeachingProgram_view.aspx?kcdm=0123&amp;id=test-value')">教学大纲</a>
  <a href="javascript:pop1('/pyfa/skjh/TeachingPlan_view.aspx?kkhm=${i}&amp;id=test-value')">授课计划</a></td>
  <td>32</td><td>2</td><td>01-16&nbsp;星期2:3-4节 旗山西3-30${i}</td><td>45</td><td>备注</td></tr>`,
    )
    .join("")}</table>`;
export function sample(url) {
  if (url.endsWith("login.htm")) return '<iframe src="' + base + '"></iframe>';
  if (url === base) return "<body>" + table + "</body>";
  if (url.includes("jc_view"))
    return "<table><tr><td>ISBN</td><td>教材名称</td></tr><tr><td>9780000000000</td><td>程序设计 示范出版社 某人 第2版 2026年</td></tr></table>";
  if (url.includes("Program_view")) return "<html><p>教学大纲</p></html>";
  if (url.includes("Plan_view"))
    return "<div>授课计划</div><div>2026-2027学年 02学期</div>";
  throw Error("Unexpected URL");
}
