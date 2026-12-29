import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readFile, mkdtemp, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { Engine } from "../desktop/engine.mjs";
import { Library, formats } from "../desktop/library.mjs";
import { detailUrl, collect } from "../desktop/collect.mjs";
import { sample, base, table } from "./fixtures.mjs";

const legacy = join(
  import.meta.dirname,
  "../../course_scraper/course_notes/json",
);
function setup(t) {
  const engine = new Engine();
  t.after(() => engine.close());
  return engine;
}
test("FZU table, detail cache, plain text extraction and no link persistence", async (t) => {
  const engine = setup(t);
  const seen = [];
  const result = await collect({
    engine,
    html: table,
    base,
    signal: new AbortController().signal,
    progress() {},
    withDetails: true,
    session: {
      fetch: async (url) => {
        seen.push(url);
        return new Response(sample(url));
      },
    },
  });
  assert.equal(seen.length, 4);
  assert.equal(result.failed, 0);
  assert.equal(result.data.courses[0].kcdm, "0123");
  assert.equal(result.data.courses[1].teacher, "林老师");
  assert.equal(result.data.courses[0].syllabus, "教学大纲");
  assert.doesNotMatch(JSON.stringify(result), /test-value|https:/);
  const { catalog } = await engine.run("load", { data: result.data });
  assert.equal(catalog.rows[0].books[0].isbn, "9780000000000");
  assert.equal(catalog.term, "2026–2027 学年 · 第二学期");
  assert.equal(catalog.groups.length, 1);
  await assert.rejects(
    engine.run("table", { html: "<body/>" }),
    /没有找到课程/,
  );
  assert.equal(
    detailUrl(
      base,
      "https://other.example/pyfa/skjh/TeachingPlan_view.aspx",
      "plan",
    ),
    null,
  );
  assert.equal(detailUrl(base, "/unknown", "plan"), null);
});
test("partial failure and cancellation", async (t) => {
  const engine = setup(t);
  const ctl = new AbortController();
  const opts = {
    engine,
    base,
    html: table,
    session: { fetch: async () => new Response("", { status: 404 }) },
    signal: ctl.signal,
    progress() {},
    withDetails: true,
  };
  assert.equal((await collect(opts)).failed, 4);
  ctl.abort();
  await assert.rejects(collect(opts), { name: "AbortError" });
});
test("safe exports and transactional invalid import", async (t) => {
  const engine = setup(t);
  const dir = await mkdtemp(join(tmpdir(), "desk-test-"));
  const lib = new Library(dir, engine);
  const view = await lib.create(
    {
      courses: [
        { course_name: "<script>bad</script>", teacher: "=2+2", credit: 1 },
        { course_name: "二" },
      ],
    },
    { selected_orders: [0] },
    "test",
  );
  await assert.rejects(lib.create({ courses: [] }, {}, "invalid"));
  assert.equal(view.current, lib.view().current);
  const out = await lib.exportTo(dir, Object.keys(formats), true);
  assert.equal((await readdir(out.dir)).length, 7);
  assert.doesNotMatch(
    await readFile(join(out.dir, formats.html), "utf8"),
    /<script>/,
  );
  assert.match(await readFile(join(out.dir, formats.csv), "utf8"), /'=2\+2/);
  const second = await lib.importFile(join(out.dir, formats.flat));
  assert.equal(second.plan.count, 1);
  assert.equal(second.catalog.rows.length, 1);
  const restored = await lib.open(view.current);
  assert.equal(restored.catalog.rows.length, 2);
});
test(
  "real legacy flat and merged, saved choices, week 10 room change and restart",
  { skip: !existsSync(legacy) },
  async (t) => {
    const engine = setup(t);
    const dir = await mkdtemp(join(tmpdir(), "desk-legacy-"));
    const lib = new Library(dir, engine);
    const first = await lib.init([join(legacy, "courses_flat.json")]);
    assert.equal(first.catalog.rows.length, 56);
    assert.equal(first.catalog.groups.length, 26);
    assert.equal(first.catalog.rows.flatMap((c) => c.meetings).length, 85);
    assert.equal(first.plan.count, 26);
    assert.equal(first.plan.credits, 46.75);
    assert.equal(first.plan.conflicts.length, 0);
    assert.ok(first.catalog.rows[42].teacher.length);
    assert.equal(
      new Set(first.catalog.rows.flatMap((c) => c.books.map((b) => b.isbn)))
        .size,
      4,
    );
    assert.ok(first.catalog.rows.flatMap((c) => c.books).every((b) => b.isbn));
    assert.doesNotMatch(
      await readFile(join(dir, first.current, formats.flat), "utf8"),
      /textbook_url|syllabus_url|plan_url|\\.aspx\\?/,
    );
    const second = await lib.importFile(join(legacy, "courses_merged.json"));
    assert.equal(second.catalog.rows.length, 56);
    await lib.open(first.current);
    const curr = await lib.change({
      id: first.current,
      week: 10,
      selected: [17],
    });
    const item = curr.visible.find((c) => c.day === 3).items[0];
    assert.equal(
      first.catalog.rows[17].meetings[item.index].room,
      "旗山数计3-301",
    );
    const again = await new Library(dir, engine).init([]);
    assert.deepEqual(again.plan.selected, [17]);
    assert.equal(again.plan.week, 10);
    const times = [];
    for (let i = 0; i < 120; i++) {
      const start = performance.now();
      await engine.run("plan", {
        selected: first.plan.selected,
        week: 1 + (i % 17),
      });
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    console.log(
      "120 warm Rust round-trips with 26 selected courses (ms) median=" +
        times[60].toFixed(3) +
        ", p95=" +
        times[113].toFixed(3),
    );
  },
);
