import { session, current, previous, load, fixtures } from "./versions.mjs";
import assert from "node:assert/strict";
import { readFile, writeFile, readdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isDeepStrictEqual } from "node:util";

const old = await session(previous),
  next = await session(current);
const [drafts, receipt, form, oldUI] = await Promise.all(
  [
    "desktop/drafts.mjs",
    "desktop/receipt.mjs",
    "desktop/form.mjs",
    "ui/course-sync.mjs",
  ].map((f) => load(previous, f)),
);
const sum = {};
let comparisons = 0;
function normalize(value, side) {
  return JSON.parse(
    JSON.stringify(value, (k, v) => {
      if (typeof v === "string" && side.ids.has(v)) return side.ids.get(v);
      if (
        [
          "created",
          "createdAt",
          "attempt",
          "checked",
          "refreshed",
          "lastSync",
        ].includes(k) &&
        typeof v === "number"
      )
        return "<time>";
      if (k === "revision") return undefined;
      return v;
    }),
  );
}
function compare(group, l, r) {
  const x = normalize(l, old),
    y = normalize(r, next);
  if (!isDeepStrictEqual(x, y)) {
    const pathOf = (l, r, path = "") => {
      if (l && r && typeof l === "object" && typeof r === "object") {
        for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
          if (!isDeepStrictEqual(l[k], r[k]))
            return pathOf(l[k], r[k], path + "." + k);
        }
      }
      return [
        path,
        JSON.stringify(l)?.slice(0, 150),
        JSON.stringify(r)?.slice(0, 150),
      ];
    };
    throw Error(
      group + " #" + comparisons + " differs " + JSON.stringify(pathOf(x, y)),
    );
  }
  comparisons++;
  sum[group] = (sum[group] || 0) + 1;
}
async function both(label, fn) {
  const a = await fn(old, true),
    b = await fn(next, false);
  compare(label, a, b);
}
const pure = (method, args) => next.engine.run("domain", { method, args });
const store = async (ctx) =>
  JSON.parse(
    await readFile(
      join(
        ctx.lib.folder(ctx.lib.index.current),
        "courses_flat_selection.json",
      ),
      "utf8",
    ),
  );
let seed = 240310;
const rnd = (n) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % n;
};
try {
  const { data, rules, draft, selected } = fixtures();
  await both("load", (x) => x.lib.view());
  await both("accounts", (x) => x.api("list_accounts"));
  await both("sheets", (x) =>
    x.api("list_sheets", { accountId: x.scope.accountId }),
  );
  for (const ctx of ["scope", "other"]) {
    for (const name of [
      "get_selection",
      "get_results",
      "list_teachers",
      "list_courses",
    ])
      await both("query", (x) => x.api(name, { ...x[ctx] }));
  }
  for (let i = 0; i < 35; i++)
    await both("details", (x) =>
      x.api("get_class_details", { ...x.scope, classId: i }),
    );
  for (const query of [
    { offset: 4, limit: 6 },
    { teacher: "李老师" },
    { query: "demo1" },
    { selectedOnly: true },
    { query: "不存在" },
    { offset: 99 },
  ])
    for (const name of ["list_courses", "list_teachers"])
      await both("filter", (x) => x.api(name, { ...x.scope, ...query }));
  for (let week = 1; week <= 16; week++) {
    await both("weeks", (x) => x.api("get_timetable", { ...x.scope, week }));
    await both("weeks", (x) =>
      x.api("get_timetable", { ...x.scope, week, day: (week % 7) + 1 }),
    );
    await both("compare", (x) =>
      x.api("compare_timetables", { week, left: x.scope, right: x.other }),
    );
  }
  await both("duo", (x) => x.accounts.compare(x.sides));
  const savedScope = async (x) => ({
    ...x.scope,
    revision: (await x.api("get_selection", x.scope)).revision,
  });
  const before = [await savedScope(old), await savedScope(next)];
  for (const changes of [
    [{ classId: 1, material: null }],
    [{ classId: 1, score: 140 }],
    [{ classId: 1, score: 0 }],
    [{ classId: 7, score: 320 }],
    [{ classId: 8, selected: false }],
    [{ classId: 34, selected: true }],
    [{ classId: 12, score: 3 }],
    [{ classId: 1, material: "未知" }],
    [
      { classId: 1, score: 3 },
      { classId: 1, score: 4 },
    ],
    [{ classId: 100, selected: true }],
    [{ classId: 23, selected: true }],
    [{ classId: 3, score: null }],
  ]) {
    await both("preview", async (x, base) => {
      try {
        return await x.api("preview_changes", {
          ...before[base ? 0 : 1],
          changes,
        });
      } catch (e) {
        return { error: e.message };
      }
    });
  }
  await both("unchangedAfterPreview", store);
  await both("mcpSave", (x, base) =>
    x.api("save_selection", {
      ...before[base ? 0 : 1],
      changes: [
        { classId: 2, score: 36 },
        { classId: 7, score: 3 },
      ],
    }),
  );
  await both("disk", store);
  for (const [i, x] of [old, next].entries())
    await assert.rejects(
      x.api("save_selection", {
        ...before[i],
        changes: [{ classId: 3, score: 33 }],
      }),
      /已变化/,
    );
  for (let n = 0; n < 110; n++) {
    const selected = Array.from({ length: 1 + rnd(22) }, () => rnd(35));
    const week = 1 + rnd(16);
    const d = structuredClone(draft);
    d.scores[rnd(10)] = ["", "0", "1", "0.5", "90", "15", "320", "321"][rnd(8)];
    await both("uiSave", async (x) => {
      const plan = await x.lib.change({
        id: x.lib.index.current,
        selected,
        week,
        draft: d,
      });
      return { plan, bid: x.lib.current.bid };
    });
    await both("disk", store);
    if (n % 10 === 0)
      await both("reopen", (x) => x.lib.open(x.lib.index.current));
  }
  for (const format of [
    "flat",
    "merged",
    "selection",
    "csv",
    "html",
    "md",
    "txt",
  ]) {
    await both("export", async (x) => {
      const { dir } = await x.lib.exportTo(x.profile, [format], false);
      return Promise.all(
        (await readdir(dir)).sort().map(async (file) => {
          const raw = await readFile(join(dir, file), "utf8");
          return [file, file.endsWith(".json") ? JSON.parse(raw) : raw];
        }),
      );
    });
  }
  const read = async (x) => x.lib.current;
  const second = next.engine.fork();
  const target = next.accounts.libraryFor(next.other.accountId, second);
  await target.init([]);
  const first = next.lib.current;
  const other = target.current;
  for (const [i, type] of [
    null,
    selected,
    [0, 3, 7],
    [34, 1, 2, 3],
  ].entries()) {
    const types = new Set(
      i === 2 ? ["必修/学科必修"] : ["必修/学科必修", "选修/专业选修"],
    );
    for (const invert of [true, false]) {
      const src = invert ? other : first,
        dst = invert ? first : other;
      const expected = oldUI.copyPlan(src, dst, types, type && new Set(type));
      const from = invert ? target : next.lib,
        to = invert ? next.lib : target;
      const actual = await next.accounts.command("copy_plan", {
        from: from.loadedId,
        to: to.loadedId,
        types: [...types],
        before: type,
        sourceSlot: from.engine.slot,
        targetSlot: to.engine.slot,
      });
      compare("copy", expected, actual);
    }
  }
  second.close();
  const records = data.courses;
  const snapshot = {
    info: "必修课积分：总分140分，当前可用积分：120分；选修课积分：总分320分，当前可用积分：320分",
    rows: rules.original.map(([key, checked, score, selected], i) => ({
      key,
      checked,
      score,
      selected,
      pool: i < 7 ? 0 : 1,
      limit: 3,
      options: rules.materials[i] || [],
      disabled: i === 34,
    })),
  };
  for (const flag of ["same", "badkey", "badscore", "locked", "dupe", "null"]) {
    const v = structuredClone(snapshot);
    if (flag === "badkey") v.rows[2].key = "changed";
    if (flag === "badscore") v.rows[3].score = "a";
    if (flag === "locked") v.rows[3].locked = true;
    if (flag === "dupe") v.info += v.info;
    if (flag === "null") v.rows[3].pool = null;
    compare(
      "form",
      form.mapForm(v, records),
      await pure("map_form", { snapshot: v, records }),
    );
  }
  for (let i = 0; i < 32; i++) {
    const base = {
      data,
      selection: { rules, draft, selected_orders: selected, current_week: 8 },
    };
    const edit = {
      rules: structuredClone(rules),
      draft: { scores: {}, materials: {} },
      selected: [3],
    };
    const rows = structuredClone(data);
    if (i % 2) rows.courses.reverse();
    if (i % 3 === 1) rows.courses.splice(0, 1);
    if (i % 4 === 1) edit.rules.disabled = [1, 3, 5, 7];
    if (i % 5 === 1) edit.rules.locked = [4];
    if (i % 6 === 1) rows.courses[1].teacher = "替代老师";
    if (i % 7 === 1) rows.courses.push({ ...rows.courses[1] });
    compare(
      "reconcile",
      drafts.reconcile(base, rows, edit),
      await pure("reconcile", { old: base, data: rows, edit }),
    );
  }
  const picks = selected.map((id) => ({
    id,
    score: 10,
    material: id === 1 ? "自行购买" : null,
  }));
  const order = receipt.intent(rules, picks);
  compare("intent", order, await pure("intent", { rules, picks }));
  for (let i = 0; i < 30; i++) {
    const fresh = structuredClone(snapshot);
    fresh.actionable = true;
    if (i % 3 === 0) fresh.rows.reverse();
    if (i % 4 === 0) fresh.rows.splice(0, 2);
    if (i % 5 === 1) fresh.paged = true;
    if (i % 6 === 1) fresh.rows[1].checked = true;
    if (i % 7 === 1) fresh.rows.push({ ...fresh.rows[2] });
    if (i === 13) fresh.info = "第二轮";
    compare(
      "receipt",
      receipt.readBack(order, fresh),
      await pure("read_back", { order, snapshot: fresh }),
    );
  }
  const result = { data, edit: { rules, draft, selected } };
  for (const op of ["new", "same", "change", "preview", "next"]) {
    const change = structuredClone(result);
    if (op === "change") change.data.courses[1].max_students = "120";
    if (op === "preview") delete change.edit;
    if (op === "next") change.data.term = "2027–2028 学年 · 第一学期";
    await both("sync", async (x, isOld) => {
      const r = isOld
        ? await drafts.syncLatest(x.lib, structuredClone(change))
        : await x.lib.syncLatest(change);
      x.ids.set(x.lib.index.current, "sync-" + op);
      return { r, view: x.lib.view(), disk: await store(x) };
    });
  }
  console.log(JSON.stringify({ comparisons, failures: 0, sum }));
} finally {
  old.close();
  next.close();
}
