import test from "node:test";
import assert from "node:assert/strict";
import { compatible, reconcile, normalizeTerm } from "./rust-command.mjs";

const term = "2026–2027 学年 · 第二学期";
const rows = [
  {
    kcdm: "A",
    teacher: "黄",
    course_name: "软件",
    time_info: "01-16 星期1:1-2节",
  },
  {
    kcdm: "A",
    teacher: "陈",
    course_name: "软件",
    time_info: "01-16 星期2:1-2节",
  },
  {
    kcdm: "B",
    teacher: "林",
    course_name: "设计",
    time_info: "01-16 星期3:1-2节",
  },
];
const old = () => ({
  data: { term, courses: structuredClone(rows) },
  selection: {
    selected_orders: [1, 2],
    current_week: 8,
    rules: {
      live: true,
      round: 1,
      original: rows.map(() => ["", false, "", ""]),
    },
    draft: { scores: { 0: "35", 1: "80" }, materials: { 0: "自行购买" } },
  },
});
const fresh = () => ({
  rules: {
    live: true,
    locked: [],
    disabled: [],
    round: 1,
    materials: { 2: ["自行购买"] },
  },
  draft: { scores: {}, materials: {} },
  selected: [],
});
test("merge preserves section and score across different group and row ordering", () => {
  const older = old(),
    edit = fresh();
  const data = { term, courses: [rows[2], rows[0], rows[1]] };
  const result = reconcile(older, data, edit);
  assert.deepEqual(result.selected, [0, 2]);
  assert.deepEqual(result.draft, {
    scores: { 0: "80", 1: "35" },
    materials: { 1: "自行购买" },
  });
  assert.deepEqual(result.tips, []);
  assert.equal(result.week, 8);
  assert.deepEqual(older, old());
  assert.deepEqual(edit, fresh());
});
test("different terms, changed rounds and ambiguous sections never inherit a class index", () => {
  const older = old(),
    edit = fresh(),
    data = { term, courses: structuredClone(rows) };
  normalizeTerm(data);
  assert.equal(compatible(older, data, edit.rules), true);
  assert.equal(compatible(older, data, { ...edit.rules, round: 2 }), false);
  assert.equal(
    compatible(older, { ...data, term: "2026-2027学年第一学期" }, edit.rules),
    false,
  );
  assert.equal(compatible(older, { courses: [rows[0]] }, edit.rules), false);
  data.courses[1].time_info = "调整";
  const changed = reconcile(older, data, edit);
  assert.deepEqual(changed.selected, [2]);
  assert.equal(changed.tips.length, 1);
  const ambiguous = reconcile(
    older,
    { term, courses: [...rows, rows[1]] },
    edit,
  );
  assert.deepEqual(ambiguous.selected, [2]);
  assert.equal(ambiguous.tips.length, 1);
});
test("new official choice, locked and disabled rows, removed courses and changed materials", () => {
  const incoming = fresh(),
    prior = old();
  incoming.selected = [0];
  incoming.draft.scores[0] = "16";
  const clash = reconcile(prior, { term, courses: rows }, incoming);
  assert.deepEqual(clash.selected, [0, 2]);
  assert.equal(clash.draft.scores[0], "16");
  assert.match(clash.tips[0], /官网和本机/);
  const locked = fresh();
  locked.selected = [0];
  locked.rules.locked = [0];
  locked.rules.disabled = [2];
  const blocked = reconcile(prior, { term, courses: rows }, locked);
  assert.deepEqual(blocked.selected, [0]);
  assert.equal(blocked.tips.length, 2);
  const material = fresh();
  material.rules.materials = { 1: ["其他渠道"] };
  const missing = reconcile(
    prior,
    { term, courses: rows.slice(0, 2) },
    material,
  );
  assert.equal(missing.tips.length, 2);
  // A retired choice needs review, even if the device has another default.
  assert.deepEqual(missing.draft.materials, { 0: "" });
  assert.equal(missing.draft.scores[0], "35");
});
test("an explicitly cleared selection stays cleared, the server wins when the user has not edited", () => {
  const prior = old(),
    incoming = fresh();
  prior.selection.rules.original[1] = ["", true, "35", "自行购买"];
  prior.selection.rules.original[2] = ["", true, "80", ""];
  prior.selection.selected_orders = [1];
  incoming.selected = [2];
  incoming.draft.scores = { 1: "80" };
  const result = reconcile(prior, { term, courses: rows }, incoming);
  assert.deepEqual(result.selected, []);
  assert.equal(result.tips.length, 1);
  assert.match(result.tips[0], /官网记录已更新/);
});
