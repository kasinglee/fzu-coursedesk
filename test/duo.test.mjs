import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../desktop/engine.mjs";
import { Accounts } from "../desktop/accounts.mjs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile } from "node:fs/promises";
const row = (course_name, teacher, day, start, end, extra = "") => ({
  course_name,
  teacher,
  time_info: `01-04 星期${day}:${start}-${end}节${extra} 西3-301`,
});
const input = (courses, term = "秋") => ({
  data: { courses, term },
  selection: { selected_orders: courses.map((_, i) => i) },
});
function setup(t) {
  const engine = new Engine();
  t.after(() => engine.close());
  return engine;
}
test("duo: shared by teacher/course, unknown teachers stay apart, single full width, partial and continuous spans", async (t) => {
  const engine = setup(t);
  const left = input([
    row("软件工程", "甲、乙", 1, 1, 2),
    row("体育", "甲", 2, 1, 2),
    row("待定课程", "待定", 3, 3, 4),
    row("连堂", "周", 6, 1, 4),
    row("左长课", "李", 7, 1, 4),
    row("单周", "甲", 4, 1, 2, "(单)"),
    row("独有", "宋", 5, 1, 2),
  ]);
  const right = input([
    row("软件工程", "乙, 甲", 1, 1, 2),
    row("体育", "乙", 2, 1, 2),
    row("待定课程", "待定", 3, 3, 4),
    row("连堂", "周", 6, 1, 2),
    row("另一门", "李", 7, 1, 2),
    row("右短课", "刘", 7, 3, 4),
    row("双周", "乙", 4, 1, 2, "(双)"),
    row("独有", "宋", 5, 3, 4),
  ]);
  const model = await engine.run("duo", { sides: [left, right] });
  const { cards, shared, counts, conflicts } = model.weeks[0];
  const column = (n) => cards.filter((c) => c.day === n);
  assert.equal(shared, 4);
  assert.deepEqual(conflicts, [0, 0]);
  assert.deepEqual(counts, [18, 14]);
  assert.deepEqual(column(1)[0].items, [[0], [0]]);
  assert.equal(column(1).length, 1);
  for (const n of [2, 3]) {
    assert.equal(column(n).length, 2);
    assert.ok(column(n).every((c) => c.half));
  }
  assert.deepEqual(column(4)[0].items, [[5], []]);
  assert.deepEqual(model.weeks[1].cards.find((c) => c.day === 4).items, [
    [],
    [6],
  ]);
  assert.ok(column(5).every((c) => !c.half));
  assert.deepEqual(
    column(6).map((c) => [c.start, c.end, c.half]),
    [
      [1, 2, false],
      [3, 4, false],
    ],
  );
  assert.deepEqual(
    column(7).map((c) => [c.start, c.end, c.half]),
    [
      [1, 4, true],
      [1, 2, true],
      [3, 4, true],
    ],
  );
  for (const week of model.weeks) {
    const used = new Set();
    for (const card of week.cards) {
      for (let p = card.start; p <= card.end; p++)
        for (const side of [0, 1]) {
          if (card.half && !card.items[side].length) continue;
          const id = [card.day, p, side].join(".");
          assert.equal(used.has(id), false);
          used.add(id);
        }
    }
  }
});
test("duo: personal overlaps are separate, unknown times and mismatched terms stay explicit", async (t) => {
  const engine = setup(t);
  const one = row("课程", "同老师", 1, 1, 2);
  const comp = await engine.run("duo", {
    sides: [input([one, one, { course_name: "待排" }]), input([one])],
  });
  assert.deepEqual(comp.sides[0].pending, ["待排"]);
  assert.deepEqual(comp.weeks[0].conflicts, [2, 0]);
  assert.equal(comp.weeks[0].shared, 0);
  const diff = await engine.run("duo", {
    sides: [input([one]), input([one], "春")],
  });
  assert.equal(diff.differentTerms, true);
  assert.equal(diff.weeks[0].shared, 0);
  const alone = await engine.run("duo", { sides: [input([one]), null] });
  assert.equal(alone.weeks[0].cards[0].half, false);
  assert.equal(
    (await engine.run("duo", { sides: [null, null] })).weeks.length,
    1,
  );
});
test("duo: stays read-only while looking at prior snapshots, no active catalog replacement", async (t) => {
  const engine = setup(t);
  const path = await mkdtemp(join(tmpdir(), "dual-test-"));
  const profiles = new Accounts(path, engine, []);
  await profiles.init();
  const add = async (name) =>
    profiles.lib.create(
      { courses: [{ ...row(name, "某老师", 1, 3, 4), syllabus: name }] },
      { selected_orders: [0] },
      "test",
    );
  const first = await add("早期课表");
  const current = await add("最新课表");
  await profiles.save({ name: "另一个人" });
  const other = profiles.current;
  const otherLib = await add("对方的课");
  const sides = [{ account: "self", sheet: first.current }, { account: other }];
  const files = [
    profiles.path,
    profiles.lib.file,
    profiles.libraryFor("self").file,
    join(profiles.lib.folder(otherLib.current), "courses_flat_selection.json"),
  ];
  const read = () => Promise.all(files.map((f) => readFile(f, "utf8")));
  const before = await read();
  const model = await profiles.compare(sides);
  assert.equal(model.sides[0].lessons[0].name, "早期课表");
  assert.equal(model.profiles[0].current, current.current);
  assert.equal(model.sides[1].lessons[0].name, "对方的课");
  assert.equal(profiles.current, other);
  assert.equal((await engine.run("detail", { row: 0 })).syllabus, "对方的课");
  assert.deepEqual(await read(), before);
  await assert.rejects(profiles.compare([sides[1], sides[1]]));
  await assert.rejects(profiles.compare([{ account: "../" }, null]));
  await assert.rejects(
    profiles.compare([{ account: other, sheet: first.current }, null]),
  );
});
