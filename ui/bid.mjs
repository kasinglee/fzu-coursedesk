import {
  $,
  esc,
  icon,
  when,
  weeks,
  teacher,
  dot,
  empty,
  tabs,
} from "./common.mjs";

import { syncNote } from "./quick.mjs";
const labels = ["必修", "选修"];
const tail = (n) => (n ? "•••• " + n.slice(-4) : "未绑定学号");
const options = (list, value) =>
  list
    .map((x) => `<option ${value === x ? "selected" : ""}>${esc(x)}</option>`)
    .join("");
export const accountBadge = (s) =>
  `<span class="avatar">${icon("user", 15)}</span><b class="cut">${esc(s.account?.name || "账号管理")}</b><small class="muted right">${esc(tail(s.account?.number))}</small>${icon("down", 14)}`;
export function accountList(s, show) {
  show(
    "accounts",
    "账号管理",
    `<button class="option duo-open" data-act="duo"><span class="row">${icon("people", 19)}<b>双人课表</b><span class="muted">双账号模式</span><span class="right">${icon("right", 15)}</span></span></button>` +
      s.accounts
        .map(
          (a, i) =>
            `<button class="option ${s.account.id === a.id ? "active" : ""}" data-act="switchAccount" data-id="${i}"><span class="row"><span class="avatar">${icon("user")}</span><b>${esc(a.name)}</b><span class="muted">${esc(tail(a.number))}</span><span class="right">${s.account.id === a.id ? "当前账号" : "切换"}</span></span></button>`,
        )
        .join("") +
      '<p class="muted">切换时退出上一个教务会话。各账号的课表、投分草稿分别保存在本机。</p>',
    '<button data-act="editAccount">编辑当前账号</button><button class="primary right" data-act="addAccount">添加账号</button>',
  );
}
export function editAccount(s, show, mode) {
  const a = mode === "new" ? {} : s.account;
  s.accountMode = mode;
  show(
    "accountForm",
    mode === "new"
      ? "添加账号"
      : mode === "bind"
        ? "绑定学号以连接教务系统"
        : "编辑账号",
    `<label>账号名称<input id="nickname" autocomplete="off" value="${esc(a.name)}" placeholder="例如 TT" maxlength="22"></label>
 <label>学号<input id="student" autocomplete="off" inputmode="numeric" value="${esc(a.number)}" ${a.number ? "readonly" : ""} placeholder="学校登录学号" maxlength="16"></label>
 <p class="muted">绑定后学号不可直接更换。请使用本人或已获授权的账号。学号保存在本机，密码只在学校登录页输入。</p>`,
    `<button class="right" data-act="close">取消</button><button class="primary" data-act="saveAccount">${mode === "bind" ? "保存并连接" : "保存"}</button>`,
  );
}
export function connection(s, show, resume = false) {
  s.resume = resume;
  show(
    "sync enroll",
    "连接学期选课",
    `<div class="row panel">${accountBadge(s)}</div>
 <p>请在学校窗口输入密码。验证码每次换图都会在本机识别并填入，请核对后点击登录。登录后会自动打开「学期选课」并读取投分表。如页面未自动切换，请点击「开始选课」。</p>
 <label class="check-row" ${resume ? "hidden" : ""}><input type="checkbox" id="details">同时读取教材、大纲和授课计划</label>
 <p class="muted">${resume ? "将逐项比对官网状态，一致时继续这份草稿。" : "新建独立草稿，保留已有课表。"}连接期间登录窗口会在后台保留，提交前需再次核对。</p>
 <progress id="progress" hidden></progress><div id="sync-state" role="status">正在连接…</div>`,
    `<button id="login" data-act="login">显示教务窗口</button><button class="right" data-act="close">取消</button><button class="primary" data-act="read" id="read">${resume ? "核对并恢复" : "读取投分页"}</button>`,
  );
}
function budgets(s) {
  return s.bid.pools
    .map(
      (
        { cap, total, used, remaining, source },
        i,
      ) => `<section class="budget ${i ? "optional" : ""} ${remaining < 0 ? "over" : ""}">
  <div class="row"><b>${labels[i]}积分</b><small class="muted">${source === "官网" ? (total === cap ? "官网额度" : "官网总分 " + total + " · 可分配 " + cap) : source}</small><span class="right balance">${remaining < 0 ? "超出" : "剩余"} <strong>${Math.abs(remaining)}</strong> 分</span></div>
  <div class="row meter"><span>已投 <b>${used}</b> / ${cap}</span><div class="grow"><i style="width:${Math.min(100, (used * 100) / Math.max(1, cap))}%"></i></div></div>
 </section>`,
    )
    .join("");
}
const issueText = (s) =>
  s.bid.errors.length
    ? `${icon("warn", 15)} ${s.bid.errors.length} 项待处理`
    : `${icon("good", 15)} 投分检查通过`;
const issueBadge = (e) =>
  `<span class="issue ${e.issue ? "danger" : ""}">${esc(e.issue)}</span>`;
export function refreshCounters(s) {
  if (!$("#budgets")) return;
  $("#budgets").innerHTML = budgets(s);
  $("#issues").innerHTML = issueText(s);
  $("#issues").classList.toggle("danger", !!s.bid.errors.length);
  for (const line of document.querySelectorAll(".bidgroup")) {
    const e = s.bid.groups[line.dataset.g];
    line.querySelector(".issue").outerHTML = issueBadge(e);
  }
}
function groupRow(s, g) {
  const ids = s.catalog.groups[g].ids;
  const entry = s.bid.groups[g],
    id = entry.chosen[0] ?? ids[0],
    c = s.catalog.rows[id];
  const opened = s.expanded.has(g);
  const chosen = new Set(entry.chosen);
  const valid = ids.filter((i) => !s.rules?.disabled?.includes(i));
  const direct = valid.length === 1;
  const toggleAction = chosen.size ? "unpick" : direct ? "choose" : "expand";
  const toggleLabel = entry.locked
    ? "已中选"
    : chosen.size
      ? "取消预选"
      : direct
        ? "预选此课"
        : "展开选择老师";
  const summary =
    entry.chosen.length > 1
      ? "已选多个班次"
      : chosen.size
        ? teacher(c)
        : direct
          ? "可直接预选"
          : "请选择老师";
  const score = entry.free
    ? "免投分"
    : `<input type="text" inputmode="numeric" class="score" maxlength="5" data-score="${g}" aria-label="${esc(c.name)}的积分" value="${chosen.size === 1 ? esc(s.bid.draft.scores[g]) : ""}" placeholder="—" ${chosen.size !== 1 ? "disabled" : ""}><span class="muted">分</span>`;
  const books = s.rules?.materials?.[id];
  const material =
    books && chosen.size && !entry.locked
      ? `<label class="material row">${icon("book")}教材获取方式<select data-material="${g}"><option value="">请选择</option>${options(books, s.bid.draft.materials[g])}</select></label>`
      : "";
  const items = ids
    .map((i) => {
      const r = s.catalog.rows[i];
      const disabled = entry.locked || s.rules?.disabled?.includes(i);
      const clashes = s.clash.has(i);
      const warning = !disabled && s.bid.warnings[i];
      return `<div class="choice row ${chosen.has(i) ? "picked" : ""} ${clashes ? "conflicting" : ""}">
     <button class="choose row" data-act="choose" data-id="${i}" role="radio" aria-checked="${chosen.has(i)}" ${disabled ? "disabled" : ""}>
       <i class="radio"></i><span class="teacher">${esc(teacher(r))}${clashes ? '<small class="danger">时间冲突</small>' : ""}</span>
       <span class="grow">${r.meetings.map((m) => `<span class="choice-time">${when(m)}<span>${weeks(m)}</span><span>${esc(m.room)}</span></span>`).join("") || esc(r.rawTime || "时间待定")}
       ${warning ? `<span class="subnote possible">与「${esc(s.catalog.rows[warning.other].name)}」冲突 · 第 ${warning.week} 周 周${["", "一", "二", "三", "四", "五", "六", "日"][warning.day]} 第 ${warning.period} 节</span>` : ""}
       ${r.notes ? `<span class="muted subnote">${esc(r.notes)}</span>` : ""}</span>
       <span class="capacity">${disabled ? (chosen.has(i) ? "已中选" : "不可选") : esc(r.capacity ? "限 " + r.capacity + " 人" : "")}</span>
     </button>
     <button data-act="detail" data-id="${i}" class="flat link">详情</button></div>`;
    })
    .join("");
  return `<article class="bidgroup ${s.clash.has(id) ? "conflicting" : ""}" data-g="${g}">
   <div class="bidrow row">
   <button class="course-toggle ${chosen.size ? "picked" : ""}" data-act="${toggleAction}" data-id="${!chosen.size && direct ? valid[0] : g}" aria-pressed="${!!chosen.size}" aria-label="${toggleLabel} · ${esc(c.name)}" title="${toggleLabel}" ${entry.locked || !valid.length ? "disabled" : ""}>${chosen.size ? icon("check", 13) : ""}</button>
   <button class="fold row" aria-expanded="${opened}" data-act="expand" data-id="${g}">
      ${icon(opened ? "down" : "right", 15)}${dot(g)}
      <span class="grow"><b>${esc(c.name)}</b><span class="muted info">${esc(c.type || labels[entry.pool])}　·　${esc(c.credit || "—")} 学分　·　${ids.length} 个班</span></span>
      <span class="brief cut ${!chosen.size ? "muted" : ""}">${entry.locked ? "已中选 · " : ""}${esc(summary)}</span>
   </button>
   ${issueBadge(entry)}
   <div class="row points">${score}</div></div>
   ${
     opened
       ? `<div class="choices" role="radiogroup" aria-label="${esc(c.name)}">${items}
      ${chosen.size && !entry.locked && entry.pool === 1 ? `<button class="flat remove" data-act="unpick" data-id="${g}">取消选择这门课</button>` : ""}</div>`
       : ""
   }
   ${material}</article>`;
}
export function bidPage(s) {
  const link = `<button class="primary" data-act="connect">${icon("cloud")}同步最新选课</button>`;
  if (!s.catalog)
    return `<div class="center welcome">${icon("bid", 42)}<h1>连接学期选课</h1><p>登录后按课程比较教学班，分开分配必修和选修积分。</p>${link}</div>`;
  const active = s.connected;
  const live = s.rules?.live;
  const groups = s.catalog.groups
    .map((g, i) => i)
    .filter((i) => {
      const e = s.bid.groups[i];
      return (
        (s.scope === "all" ||
          (s.scope === "todo" && e.issue) ||
          s.scope === String(e.pool)) &&
        (s.filter === "all" ||
          (s.filter === "chosen"
            ? e.chosen.length
            : e.chosen.some((id) => s.clash.has(id)))) &&
        (!s.query ||
          s.catalog.groups[i].ids.some((id) =>
            s.query.split(/\s+/).every((t) => s.terms[id].includes(t)),
          ))
      );
    })
    .sort(
      (a, b) =>
        Number(s.bid.groups[a].locked) - Number(s.bid.groups[b].locked) ||
        s.bid.groups[a].pool - s.bid.groups[b].pool,
    );
  return `<div class="row bidhead"><span class="connect-status ${active ? "online" : ""}"><i></i>${active ? "教务已连接" : live ? "已保存预选" : s.rules?.preview ? "教务预览" : "本地试排"}</span>
 ${syncNote(s) || `<span class="muted cut">${active ? esc(s.account.name) + "　" + esc(tail(s.account.number)) : live ? "登录并同步后可提交" : "额度按每门 20 分估算，实际以本轮教务页为准"}</span>`}
 <div class="right row">${active ? '<button class="flat" data-act="disconnect">断开连接</button>' : live ? '<button class="primary" data-act="resume">同步最新选课</button>' : '<button class="flat" data-act="caps">调整额度</button>' + link}</div></div>
 <div id="budgets">${budgets(s)}</div>
 <div class="row bidtools"><nav class="segments">${tabs(
   [
     ["all", "全部"],
     ["0", "必修"],
     ["1", "选修"],
     ["todo", "待处理"],
   ],
   s.scope,
   "scope",
 )}</nav>
 <span class="muted">${groups.length} 门</span><button class="flat right" data-act="unfold">${groups.length && groups.every((g) => s.expanded.has(g)) ? "全部收起" : "全部展开"}</button></div>
 <div class="bidlist grow scroll">${groups.map((i) => groupRow(s, i)).join("") || empty("没有匹配的课程", "试试切换筛选条件", "list")}</div>
 <footer class="bidfoot row"><button class="flat ${s.bid.errors.length ? "danger" : ""}" data-act="issues" id="issues">${issueText(s)}</button><span class="muted">${s.plan.conflicts.length ? `${s.plan.conflicts.length} 处冲突` : s.plan.pending.length ? "有待定时间" : "无时间冲突"}</span>
 <button class="primary right" data-act="review">${active ? "核对并提交" : live ? "登录并核对提交" : "预览投分方案"} ${icon("right", 15)}</button></footer>`;
}
export function issueList(s, show) {
  const issues = s.bid.errors
    .map((err) =>
      err.group != null
        ? `<button class="row-link" data-act="problem" data-id="${err.group}"><b class="grow">${esc(s.catalog.rows[s.catalog.groups[err.group].ids[0]].name)}</b>${esc(err.message)} ${icon("right")}</button>`
        : `<p class="danger">${esc(err.message)}</p>`,
    )
    .join("");
  show(
    "issues",
    "投分检查",
    issues || empty("投分检查通过", "请在提交前核对账号和教务提示。", "good"),
    s.plan.conflicts.length || s.plan.pending.length
      ? '<button class="right" data-act="conflicts">检查课程时间</button>'
      : "",
  );
}
export function configureCaps(s, show) {
  show(
    "accountForm",
    "本地试排额度",
    s.bid.pools
      .map(
        (p, i) =>
          `<label>${labels[i]}积分<input type="number" min="0" max="99999" id="cap${i}" placeholder="留空使用估算值" value="${p.cap}"></label>`,
      )
      .join("") +
      '<p class="muted">仅影响本地试排，正式投分使用学校显示的额度。</p>',
    '<button class="right" data-act="close">取消</button><button class="primary" data-act="saveCaps">保存</button>',
  );
}
export function summary(s, show, nonce) {
  const active = !!nonce;
  const lines = s.bid.picks
    .map((p) => {
      const c = s.catalog.rows[p.id];
      return `<div class="review-item row">${dot(c.group)}<span class="grow"><b>${esc(c.name)}</b>　${esc(teacher(c))}<span class="muted">${labels[p.pool]} · ${esc(c.meetings.map((m) => when(m)).join("、") || c.rawTime || "时间待定")}${p.material ? " · " + esc(p.material) : ""}</span></span><strong>${p.score ?? (s.bid.groups[c.group].free ? "免投" : "待投")}${p.score ? " 分" : ""}</strong></div>`;
    })
    .join("");
  const removed = (s.rules.original || []).flatMap((r, i) =>
    r[1] && !s.chosen.has(i) ? [s.catalog.rows[i]] : [],
  );
  const warn = removed.length
    ? `<p class="danger">将替换或取消官网原有选择：${removed.map((c) => esc(c.name + " · " + teacher(c))).join("、")}</p>`
    : "";
  const sum = s.bid.pools
    .map((p, i) => labels[i] + " " + p.used + "/" + p.cap + " 分")
    .join("　");
  const notes = [...(s.rules.locked || [])].map((i) => s.catalog.rows[i].name);
  show(
    "review",
    active ? "确认提交到福大教务系统" : "投分方案预览",
    `<div class="panel"><b>${esc(s.account.name)}　${esc(active ? s.account.number : tail(s.account.number))}</b><p>${esc(s.catalog.term || s.catalog.time?.slice(0, 10) || "本地课程")}　${sum}</p></div>
 ${s.sync?.attempt ? '<p class="danger">之前已发起过提交，请先核对教务记录，避免重复提交。</p>' : ""}${warn}${s.bid.picks.some((p) => p.material?.includes("统一购买")) ? '<p class="danger">已选委托教材供应商统一购买，请核对教材和费用。</p>' : ""}${s.plan.pending.length ? '<p class="danger">有课程时间待定，无法完整检查冲突。</p>' : ""}
 ${active ? "<p>确认后会在学校页面填写下列选择并点击「确定选课」。请核对学校返回的最终提示。</p>" : '<p class="muted">仅供核对。未连接当前教务投分页，不能提交。</p>'}
 ${lines || "<p>还没有可投分的课程。</p>"}
 ${notes.length ? `<p class="muted">保持中选状态　${esc(notes.join("、"))}</p>` : ""}`,
    `<button class="right" data-act="close">返回修改</button>${active ? '<button id="send-bid" class="primary" data-act="submit">确认提交选课</button>' : s.bid.errors.length ? '<button data-act="issues">查看待处理项</button>' : ""}`,
  );
}
