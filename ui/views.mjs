import {
  $,
  esc,
  icon,
  days,
  periods,
  when,
  weeks,
  range,
  teacher,
  meetingText,
  tone,
  dot,
  empty,
  tabs,
} from "./common.mjs";

export function visibleIds(s) {
  return s.catalog.rows
    .filter(
      (c) =>
        (s.filter === "all" ||
          (s.filter === "chosen" ? s.chosen : s.clash).has(c.id)) &&
        (!s.query ||
          s.query.split(/\s+/).every((word) => s.terms[c.id].includes(word))),
    )
    .map((c) => c.id);
}
export function sidebar(s) {
  const { catalog: cat, plan: p } = s;
  const hitGroups = new Set([...s.clash].map((id) => cat.rows[id].group));
  $("#term").textContent = cat.term || cat.time?.slice(0, 10) || "本地课程";
  $("#filters").innerHTML = tabs(
    [
      ["all", "全部 " + cat.groups.length],
      ["chosen", "已选 " + p.count],
      ["clash", "冲突 " + hitGroups.size],
    ],
    s.filter,
    "filter",
  );
  const list = $("#list");
  const hits = new Set(visibleIds(s));
  const scroll = list.scrollTop;
  list.innerHTML =
    cat.groups
      .map(({ ids }, g) => {
        const shown = ids.filter((i) => hits.has(i));
        if (!shown.length) return "";
        const chosen = ids.filter((i) => s.chosen.has(i));
        const id =
          shown.find((i) => s.chosen.has(i)) ??
          shown.find((i) => !s.rules?.disabled?.includes(i)) ??
          shown[0];
        const row = cat.rows[id];
        const detail =
          chosen.length > 1 ? `已选 ${chosen.length} 个教学班` : teacher(row);
        return `<div class="course-row row ${hitGroups.has(g) ? "danger" : ""}">
      <input aria-label="选择${esc(row.name)}" data-group="${g}" data-candidate="${id}" type="checkbox" ${s.bid?.groups[g].locked || s.bid?.groups[g].available === false || s.rules?.disabled?.includes(id) ? "disabled" : ""} ${s.chosen.has(id) ? "checked" : ""}>
      <button class="item" data-act="detail" data-id="${id}" title="${esc(row.name + " · " + teacher(row) + "\n" + meetingText(row))}">
        <span class="grow"><b class="cut">${esc(row.name)}</b><span class="muted row meta">${dot(g)}<span class="cut">${esc(detail)}</span><span>·</span><span>${esc(row.credit || "—")} 学分</span></span></span>
        ${ids.length > 1 ? `<small>${ids.length} 班</small>` : ""}${icon("right", 14)}
      </button>
    </div>`;
      })
      .join("") ||
    empty(
      s.query
        ? "没有匹配的课程"
        : s.filter === "clash"
          ? "暂无冲突"
          : "还没有选课",
      s.query ? "试试教师姓名或课程编号" : "",
      s.filter === "clash" ? "good" : "search",
    );
  list.scrollTop = scroll;
  $("#bottom").innerHTML =
    `<div class="row"><span>已选 <b>${p.count}</b> 门</span><i></i><span><b>${p.credits}</b> 学分</span><button class="flat right" data-act="all">${p.count === cat.groups.length ? "清空" : "全选"}</button></div>`;
}
import { drawDuo } from "./duo.mjs";
import { accountBadge, bidPage } from "./bid.mjs";
export function topbar(s) {
  $(".shell").classList.toggle("is-duo", s.view === "duo");
  $("#account").innerHTML = accountBadge(s);

  $("#views").innerHTML = tabs(
    [
      ["board", "周课表", "calendar"],
      ["duo", "双人课表", "people"],
      ["bid", "投分选课", "bid"],
      ["courses", "课程库", "list"],
      ["books", "教材", "book"],
    ],
    s.view,
    "view",
  );
  const status = $("#status");
  const n = s.plan?.conflicts.length || 0;
  status.classList.toggle("danger", !!n);
  status.innerHTML = n ? icon("warn") + n + " 处冲突" : icon("good") + "无冲突";
  status.title = "查看整个学期的时间冲突";
  $(".tools").hidden = !s.catalog;
  if (!s.catalog) {
    $("#term").textContent = "暂无课程数据";
    for (const el of ["#filters", "#list", "#bottom", "#statusline"])
      $(el).innerHTML = "";
    return;
  }
  $("#statusline").innerHTML =
    `<span class="row">${icon("check", 14)}<span id="save-label">${s.view === "bid" ? "预选已自动保存到本机" : "本地方案已自动保存"}</span></span>${s.plan.pending.length ? `<button class="flat danger" data-act="conflicts">${s.plan.pending.length} 门时间待定</button>` : ""}<button data-act="history" class="flat right">${esc(s.entries.find((e) => e.id === s.current)?.source)}　${esc(s.catalog.time?.slice(0, 16))}${icon("down", 13)}</button>`;
}

function board(s) {
  const { catalog: cat, plan: p } = s;
  const max = Math.max(1, ...p.weekly);
  const weekBars = p.weekly
    .map(
      (hours, i) =>
        `<button data-act="week" data-id="${i + 1}" class="week ${i + 1 === p.week ? "now" : ""}" title="第 ${i + 1} 周 · ${hours} 节" aria-label="第 ${i + 1} 周" aria-pressed="${i + 1 === p.week}"><i style="height:${Math.max(2, Math.round((hours / max) * 17))}px"></i>${i + 1}</button>`,
    )
    .join("");
  const positions = Array.from({ length: cat.periods }, (_, i) => {
    const label = periods[i + 1] || "";
    return `<div class="period ${[4, 8].includes(i) ? "gap" : ""}" style="grid-row:${i + 2};grid-column:1" title="${label}"><b>${String(i + 1).padStart(2, "0")}</b><small>${label.slice(0, 5)}</small></div>`;
  }).join("");
  const grid = days
    .slice(1)
    .map(
      (name, d) =>
        `<div class="weekday" style="grid-area:1/${d + 2}">${name}</div>` +
        Array.from(
          { length: cat.periods },
          (_, i) =>
            `<div class="cell ${[4, 8].includes(i) ? "gap" : ""}" style="grid-area:${i + 2}/${d + 2}"></div>`,
        ).join(""),
    )
    .join("");
  const cards = p.visible
    .map(({ start, end, day, items }, index) => {
      const row = cat.rows[items[0].id],
        m = row.meetings[items[0].index];
      const overlap = items.length > 1;
      const label = overlap
        ? items.map((o) => cat.rows[o.id].name).join(" / ")
        : [row.name, teacher(row), when(m), weeks(m), m.room].join("\n");
      return `<button class="slot ${tone(row.group)} ${overlap ? "overlap" : ""} ${end === start ? "short" : ""}" data-act="${overlap ? "slot" : "detail"}" data-id="${overlap ? index : row.id}" style="grid-area:${start + 1}/${day + 1}/${end + 2}/${day + 2}" title="${esc(label)}">
       ${
         overlap
           ? `<b class="row">${icon("warn", 15)}${items.length} 个安排</b><span class="slot-name">${esc(label)}</span>`
           : `<b class="slot-name">${esc(row.name)}</b><span class="slot-teacher cut">${esc(teacher(row))}</span>
       <span class="slot-room">${icon("pin", 12)}<span class="cut">${esc(m.room || "教室待定")}</span></span>`
       }
    </button>`;
    })
    .join("");
  return `<div class="row weeknav">
  <div class="row stepper">
    <button class="icon" data-act="week" data-id="${p.week - 1}" aria-label="上一周" title="上一周（←）" ${p.week === 1 ? "disabled" : ""}>${icon("left", 18)}</button>
    <h1>第 ${p.week} 周</h1>
    <button class="icon" data-act="week" data-id="${p.week + 1}" aria-label="下一周" title="下一周（→）" ${p.week === cat.maxWeek ? "disabled" : ""}>${icon("right", 18)}</button>
  </div>
  <span class="muted hours">共 ${p.weekly[p.week - 1]} 节</span>
  <nav class="row bars" aria-label="各周课时">${weekBars}</nav></div>
  <div class="timetable scroll grow">
    <div class="grid" style="--periods:${cat.periods}">
      <div class="weekday corner" style="grid-area:1/1">节次</div>${positions}${grid}${cards}
    </div>
    ${!cards ? empty(p.selected.length ? "这周没有排课" : "还没有选择课程", p.selected.length ? "上方可以切换教学周" : "勾选左侧课程即可预览课表") : ""}
  </div>`;
}
export function bookCard(b, c, i) {
  return `<article class="book ${tone(c.group)}">
   <div class="spine"><span>${esc(b.name)}</span><i></i><small>${esc(b.edition)}</small></div>
   <div class="grow"><h3>${esc(b.name)}</h3><p>${esc([b.author, b.edition].filter(Boolean).join(" · "))}</p>
      <p>${esc([b.publisher, b.date].filter(Boolean).join(" · "))}</p>
      ${b.isbn ? `<button class="flat isbn" data-act="copy" data-id="${b.isbn}" title="复制 ISBN">ISBN ${b.isbn} ${icon("copy", 13)}</button>` : ""}
      ${i != null ? `<button data-act="detail" data-id="${c.id}" class="flat link">${esc(c.name)} ${icon("right", 14)}</button>` : ""}
   </div>
  </article>`;
}
function library(s) {
  const isBook = s.view === "books";
  let rows = visibleIds(s).map((id) => s.catalog.rows[id]);
  const types = [...new Set(s.catalog.rows.map((c) => c.type).filter(Boolean))];
  if (s.type) rows = rows.filter((c) => c.type === s.type);
  const books = new Map();
  for (const c of rows)
    for (const b of c.books) {
      const key = b.isbn || b.name;
      if (!books.has(key) || s.chosen.has(c.id)) books.set(key, { c, b });
    }
  const toolbar = `<div class="row libtools">
    <h1>${isBook ? "课程教材" : "教学班"}</h1><span class="muted">${isBook ? books.size + " 种" : rows.length + " 个"}</span>
    <select id="type" class="right" aria-label="课程类型"><option value="">全部类型</option>${types.map((t) => `<option ${t === s.type ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
  </div>`;
  if (isBook)
    return (
      toolbar +
      `<div class="scroll grow">${books.size ? `<div class="books">${[...books.values()].map(({ b, c }, i) => bookCard(b, c, i)).join("")}</div><p class="muted">仅列出教务系统中已提供的教材信息。</p>` : empty("没有匹配的教材", "检查当前筛选条件，或同步教务时勾选读取教材。", "book")}</div>`
    );
  return (
    toolbar +
    `<div class="scroll grow tablewrap">${
      !rows.length
        ? empty("没有匹配的教学班", "检查左侧搜索词或课程类型", "list")
        : `<table>
    <thead><tr><th>课程名称</th><th>教师</th><th>学分</th><th>上课安排</th><th>操作</th></tr></thead>
    <tbody>${rows
      .map(
        (
          c,
        ) => `<tr data-act="detail" data-id="${c.id}" class="${s.clash.has(c.id) ? "clashing" : ""}">
      <td><button class="flat title-link">${dot(c.group)}${esc(c.name)}</button><small>${esc(c.type)} · ${esc(c.code)}</small></td>
      <td>${esc(teacher(c))}</td><td>${esc(c.credit)}</td>
      <td class="time-cell" title="${esc(meetingText(c))}">${c.meetings.map((m) => `<div>${when(m)} <span class="muted">${weeks(m)}</span>　${esc(m.room)}</div>`).join("") || esc(c.rawTime) || "时间待定"}</td>
      <td><button class="pick ${s.chosen.has(c.id) ? "added" : ""}" data-act="pick" data-id="${c.id}" ${s.bid.groups[c.group].locked || s.rules?.disabled?.includes(c.id) ? "disabled" : ""}>${s.chosen.has(c.id) ? icon("check", 14) + "已选" : s.catalog.groups[c.group].ids.some((id) => s.chosen.has(id)) ? "换班" : "加入"}</button></td>
    </tr>`,
      )
      .join("")}</tbody>
    </table>`
    }</div>`
  );
}
export function draw(s, { keep = true, weekOnly = false } = {}) {
  topbar(s);
  if (s.view === "duo") {
    return drawDuo(s, keep);
  }
  if (!s.catalog) {
    $("#content").innerHTML =
      s.view === "bid"
        ? bidPage(s)
        : `<div class="center welcome"><img src="app.svg" width="64" alt=""><h1>开始安排课程</h1><p>登录福大教务系统读取课程，或导入之前保存的课程 JSON。</p><div class="row"><button class="primary" data-act="sync">同步最新选课</button><button data-act="import">导入课程</button></div></div>`;
    $("#search").disabled = true;
    return;
  }
  $("#search").disabled = false;
  if (!weekOnly) sidebar(s);
  const scroll = keep ? $("#content .scroll")?.scrollTop || 0 : 0;
  $("#content").innerHTML =
    s.view === "board" ? board(s) : s.view === "bid" ? bidPage(s) : library(s);
  $("#content .scroll").scrollTop = scroll;
  $(".week.now")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
