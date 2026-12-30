export const $ = (selector) => document.querySelector(selector);
export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const shapes = {
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0",
  moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z",
  monitor:
    "M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M12 18v3m-4 0h8",
  school: "M2 9 12 3l10 6H2Zm3 4v5m5-5v5m4-5v5m5-5v5M2 21h20",
  people:
    "M15 20v-1q0-5-6.5-5T2 19v1M12.5 7.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4a4 4 0 0 1 0 7.5M17 14q5 0.5 5 5v1",
  swap: "M3 7h17m-4-4 4 4-4 4m5 6H4m4-4-4 4 4 4",
  user: "M17 8a5 5 0 1 1-10 0 5 5 0 1 1 10 0M3 21v-1q0-5 9-5t9 5v1",
  bid: "M4 6h16M4 12h16M4 18h16M9 3v6m7 0v6m-8 0v6",
  settings:
    "M10 3h4l.8 2.8 2 .9 2.6-1.1 2 3.5-2.1 1.9v2l2.1 1.9-2 3.5-2.6-1.1-2 .9L14 21h-4l-.8-2.8-2-.9-2.6 1.1-2-3.5L4.7 13v-2L2.6 9.1l2-3.5 2.6 1.1 2-.9ZM15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 1 1 6.6 0",
  search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0M16 16l5 5",
  down: "m6 9 6 6 6-6",
  left: "m15 6-6 6 6 6",
  right: "m9 6 6 6-6 6",
  cloud:
    "M6 17a5 5 0 0 1-.4-10A7 7 0 0 1 19 9a4 4 0 0 1-1 8M12 11v10m-3-3 3 3 3-3",
  book: "M12 6q-4-3-10-2v14q6-1 10 2 4-3 10-2V4q-6-1-10 2v14",
  calendar:
    "M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3M8 3v4m8-4v4M3 10h18M8 14h2m4 0h2m-8 3h2",
  list: "M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2",
  layers: "m2 8 10-5 10 5-10 5zm0 4.5 10 5 10-5M2 17l10 5 10-5",
  export: "M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4",
  open: "M3 18V6q0-2 2-2h5l2 3h7q2 0 2 2M3 19l3-8h16l-3 9H4q-1 0-1-1",
  check: "m5 12 5 5 9-10",
  good: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 12l3 3 5-6",
  warn: "M12 9v4m0 4h.01M10 4 2 18q-1 2 2 2h16q3 0 2-2L14 4q-2-3-4 0",
  pin: "M20 10q0 5-8 12-8-7-8-12a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  close: "m6 6 12 12M18 6 6 18",
  plus: "M12 5v14M5 12h14",
  copy: "M8 8h12v13H8zM4 16V3h11",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  refresh: "M20 11a8 8 0 1 0-2 7M20 5v6h-6",
  file: "M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h6",
  arrow: "M5 12h14m-6-6 6 6-6 6",
};
export function icon(name, size = 16) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${shapes[name]}"/></svg>`;
}
export const days = [
  "",
  "周一",
  "周二",
  "周三",
  "周四",
  "周五",
  "周六",
  "周日",
];
export const periods = [
  "",
  "08:20–09:05",
  "09:15–10:00",
  "10:20–11:05",
  "11:15–12:00",
  "14:00–14:45",
  "14:55–15:40",
  "15:50–16:35",
  "16:45–17:30",
  "19:00–19:45",
  "19:55–20:40",
  "20:50–21:35",
];
export const range = (a, b) => (a === b ? String(a) : a + "–" + b);
export const when = (m) => `${days[m.day]} ${range(m.start, m.end)} 节`;
export const weeks = (m) =>
  range(m.from, m.to) + " 周" + (m.parity ? " · " + m.parity + "周" : "");
export const teacher = (c) => c.teacher || "教师待定";
export function meetingText(c) {
  return (
    c.meetings
      .map((m) => weeks(m) + "  " + when(m) + "  " + m.room)
      .join("\n") ||
    c.rawTime ||
    "时间待定"
  );
}
export function searchText(c) {
  return [
    c.name,
    c.type,
    c.code,
    c.teacher,
    c.rawTime,
    c.notes,
    ...c.meetings.map((m) => m.room),
    ...c.books.flatMap((b) => Object.values(b)),
  ]
    .join(" ")
    .toLowerCase();
}
const palette = [
  3, 4, 2, 0, 5, 1, 6, 4, 3, 7, 0, 1, 2, 6, 5, 1, 0, 4, 3, 0, 5, 1, 2, 7, 6, 4,
];
export const tone = (g) => "tone" + palette[g % palette.length];
export const dot = (g) => `<i class="dot ${tone(g)}"></i>`;
export const empty = (title, detail = "", symbol = "calendar") =>
  `<div class="center blank">${icon(symbol, 36)}<h2>${esc(title)}</h2><span>${esc(detail)}</span></div>`;
export const tabs = (items, active, action) =>
  items
    .map(
      ([value, label, mark]) =>
        `<button data-act="${action}" data-id="${value}" aria-pressed="${active === value}" class="${active === value ? "active" : ""}">${mark ? icon(mark, 17) : ""}${label}</button>`,
    )
    .join("");
export function toast(message, isError = false) {
  const t = $("#toast");
  t.textContent = message;
  t.hidden = false;
  t.classList.toggle("error", isError);
  clearTimeout(toast.timer);
  toast.timer = setTimeout(
    () => {
      t.hidden = true;
    },
    isError ? 6000 : 2600,
  );
}
