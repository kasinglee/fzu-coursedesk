import {
  $,
  esc,
  icon,
  days,
  periods,
  range,
  when,
  weeks,
  teacher,
  empty,
} from "./common.mjs";

const preference = "duo-accounts";
const direction = ["左", "右"];
const color = ["blue", "mint"];
const visibleWeek = (s) => s.duo.weeks[s.duoWeek - 1];

function person(a, i) {
  return `<span class="owner ${color[i]}"><i>${direction[i]}</i><span class="cut">${esc(a.name)}</span></span>`;
}
function chooser(s, i) {
  const profile = s.duo.profiles[i];
  if (!profile)
    return `<button class="add-person" data-act="addAccount">${icon("plus", 15)}添加第二个账号</button>`;
  const opts = s.accounts
    .map(
      (a) =>
        `<option value="${esc(a.id)}" ${a.id === profile.account ? "selected" : ""}>${esc(a.name)}</option>`,
    )
    .join("");
  return `<label class="person-picker row ${color[i]}" title="${direction[i]}侧 · ${esc(profile.name)}">
 <i>${direction[i]}</i><select data-duo-side="${i}" aria-label="${direction[i]}侧账号">${opts}</select>${icon("down", 14)}</label>`;
}
function toolbar(s) {
  const d = s.duo;
  const max = Math.max(1, ...d.weeks.flatMap((w) => w.counts));
  const bars = d.weeks
    .map((w, i) => {
      const text =
        `第 ${i + 1} 周　` +
        d.profiles
          .map((a, n) => (a ? `${a.name} ${w.counts[n]} 节` : ""))
          .filter(Boolean)
          .join("　");
      const values = w.counts
        .map(
          (n, side) =>
            `<i class="${color[side]}" style="height:${Math.max(2, Math.round((n * 17) / max))}px"></i>`,
        )
        .join("");
      return `<button class="week ${s.duoWeek === i + 1 ? "now" : ""}" data-act="duoWeek" data-id="${i + 1}" title="${esc(text)}" aria-label="${esc(text)}" aria-pressed="${s.duoWeek === i + 1}"><span>${values}</span>${i + 1}</button>`;
    })
    .join("");
  return `<div class="row weeknav duo-toolbar">
  <div class="row people">${chooser(s, 0)}<button class="icon" data-act="duoSwap" aria-label="交换左右账号" title="交换左右账号" ${d.profiles[1] ? "" : "disabled"}>${icon("swap", 17)}</button>${chooser(s, 1)}</div>
  <div class="row stepper">
  <button class="icon" data-act="duoWeek" data-id="${s.duoWeek - 1}" aria-label="上一周" ${s.duoWeek === 1 ? "disabled" : ""}>${icon("left", 18)}</button>
  <h1>第 ${s.duoWeek} 周</h1>
  <button class="icon" data-act="duoWeek" data-id="${s.duoWeek + 1}" aria-label="下一周" ${s.duoWeek === d.weeks.length ? "disabled" : ""}>${icon("right", 18)}</button>
  </div><nav class="row bars" aria-label="两人每周课时">${bars}</nav></div>`;
}
function notice(s) {
  const d = s.duo;
  const notices = [];
  if (d.differentTerms)
    notices.push(
      `两份课表学期不同，按周次对照，暂不合并。<button class="link flat" data-act="duoSources">更换课表</button>`,
    );
  d.profiles.forEach((a, i) => {
    if (!a) {
      notices.push("添加第二个账号并同步或导入课表，即可查看两个人的安排。");
      return;
    }
    if (!d.sides[i].count) {
      const message = a.sheet ? "尚未勾选课程" : "还没有课表";
      notices.push(
        `${esc(a.name)}${message} <button class="flat link" data-act="duoSingle" data-id="${i}">进入个人课表 ${icon("arrow", 13)}</button>`,
      );
    }
  });
  return notices.length
    ? `<div class="duo-notice row">${icon("layers")}${notices.map((n) => `<span>${n}</span>`).join("")}</div>`
    : "";
}
function card(s, c, index) {
  const { profiles, sides } = s.duo;
  const owners = [0, 1].filter((i) => c.items[i].length);
  const first = owners[0],
    shared = owners.length === 2,
    overlap = c.items[first].length > 1;
  const list = c.items[first].map((n) => sides[first].lessons[n]);
  const startCol = (c.day - 1) * 2 + 2 + (c.half ? first : 0);
  const title = owners
    .flatMap((i) =>
      c.items[i].map((id) => {
        const row = sides[i].lessons[id];
        return `${direction[i]} · ${profiles[i].name}　${row.name}　${teacher(row)}　${when(row.meeting)}　${weeks(row.meeting)}　${row.meeting.room}`;
      }),
    )
    .join("\n");
  const rooms = owners.map(
    (i) => sides[i].lessons[c.items[i][0]].meeting.room || "教室待定",
  );
  const room =
    shared && rooms[0] !== rooms[1]
      ? `左 ${rooms[0]} · 右 ${rooms[1]}`
      : rooms[0];
  const kind = shared ? "both" : first ? "right" : "left";
  const name = list.map((r) => r.name).join(" / ");
  const caption = overlap ? `${list.length} 门课重叠` : teacher(list[0]);
  return `<button class="slot pair-card ${shared ? "tone2" : first ? "tone1" : "tone0"} ${c.half ? "half" : ""} ${c.start === c.end ? "short" : ""} ${overlap ? "personal-clash" : ""}" data-owner="${kind}" data-act="duoDetail" data-id="${index}"
 style="grid-area:${c.start + 1}/${startCol}/${c.end + 2}/span ${c.half ? 1 : 2}" title="${esc(title)}" aria-label="${esc(title)}">
 <span class="card-owners">${owners.map((i) => person(profiles[i], i)).join("")}${shared ? `<span class="together">${icon("people", 13)}同课</span>` : ""}</span>
 <b class="slot-name">${esc(name)}</b>
 <span class="slot-teacher cut ${overlap ? "danger" : ""}">${esc(caption)}</span>
 ${overlap ? "" : `<span class="slot-room">${icon("pin", 11)}<span class="cut">${esc(room)}</span></span>`}
 </button>`;
}
function grid(s) {
  const count = s.duo.periods;
  const { cards } = visibleWeek(s);
  const rows = Array.from(
    { length: count },
    (_, i) =>
      `<div class="period ${[4, 8].includes(i) ? "gap" : ""}" style="grid-area:${i + 2}/1"><b>${String(i + 1).padStart(2, "0")}</b><small>${periods[i + 1]?.slice(0, 5) || ""}</small></div>`,
  ).join("");
  const cols = days
    .slice(1)
    .map((day, i) => {
      const x = i * 2 + 2;
      return (
        `<div class="weekday" style="grid-area:1/${x}/2/span 2">${day}</div>` +
        Array.from(
          { length: count },
          (_, j) =>
            `<div class="cell ${[4, 8].includes(j) ? "gap" : ""}" style="grid-area:${j + 2}/${x}/auto/span 2"></div>`,
        ).join("")
      );
    })
    .join("");
  return `<div class="scroll grow timetable"><div class="grid pair-grid" style="--periods:${count}"><div class="weekday corner" style="grid-area:1/1">节次</div>
 ${rows}${cols}${cards.map((c, i) => card(s, c, i)).join("")}</div>
 ${!cards.length ? empty("本周暂无已排课程", "可以切换教学周或选择其他课表", "calendar") : ""}</div>`;
}
function footer(s) {
  const { profiles, sides, differentTerms } = s.duo,
    w = visibleWeek(s);
  const totals = profiles
    .map((a, i) =>
      a
        ? `<span class="row person-count">${person(a, i)}<b>${w.counts[i]} 节</b></span>`
        : "",
    )
    .join("");
  const issues = sides.reduce(
    (n, a, i) => n + a.pending.length + w.conflicts[i],
    0,
  );
  const term = differentTerms ? "不同学期" : sides[0].term || sides[1].term;
  return `${totals}${profiles[1] ? `<span class="shared-stat row" title="另有 ${w.different} 节两人同时上不同的课">${icon("people", 15)}同课 ${w.shared} 节</span>` : ""}
 ${issues ? `<button class="flat danger" data-act="duoIssues">${icon("warn", 14)}冲突或待定</button>` : ""}
 <button class="right flat duo-sources" data-act="duoSources" title="选择两侧课表，仅影响双人视图">${icon("layers", 14)}<span class="cut">${esc(term)}</span> 切换课表 ${icon("down", 13)}</button>`;
}
export function drawDuo(s, keep) {
  const target = $("#content");
  const top = keep ? $(".timetable")?.scrollTop || 0 : 0;
  if (!s.duo) {
    target.innerHTML = '<div class="center">正在读取课表…</div>';
    $("#statusline").innerHTML = "";
    return;
  }
  target.innerHTML = toolbar(s) + notice(s) + grid(s);
  $("#statusline").innerHTML = footer(s);
  $(".timetable").scrollTop = top;
  $(".week.now")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function detail(s, n, show) {
  const w = visibleWeek(s),
    c = w.cards[n],
    d = s.duo;
  const matching = w.cards.filter(
    (k) => k.day === c.day && k.start <= c.end && k.end >= c.start,
  );
  const sections = d.profiles
    .map((a, i) => {
      if (!a) return "";
      const ids = new Set(matching.flatMap((k) => k.items[i]));
      const list = [...ids]
        .map((id) => {
          const r = d.sides[i].lessons[id],
            m = r.meeting;
          return `<div class="duo-subject"><h3>${esc(r.name)}</h3><p>${esc(teacher(r))}　${esc(r.credit ? r.credit + " 学分" : "")}　${esc(r.code)}</p>
       <p>${when(m)}　${weeks(m)}</p><p>${icon("pin", 13)} ${esc(m.room || "教室待定")}</p>${r.notes ? `<p class="muted">${esc(r.notes)}</p>` : ""}</div>`;
        })
        .join("");
      return `<article class="panel"><div class="row">${person(a, i)}<span class="right muted">${esc(d.sides[i].term)}</span></div>${list || `<p class="muted">${a.sheet ? "这个时段没有已排课程" : "还没有课表"}</p>`}</article>`;
    })
    .join("");
  show(
    "duo-detail",
    `第 ${s.duoWeek} 周 · ${days[c.day]} ${range(c.start, c.end)} 节`,
    sections,
    '<button data-act="close" class="right">关闭</button>',
  );
}
function sources(s, show) {
  const body = s.duo.profiles
    .map((a, i) => {
      if (!a) return "";
      const options = a.entries
        .map(
          (e, n) =>
            `<button class="option ${e.id === a.sheet ? "active" : ""}" data-act="duoSheet" data-id="${i},${n}"><span class="row"><b class="cut">${esc(e.term || e.source || "本地课程")}</b>${e.id === a.current ? '<small class="muted">个人当前课表</small>' : ""}${e.id === a.sheet ? '<span class="added right">对照中</span>' : ""}</span><span class="muted">${esc(e.source)} · ${e.count} 门 · ${esc(e.time || new Date(e.created).toLocaleString())}</span></button>`,
        )
        .join("");
      return `<section class="duo-source"><div class="row">${person(a, i)}<button class="flat link right" data-act="duoSingle" data-id="${i}">进入个人课表 ${icon("arrow", 13)}</button></div>${options || '<p class="muted">尚无课程数据</p>'}</section>`;
    })
    .join("");
  show(
    "duo-detail",
    "选择用于对照的课表",
    body,
    '<button data-act="close" class="right">完成</button>',
    "这里只改变双人视图，保留各自的勾选、周次和投分草稿。",
  );
}
function issues(s, show) {
  const w = visibleWeek(s);
  show(
    "duo-detail",
    "个人冲突和待定时间",
    s.duo.profiles
      .map((a, i) => {
        if (!a) return "";
        const pending = s.duo.sides[i].pending;
        const overlap = w.cards
          .map((c, n) =>
            c.items[i].length > 1
              ? `<button class="row-link" data-act="duoDetail" data-id="${n}">${when(c)} · ${esc(c.items[i].map((id) => s.duo.sides[i].lessons[id].name).join(" / "))} ${icon("right")}</button>`
              : "",
          )
          .join("");
        return `<article class="panel">${person(a, i)}${overlap || "<p>本周没有个人时间冲突</p>"}${pending.length ? `<p class="muted">学期内时间待定的课程有 ${esc(pending.join("、"))}。</p>` : ""}</article>`;
      })
      .join(""),
  );
}

function preferenceFor(s) {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(preference));
  } catch {}
  const ids = s.accounts.map((a) => a.id);
  const left = ids.includes(saved?.[0]) ? saved[0] : ids[0];
  const right =
    ids.includes(saved?.[1]) && saved[1] !== left
      ? saved[1]
      : ids.find((a) => a !== left);
  return [left, right].map((account) => (account ? { account } : null));
}

export function duoActions(s, show, close, draw, reset) {
  const selected = () =>
    s.duo.profiles.map((p) =>
      p ? { account: p.account, sheet: p.sheet } : null,
    );
  const load = async (sides, enter = false) => {
    const ticket = (s.duoRequest = Symbol());
    const previous = s.view;
    if (enter) {
      close();
      s.view = "duo";
      s.duo = null;
      draw(s);
    }
    try {
      const model = await window.courses.duo(sides);
      if (s.duoRequest !== ticket || s.view !== "duo") return;
      const active = model.profiles.findIndex(
        (p) => p?.account === s.account.id,
      );
      const week = enter
        ? model.sides[active]?.week ||
          model.sides[0].week ||
          model.sides[1].week
        : s.duoWeek;
      s.duoWeek = Math.min(Math.max(1, week || 1), model.weeks.length);
      s.duo = model;
      localStorage.setItem(
        preference,
        JSON.stringify(model.profiles.map((a) => a?.account ?? null)),
      );
      draw(s, { keep: !enter });
    } catch (e) {
      if (s.duoRequest === ticket && s.view === "duo") {
        if (enter) s.view = previous === "duo" ? "board" : previous;
        draw(s);
        throw e;
      }
    }
  };
  const swap = () => {
    if (s.duo?.profiles[1]) return load(selected().reverse());
  };
  return {
    duo: () => load(preferenceFor(s), true),
    duoSelect: ({ side, id }) => {
      const pair = selected();
      if (pair[1 - side]?.account === id) return swap();
      pair[side] = { account: id };
      return load(pair);
    },
    duoSwap: swap,
    duoWeek: (n) => {
      if (!s.duo) return;
      s.duoWeek = Math.max(1, Math.min(s.duo.weeks.length, +n));
      draw(s);
    },
    duoSources: () => sources(s, show),
    duoIssues: () => issues(s, show),
    duoDetail: (id) => detail(s, +id, show),
    duoSheet: (value) => {
      const [i, n] = value.split(",").map(Number);
      const sides = selected();
      sides[i].sheet = s.duo.profiles[i].entries[n].id;
      close();
      return load(sides);
    },
    duoSingle: async (id) => {
      const person = s.duo.profiles[+id];
      if (person.account !== s.account.id && s.connected) {
        show(
          "confirm",
          "切换个人账号？",
          "切换将断开当前教务会话，投分草稿会保留。",
          `<button class="right" data-act="close">取消</button><button class="primary" data-act="switchAccount" data-id="${s.accounts.findIndex((a) => a.id === person.account)}">切换账号</button>`,
        );
        return;
      }
      close();
      if (person.account !== s.account.id)
        reset(await window.courses.switchAccount(person.account));
      else {
        s.view = "board";
        draw(s, { keep: false });
      }
    },
  };
}
