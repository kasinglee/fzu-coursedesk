import {
  $,
  esc,
  icon,
  when,
  weeks,
  teacher,
  meetingText,
  dot,
  tabs,
  empty,
} from "./common.mjs";
import { picker } from "./picker.mjs";
import { bookCard } from "./views.mjs";

const api = window.courses;
const modal = $("#modal");
export const close = () => modal.close();
export function show(kind, title, body, foot = "", sub = "") {
  modal.className = kind;
  modal.innerHTML = `<header class="row"><div class="grow"><h2 id="dialog-title">${title}</h2>${sub ? `<div class="muted sub">${sub}</div>` : ""}</div><button class="icon flat" aria-label="关闭" data-act="close">${icon("close", 19)}</button></header>
     <div class="modalbody scroll">${body}</div>${foot ? `<footer class="row">${foot}</footer>` : ""}`;
  modal.setAttribute("aria-labelledby", "dialog-title");
  if (!modal.open) modal.showModal();
  modal.querySelector(".modalbody").scrollTop = 0;
}
function rowLink(s, id, extra = "") {
  const c = s.catalog.rows[id];
  return `<button data-act="detail" data-id="${id}" class="row-link">${dot(c.group)}<span class="grow"><b>${esc(c.name)}</b> · ${esc(teacher(c))}<span class="muted">${esc(extra || meetingText(c))}</span></span>${icon("right")}</button>`;
}
function formatWeeks(values) {
  const spans = [];
  for (const v of values) {
    const last = spans.at(-1);
    if (last && last[1] + 1 === v) last[1] = v;
    else spans.push([v, v]);
  }
  return spans.map(([a, b]) => (a === b ? a : a + "–" + b)).join("、");
}
export function conflictInfo(s) {
  const { plan: p, catalog: cat } = s;
  const conflicts = p.conflicts
    .map(
      (o) => `<article class="panel">
    <div class="row"><b class="danger">${icon("warn")} ${when(o)}</b>
    <span class="muted grow">第 ${formatWeeks(o.weeks)} 周</span>
    <button data-act="jump" data-id="${o.weeks[0]}" class="flat link">查看课表 ${icon("arrow")}</button></div>
    ${[o.a, o.b].map((id) => rowLink(s, id, cat.rows[id].course_type)).join("")}</article>`,
    )
    .join("");
  const pending = p.pending.length
    ? `<article class="panel"><h3>上课时间待定，未参与冲突检测</h3>${p.pending.map((id) => rowLink(s, id)).join("")}</article>`
    : "";
  show(
    "conflicts",
    "冲突检测",
    conflicts + pending ||
      empty(
        p.count ? "本学期没有时间冲突" : "还没有选择课程",
        p.count ? `已核对 ${p.count} 门课的周次、单双周和节次。` : "",
        "good",
      ),
  );
}
export function slotInfo(s, index) {
  const group = s.plan.visible[index];
  show(
    "conflicts",
    "重叠的课程",
    `<div class="panel">${group.items
      .map(({ id, index }) => {
        const m = s.catalog.rows[id].meetings[index];
        return rowLink(s, id, when(m) + " · " + m.room);
      })
      .join("")}</div>`,
    "",
    `第 ${s.plan.week} 周 · ${when(group)}`,
  );
}
export function courseDetail(s, id, tab = "overview") {
  const { catalog: cat } = s;
  const c = cat.rows[id];
  const ids = cat.groups[c.group].ids;
  s.detail = id;
  s.detailTab = tab;
  const chosen = s.chosen.has(id),
    other = ids.some((i) => s.chosen.has(i));
  const menu = tabs(
    [
      ["overview", "教学班"],
      ["textbook", "教材"],
      ["syllabus", "教学大纲"],
      ["plan", "授课计划"],
    ],
    tab,
    "section",
  );
  let body = "";
  if (tab === "overview") {
    const options = ids
      .map((i) => {
        const r = cat.rows[i];
        return `<button class="option ${i === id ? "active" : ""}" data-act="detail" data-id="${i}">
      <span class="row"><b>${esc(teacher(r))}</b>${s.chosen.has(i) ? `<span class="added">${icon("check", 14)}已选</span>` : ""}${s.clash.has(i) ? '<span class="danger">冲突</span>' : ""}
       <span class="muted right">${esc(r.status)}　${r.capacity ? "容量 " + esc(r.capacity) + " 人" : ""}</span></span>
      <span class="times">${r.meetings.map((m) => `<span>${when(m)} <span>${weeks(m)}</span> <span>${esc(m.room || "教室待定")}</span></span>`).join("") || esc(r.rawTime) || "时间待定"}</span>
      ${r.notes ? `<span class="muted note">${esc(r.notes)}</span>` : ""}
    </button>`;
      })
      .join("");
    body = `<div class="row class-heading"><span>共 ${ids.length} 个教学班</span>${c.status ? `<span class="muted right">${esc(c.status)}</span>` : ""}</div>${options}`;
  } else if (tab === "textbook" && c.books.length)
    body = c.books.map((b) => bookCard(b, c)).join("");
  else body = '<div id="long-text" class="doc">正在读取…</div>';
  const meta = [
    c.code,
    c.type,
    c.credit ? c.credit + " 学分" : "",
    c.hours ? c.hours + " 学时" : "",
  ]
    .filter(Boolean)
    .map(esc)
    .join("　·　");
  const locked = s.bid?.groups[c.group]?.locked;
  const inactive = locked || s.rules?.disabled?.includes(id);
  const label = inactive
    ? chosen
      ? "已中选"
      : "不可选"
    : chosen
      ? "移出课表"
      : other
        ? "改选此班"
        : "加入课表";
  show(
    "detail",
    dot(c.group) + esc(c.name),
    `<nav class="segments">${menu}</nav><div class="details">${body}</div>`,
    `<div class="cut grow">${esc(teacher(c))}</div>
 ${s.view === "board" ? `<button data-act="pointGroup" data-id="${c.group}">选班与投分</button>` : ""}
 ${!inactive && !s.rules?.live && !chosen && other ? `<button data-act="compare" data-id="${id}" title="保留原班并在课表中同时显示">同时加入</button>` : ""}
 <button class="${chosen ? "" : "primary"}" data-act="pick" data-id="${id}" ${inactive ? "disabled" : ""}>${label}</button>`,
    meta,
  );
  if (tab === "overview")
    $(".option.active")?.scrollIntoView({ block: "nearest" });
  const target = $("#long-text");
  if (target)
    api
      .detail(id)
      .then((res) => {
        const text = res[tab]?.trim();
        target.textContent =
          text && text !== "(页面无内容)" ? text : "教务系统暂未提供这项资料。";
      })
      .catch((e) => (target.textContent = e.message));
}
export function exportDialog(s) {
  const types = [
    ["flat", "JSON 课程列表与勾选方案"],
    ["merged", "JSON 按课程合并"],
    ["csv", "CSV 表格"],
    ["html", "HTML 网页"],
    ["md", "Markdown 文档"],
    ["txt", "纯文本"],
  ];
  show(
    "export",
    "导出课程资料",
    `<section class="panel"><div class="row">范围${picker({
      id: "scope",
      label: "导出范围",
      className: "right",
      value: "all",
      items: [
        ["all", `全部教学班（${s.catalog.rows.length}）`],
        ["chosen", `已选教学班（${s.chosen.size}）`],
      ],
    })}</div></section>
  <div class="row"><h3>导出格式</h3><button data-act="formats" class="flat right link">全选 / 取消全选</button></div>
  <section class="panel">${types.map(([value, text]) => `<label class="check-row"><input name="format" value="${value}" type="checkbox" ${value === "flat" ? "checked" : ""}>${text}</label>`).join("")}</section>`,
    '<button class="right" data-act="close">取消</button><button class="primary" data-act="saveExport">选择文件夹并导出</button>',
  );
}
export function history(s) {
  show(
    "history",
    "课程与预选",
    `<button class="option start-sync" data-act="sync"><span class="row">${icon("cloud", 19)}<b>同步最新选课</b><span class="right">${icon("right")}</span></span><span class="muted">输入学号和密码，自动读取本轮课程并恢复预选</span></button>
    <h3 class="saved-heading">本机保存的课表</h3>` +
      (s.entries
        .map(
          (
            e,
            i,
          ) => `<button class="option ${e.id === s.current ? "active" : ""}" data-act="open" data-id="${i}">
  <span class="row"><b>${esc(e.term || "本地课程")}</b>${e.id === s.current ? '<span class="right added">当前</span>' : ""}</span>
  <span class="muted">${esc(e.source)} · ${e.count} 门 · ${esc(e.time || new Date(e.created).toLocaleString())}</span>
 </button>`,
        )
        .join("") || empty("暂无数据", "可以从教务系统同步或导入 JSON。")),
    '<button data-act="folder">打开数据文件夹</button><button class="right" data-act="import">导入 JSON</button><button class="primary" data-act="close">完成</button>',
    "预选班级、积分、教材和周次按账号自动保存。",
  );
}
export function settings(s) {
  const theme = localStorage.getItem("theme") || "dark";
  show(
    "settings",
    "设置",
    `<div class="panel">
  <div class="row">外观<div role="group" aria-label="主题外观" class="right row appearance" id="theme">${[
    ["light", "浅色", "sun"],
    ["dark", "深色", "moon"],
    ["system", "跟随系统", "monitor"],
  ]
    .map(
      ([v, t, symbol]) =>
        `<button data-act="appearance" data-id="${v}" aria-pressed="${theme === v}">${icon(symbol, 15)}${t}</button>`,
    )
    .join("")}</div></div>
  <div class="rule"></div>
  <div class="row">双人选课栏<div role="group" aria-label="双人选课栏布局" class="right row appearance" id="rail-layout">${[
    ["standard", "两侧同向"],
    ["mirror", "右侧镜像"],
  ]
    .map(
      ([mode, text]) =>
        `<button data-act="railLayout" data-id="${mode}" aria-pressed="${document.documentElement.dataset.railLayout === mode}">${text}</button>`,
    )
    .join("")}</div></div>
  <div class="rule"></div>
  <div class="row">默认教材获取方式${picker({
    id: "material-default",
    className: "right",
    label: "默认教材获取方式",
    items: s.materialMethods.map((method) => [
      method,
      method || "每门手动选择",
    ]),
    value: s.materialDefault,
  })}</div>
  <p class="material-help muted">本机所有账号共用。已单独选择的课程不变，学校未提供该选项时需手动选择。</p>
  <p class="material-help material-fee danger">统一购买可能产生教材费，请在提交前逐门核对。</p>
  <div class="rule"></div>
  <div class="row">课程数据<button class="right" data-act="history">管理与切换</button></div>
  <div class="rule"></div>
  <div class="row">版本与更新<span class="muted" id="update-hint"></span><button class="right" data-act="updates">更新设置 ${icon("right", 14)}</button></div>
 </div>
 <h3>键盘快捷键</h3><div class="panel keys"><p>搜索课程<kbd>Ctrl K</kbd></p><p>上一周 / 下一周<kbd>←　→</kbd></p><p>导入课程<kbd>Ctrl O</kbd></p><p>导出资料<kbd>Ctrl E</kbd></p><p>关闭弹窗<kbd>Esc</kbd></p></div>
 <div class="row muted"><img src="app.svg" width="24" alt="">福大课表 ${esc($("[data-version]").textContent)}　·　Windows x64</div>`,
  );
}
export function syncDialog(s) {
  show(
    "sync",
    "从教务系统同步",
    `<div class="panel steps">
  <p><b>1</b>在学校窗口输入密码，核对本机自动填入的验证码后登录。</p>
  <p><b>2</b>进入「学期选课」，等课程列表加载完毕。</p>
  <p><b>3</b>回到此处，点击「读取当前页」。</p></div>
  <label class="check-row"><input type="checkbox" id="details" checked>同时读取教材、教学大纲和授课计划</label>
  ${s.catalog ? '<label class="check-row"><input type="checkbox" id="retain" checked>沿用名称、教师和上课时间都一致的勾选项</label>' : ""}
  <p class="muted">普通同步只读课程。如需投分，请点击「投分选课」中的连接按钮。</p>
  <progress hidden id="progress"></progress><div id="sync-state" class="muted" role="status">请先打开教务窗口。</div>`,
    '<button data-act="login" id="login" class="primary">打开教务窗口</button><button data-act="manualConnect">手动投分</button><button class="right" data-act="close" id="cancel">取消</button><button data-act="read" id="read" disabled>读取当前页</button>',
  );
}
export function portalEvent(type, value) {
  if (!modal.open || !modal.classList.contains("sync")) return;
  const status = $("#sync-state");
  if (type === "ready")
    status.textContent = "已打开选课页面，列表加载后即可读取。";
  if (type === "error") status.textContent = value;
  if (type === "closed") {
    $("#read").disabled = true;
    $("#login").disabled = false;
    status.textContent = "教务窗口已关闭。";
  }
  if (type === "progress") {
    const p = $("#progress");
    p.hidden = false;
    p.max = value.total || 1;
    p.value = value.done;
    status.textContent = `已找到 ${value.rows} 个教学班，读取详情 ${value.done} / ${value.total}${value.failed ? "，失败 " + value.failed : ""}`;
  }
}
