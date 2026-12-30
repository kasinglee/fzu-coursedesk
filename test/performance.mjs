// Run two production binaries on the same fixture, alternating execution order.
// Sampling includes JS/Rust transport and atomic writes where applicable.
import { previous, current, session, fixtures } from "./versions.mjs";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
const a = await session(previous),
  b = await session(current);
const { selected, draft } = fixtures();
const tests = [];
function stats(samples) {
  const v = samples.slice().sort((x, y) => x - y);
  return {
    median: v[Math.ceil(v.length * 0.5) - 1],
    p95: v[Math.ceil(v.length * 0.95) - 1],
  };
}
async function bench(name, fn, n = 200) {
  const out = [[], []];
  for (let round = 0; round < n + 20; round++) {
    for (const side of round % 2 ? [1, 0] : [0, 1]) {
      const x = side ? b : a;
      const start = performance.now();
      await fn(x, round);
      const ms = performance.now() - start;
      if (round >= 20) out[side].push(ms);
    }
  }
  const [old, next] = out.map(stats);
  const change = 100 * (1 - next.median / old.median);
  tests.push({ name, n, old, next, change, raw: out });
  console.log(
    name,
    n,
    ...[old.median, next.median, old.p95, next.p95].map((x) => x.toFixed(3)),
    change.toFixed(1) + "%",
  );
}
try {
  console.log("case N old_p50 new_p50 old_p95 new_p95 ms change");
  const reset = async (x) =>
    x.lib.change({ id: x.scope.sheetId, week: 5, selected, draft });
  for (const x of [a, b]) await reset(x);
  await bench("plan", (x) => x.engine.run("plan", { week: 5, selected }));
  await bench("editScore", (x, i) =>
    x.lib.change({
      id: x.scope.sheetId,
      week: 5,
      selected,
      draft: {
        ...draft,
        scores: { ...draft.scores, 3: String(10 + (i % 20)) },
      },
    }),
  );
  await bench("switchClass", (x, i) =>
    x.lib.change({
      id: x.scope.sheetId,
      week: 5,
      selected: i % 2 ? selected : [23, ...selected.slice(1)],
    }),
  );
  await bench("switchWeek", (x, i) =>
    x.lib.change({ id: x.scope.sheetId, week: (i % 16) + 1, selected }),
  );
  await bench("compare", (x) => x.accounts.compare(x.sides));
  await bench("reopen", (x) => x.lib.open(x.scope.sheetId), 100);
  for (const x of [a, b]) {
    await reset(x);
    x.rev = (await x.api("get_selection", x.scope)).revision;
  }
  await bench("get_selection", (x) => x.api("get_selection", x.scope));
  await bench("list_courses", (x) =>
    x.api("list_courses", { ...x.scope, limit: 20 }),
  );
  await bench("listFiltered", (x, i) =>
    x.api("list_courses", { ...x.scope, query: "示例课程" + (i % 23) }),
  );
  await bench("get_class_details", (x) =>
    x.api("get_class_details", { ...x.scope, classId: 1 }),
  );
  await bench("get_timetable", (x, i) =>
    x.api("get_timetable", { ...x.scope, week: (i % 16) + 1 }),
  );
  await bench("compare_timetables", (x, i) =>
    x.api("compare_timetables", {
      left: x.scope,
      right: x.other,
      week: (i % 16) + 1,
    }),
  );
  await bench("otherProfile", (x) => x.api("get_selection", x.other), 50);
  for (const op of ["preview_changes", "save_selection"]) {
    await bench(op, async (x, i) => {
      const result = await x.api(op, {
        ...x.scope,
        revision: x.rev,
        changes: [{ classId: 2, score: 10 + (i % 20) }],
      });
      if (!result.validDraft) throw Error("invalid benchmark");
      x.rev = result.revision;
    });
  }
  await mkdir(join(current, "artifacts"), { recursive: true });
  await writeFile(
    join(
      current,
      "artifacts",
      process.env.COURSE_BENCH_FILE || "performance-240.json",
    ),
    JSON.stringify({
      node: process.version,
      createdAt: new Date().toISOString(),
      tests,
    }),
  );
} finally {
  a.close();
  b.close();
}
