import { $, esc, icon, periods, when, weeks } from "./common.mjs";

function handle(s, i) {
  const pair = s.view === "duo";
  const p = pair ? s.duo.profiles[i] : s.account;
  if (!p || s.bidding) return "";
  const name = pair ? (i ? "右侧选课" : "左侧选课") : "选课";
  const count = pair ? s.duo.sides[i].count : s.plan.count;
  const hours = pair
    ? s.duo.weeks[s.duoWeek - 1].counts[i]
    : s.plan.weekly[s.plan.week - 1];
  const detail =
    pair && !p.sheet
      ? "尚无课表 · 同步或导入"
      : `已选 ${count} 门 · 本周 ${hours} 节`;
  return `<button class="edge-bid ${i ? "mint" : "blue"}" data-act="openRail" data-id="${i}"
       aria-label="${name} · ${esc(p.name)}，${detail}" aria-controls="editor${pair ? " peer-editor" : ""}">
    <span class="edge-copy"><span class="row"><b>${name}</b><span class="cut">${esc(p.name)}</span></span>
    <small>${detail}</small></span>
    <span class="edge-mark">${icon(i ? "left" : "right", 14)}</span>
  </button>`;
}

export function stage(s, body, dock) {
  return `<div class="calendar-stage">
    <div class="timetable grow" data-week="${s.view === "duo" ? s.duoWeek : s.plan.week}">
      <div class="scroll grow">${body}</div>
      ${dock ? `<div class="row" id="statusline">${dock}</div>` : ""}
    </div>
    ${handle(s, 0)}${s.view === "duo" ? handle(s, 1) : ""}
  </div>`;
}

// Float over empty cells. Shorten a pill before making room for it, and
// keep the bottom of a scrolling timetable clear at every scroll position.
function fitDock(table) {
  const dock = table.querySelector("#statusline");
  if (!dock) return;
  dock.style.left = table.querySelector(".period").offsetWidth + 9 + "px";
  const slots = [...table.querySelectorAll(".last-period")].map((el) =>
    el.getBoundingClientRect(),
  );
  const scrolls =
    parseFloat(getComputedStyle(table.querySelector(".grid")).minHeight) >
    table.clientHeight;
  const overlaps = (pill) => {
    const r = pill.getBoundingClientRect();
    return slots.some(
      (slot) => slot.left < r.right + 4 && slot.right > r.left - 4,
    );
  };
  const pills = [...dock.children];
  for (const pill of pills) pill.classList.remove("condensed");
  if (!scrolls) {
    for (const pill of pills.filter(overlaps)) pill.classList.add("condensed");
  }
  const reserve = scrolls || pills.some(overlaps);
  table.classList.toggle("dock-space", reserve);
  if (reserve) for (const pill of pills) pill.classList.remove("condensed");
}

const tableSize = new ResizeObserver((entries) => {
  for (const { target } of entries) if (target.isConnected) fitDock(target);
});
export function observeCalendar() {
  tableSize.disconnect();
  const table = $(".timetable");
  if (table) tableSize.observe(table);
}

function clearPreview(table) {
  table
    .querySelectorAll(".time-marker,.time-hint")
    .forEach((el) => el.remove());
  table
    .querySelectorAll(".time-axis")
    .forEach((el) => el.classList.remove("time-axis"));
}

function previewTimes(source, table, event) {
  const grid = table.querySelector(".grid");
  if (!grid) return;
  const week = Number(table.dataset.week);
  const axes = grid.querySelectorAll(".period");
  const headers = grid.querySelectorAll(".weekday:not(.corner)");
  const span = grid.classList.contains("pair-grid") ? 2 : 1;
  const selected = source.matches(".slot, .bidgroup.selected, .choice.picked");
  const owner = source.closest("#editor, #peer-editor")?.dataset.owner;
  const side = owner === grid.dataset.left ? "left" : "right";
  const lines = new Set();
  const marked = new Map();

  for (const m of JSON.parse(source.dataset.times)) {
    const { day, start, end } = m;
    if (!headers[day - 1] || !axes[end - 1]) continue;

    const scheduled = m.from != null;
    const current =
      !scheduled ||
      (week >= m.from &&
        week <= m.to &&
        (!m.parity || m.parity === (week % 2 ? "单" : "双")));
    const clock =
      periods[start] && periods[end]
        ? periods[start].slice(0, 5) + "–" + periods[end].slice(-5)
        : "";
    lines.add(
      [when(m), clock, scheduled && weeks(m), !current && "非本周"]
        .filter(Boolean)
        .join("  ·  "),
    );
    headers[day - 1].classList.add("time-axis");
    for (let i = start; i <= end; i++) axes[i - 1].classList.add("time-axis");
    const split =
      selected &&
      current &&
      span === 2 &&
      owner &&
      [...grid.querySelectorAll(`.half[data-owner="${side}"]`)].some((el) => {
        const [slot] = JSON.parse(el.dataset.times);
        return slot.day === day && slot.start === start && slot.end === end;
      });
    const area = source.matches(".slot")
      ? source.style.gridArea
      : `${start + 1} / ${(day - 1) * span + 2 + (split && side === "right" ? 1 : 0)} / ${end + 2} / span ${split ? 1 : span}`;
    marked.set(area, current || marked.get(area));
  }
  if (!lines.size) return;
  for (const [area, current] of marked) {
    const marker = document.createElement("div");
    marker.className = current ? "time-marker" : "time-marker other-week";
    marker.classList.toggle("picked-time", selected && current);
    marker.style.gridArea = area;
    grid.append(marker);
  }
  const hint = document.createElement("div");
  hint.className = "time-hint";
  hint.textContent = [...lines].join("\n");
  table.append(hint);
  positionHint(hint, event);
}

function positionHint(hint, {clientX:x, clientY:y}) {
  const rect = hint.parentElement.getBoundingClientRect();
  const w = hint.offsetWidth, h = hint.offsetHeight;
  const dx = x - rect.left, dy = y - rect.top;
  const px = dx + w + 16 < rect.width ? dx + 14 : dx - w - 14;
  const py = dy + h + 16 < rect.height ? dy + 14 : dy - h - 14;
  hint.style.transform = `translate(${Math.max(6,Math.min(px,rect.width-w-8))}px,${Math.max(6,Math.min(py,rect.height-h-8))}px)`;
}
document.addEventListener("pointermove", event => {
  const hint = $(".timetable .time-hint");
  if(hint) positionHint(hint,event);
});
window.addEventListener("blur", () => {
  const table = $(".timetable");
  if(table) clearPreview(table);
});

for (const type of ["pointerover", "pointerout"]) {
  document.addEventListener(type, (event) => {
    const source = event.target.closest("[data-times]");
    if (!source || event.relatedTarget?.closest?.("[data-times]") === source)
      return;
    const table = $(".timetable");
    if (!table) return;
    clearPreview(table);
    if (type === "pointerover") previewTimes(source, table, event);
  });
}
