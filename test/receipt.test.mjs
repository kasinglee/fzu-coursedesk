import { test } from "node:test";
import assert from "node:assert/strict";
import { intent, readBack, reconcileReceipt } from "./rust-command.mjs";

const key = (name) => name + "|必修|老师|20/1|周一|";
const rules = {
  live: true,
  term: "2026–2027 学年 · 第二学期",
  round: 1,
  locked: [0],
  original: [
    [key("中选"), true, "", ""],
    [key("换出"), true, "8", ""],
    [key("预选"), false, "", ""],
    [key("其他"), false, "", ""],
  ],
};
const order = intent(rules, [{ id: 2, score: 32, material: "自行购买" }]);
const snapshot = {
  actionable: true,
  info: "2026-2027学年第2学期 第一轮",
  rows: rules.original
    .map(([key], i) => ({
      key,
      checked: i === 0 || i === 2,
      locked: i === 0,
      score: i === 2 ? "32" : "",
      selected: i === 2 ? "自行购买" : "",
    }))
    .reverse(),
};
test("fresh read matches by class, even after row reordering, while keeping locked rows", () => {
  const result = readBack(order, snapshot);
  assert.equal(result.state, "matched");
  assert.equal(result.results.length, 3);
  assert.equal(result.results[0].found.status, "won");
  assert.equal(order.state, "pending");
});
test("different score, textbook, added course, undone removal are reported", () => {
  const stale = structuredClone(snapshot);
  stale.rows[1].score = "31";
  stale.rows[1].selected = "其他";
  stale.rows[2].checked = stale.rows[0].checked = true;
  const result = readBack(order, stale);
  assert.equal(result.state, "different");
  assert.equal(result.count, 3);
  assert.match(result.results[2].issue, /分数.*教材/);
  assert.equal(result.results[3].found.name, "其他");
});
test("missing reads, paging, duplicates and changed rounds cannot confirm submission", () => {
  for (const changed of [
    null,
    { ...snapshot, paged: true },
    { ...snapshot, info: "第二轮" },
    { ...snapshot, info: "2025-2026学年第一学期" },
    { ...snapshot, rows: snapshot.rows.slice(0, 2) },
    { ...snapshot, rows: snapshot.rows.concat(snapshot.rows[1]) },
  ])
    assert.equal(readBack(order, changed).state, "pending");
});
test("re-opened assignment is rechecked against a fresh official sync", () => {
  const next = {
    ...rules,
    original: snapshot.rows
      .map((r) => [r.key, r.checked, r.score, r.selected])
      .reverse(),
  };
  const sync = { attempt: order.attempt, receipt: order };
  assert.equal(reconcileReceipt(sync, rules).receipt.state, "different");
  const checked = reconcileReceipt(sync, next);
  assert.equal(checked.receipt.state, "matched");
  assert.equal(checked.attempt, undefined);
  assert.equal(checked.receipt.attempt, order.attempt);
});
