import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile } from "node:fs/promises";
import { Engine } from "../desktop/engine.mjs";
import { mapForm, totals } from "./rust-command.mjs";
import { Accounts } from "../desktop/accounts.mjs";
import { Library } from "../desktop/library.mjs";

const info =
  "必修课积分：总分 100 分，当前可用积分： 40 分；选修课积分：总分 320 分，当前可用积分：120 分";
const data = {
  courses: ["必修", "选修", "选修"].map((kind, i) => ({
    kcdm: "T" + i,
    course_name: "课" + i,
    course_type: kind,
    teacher: "甲",
    hours: "32",
    credit: "2",
    time_info: "1-4 星期" + (i + 1) + ":1-2节",
    notes: "",
  })),
};
const snapshot = {
  info,
  rows: data.courses.map((r, i) => ({
    key: [r.course_name, r.course_type, r.teacher, "32/2", r.time_info, ""]
      .join("|")
      .replace(/\s/g, ""),
    pool: i ? 1 : 0,
    locked: i === 2,
    checked: true,
    score: ["60", "110", "90"][i],
    options: [],
    limit: 3,
  })),
};
function setup(t) {
  const engine = new Engine();
  t.after(() => engine.close());
  return engine;
}
test("official available + editable scores, locked points excluded, reject ambiguous and inconsistent totals", async (t) => {
  const engine = setup(t);
  const { draft, selected, rules } = mapForm(snapshot, data.courses);
  assert.deepEqual(rules.caps, [100, 230]);
  assert.deepEqual(rules.totals, [100, 320]);
  assert.deepEqual(totals(info + info), [null, null]);
  assert.equal(
    mapForm(
      { ...snapshot, info: info.replace("40 分", "145 分") },
      data.courses,
    ).rules.caps[0],
    null,
  );
  assert.equal(mapForm(snapshot, [...data.courses].reverse()), null);
  await engine.run("load", { data });
  const check = (a, b) =>
    engine.run("bid", { draft: { scores: { 0: a, 1: b } }, selected, rules });
  const current = await engine.run("bid", { draft, selected, rules });
  assert.deepEqual(
    current.pools.map((p) => p.remaining),
    [40, 120],
  );
  assert.deepEqual(current.errors, []);
  assert.deepEqual((await check("60", "230")).errors, []);
  assert.equal((await check("60", "231")).pools[1].remaining, -1);
  assert.deepEqual((await check("100", "5")).errors, []);
  assert.match(
    (await check("101", "5")).groups[0].issue,
    /不能超过必修总分 100 分/,
  );
  // The nominal total can exceed the points currently available.
  const reserved = await check("60", "320");
  assert.equal(reserved.groups[1].issue, "");
  assert.deepEqual(reserved.errors, [{ message: "选修超出 90 分" }]);
  assert.match((await check("0", "110")).groups[0].issue, /正整数/);
  assert.match((await check("5.2", "110")).groups[0].issue, /正整数/);
  rules.limits[1] = 1;
  assert.match((await check("5", "110")).groups[1].issue, /位数/);
});
test("a single class may use all points but neither it nor the pool can exceed the limit", async (t) => {
  const engine = setup(t);
  await engine.run("load", { data });
  const check = (first, second) =>
    engine.run("bid", {
      selected: second ? [0, 1, 2] : [0, 1],
      draft: { scores: { 0: "100", 1: first, 2: second } },
      rules: { live: true, caps: [100, 320], totals: [100, 320] },
    });
  const full = await check("320");
  assert.deepEqual(full.errors, []);
  assert.equal(full.groups[1].issue, "");
  assert.equal(full.picks.find((p) => p.id === 1).score, 320);
  assert.deepEqual(
    full.pools.map((p) => p.remaining),
    [0, 0],
  );
  const over = await check("321");
  assert.match(over.groups[1].issue, /不能超过选修总分 320 分/);
  assert.equal(over.pools[1].remaining, -1);
  assert.deepEqual((await check("200", "120")).errors, []);
  const combined = await check("320", "1");
  assert.equal(combined.groups[1].issue, "");
  assert.deepEqual(combined.errors, [{ message: "选修超出 1 分" }]);
});

test("device textbook preference follows valid choices only, across profiles and restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "course-books-"));
  const engine = setup(t);
  const accounts = new Accounts(root, engine, []);
  await accounts.init();
  const official = "委托教材供应商统一购买",
    self = "自行购买",
    other = "从其他渠道获取教材";
  const rules = {
    live: true,
    materials: { 0: [official, self, other], 1: [other], 2: [self] },
    locked: [2],
  };
  const lib = accounts.lib;
  const { current: id } = await lib.create(
    data,
    { selected_orders: [0, 1, 2] },
    "test",
    rules,
    { scores: { 0: "15", 1: "10" } },
  );
  const bid = () => lib.current.bid;
  assert.equal(bid().groups[0].material, self);
  assert.equal(bid().picks[0].material, self);
  assert.equal(bid().groups[0].materialDefaulted, true);
  assert.equal(bid().groups[1].material, null);
  assert.match(bid().groups[1].issue, /教材/);
  assert.equal(bid().groups[2].material, null);
  assert.deepEqual(bid().draft.materials, {});
  await assert.rejects(accounts.setMaterialDefault("未知方式"));
  await accounts.setMaterialDefault("");
  assert.equal(bid().groups[0].material, null);
  assert.match(bid().groups[0].issue, /教材/);
  await accounts.setMaterialDefault(official);
  assert.equal(bid().picks[0].material, official);
  await lib.change({
    id,
    selected: [0, 1, 2],
    week: 1,
    draft: { ...bid().draft, materials: { 0: self } },
  });
  await accounts.setMaterialDefault(other);
  assert.equal(bid().groups[0].material, self);
  assert.equal(bid().groups[0].materialDefaulted, false);
  assert.equal(bid().groups[1].material, other);
  await accounts.save({ name: "同学乙" });
  await accounts.lib.create(data, { selected_orders: [0, 2] }, "test", rules);
  assert.equal(accounts.lib.current.bid.picks[0].material, other);
  const restarted = new Accounts(root, engine, []);
  await restarted.init();
  assert.equal(restarted.lib.current.bid.picks[0].material, other);
  await restarted.activate("self");
  assert.equal(restarted.lib.current.bid.groups[0].material, self);
  assert.equal(restarted.lib.current.bid.groups[1].material, other);
  const cleared = await restarted.lib.evaluate([0, 2], {
    materials: { 0: "" },
  });
  assert.equal(cleared.groups[0].material, null);
  assert.match(cleared.groups[0].issue, /教材/);
  const disabled = await engine.run("bid", {
    selected: [0, 2],
    rules: { ...rules, disabled: [0], materialDefault: self },
  });
  assert.equal(disabled.groups[0].material, null);
});
test("copy v1 once, isolate account drafts, reject duplicate school IDs and restore after restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "course-upgrade-"));
  const engine = setup(t);
  const v1 = join(root, "v1"),
    v2 = join(root, "v2");
  const old = new Library(join(v1, "library"), engine);
  await old.init([]);
  const prior = await old.create(data, { selected_orders: [0] }, "sample");
  const backup = await readFile(
    join(v1, "library", prior.current, "courses_flat_selection.json"),
    "utf8",
  );
  const profiles = new Accounts(v2, engine, [], v1);
  await profiles.init();
  assert.equal(profiles.lib.index.current, prior.current);
  await profiles.save({ id: "self", name: "self", number: "000000001" });
  await profiles.lib.change({
    id: prior.current,
    selected: [0, 1],
    week: 2,
    draft: { scores: { 1: "7" } },
  });
  await assert.rejects(
    profiles.save({ id: "self", name: "changed", number: "000000002" }),
  );
  await assert.rejects(profiles.save({ name: "other", number: "000000001" }));
  await profiles.save({ name: "other", number: "000000002" });
  assert.equal(profiles.lib.index.current, null);
  await profiles.lib.create(data, { selected_orders: [2] }, "other");
  const restarted = new Accounts(v2, engine, [], v1);
  await restarted.init();
  assert.equal(restarted.active.name, "other");
  assert.deepEqual(restarted.lib.current.plan.selected, [2]);
  await restarted.activate("self");
  assert.deepEqual(restarted.lib.current.plan.selected, [0, 1]);
  assert.equal(restarted.lib.current.bid.draft.scores[1], "7");
  assert.equal(
    await readFile(
      join(v1, "library", prior.current, "courses_flat_selection.json"),
      "utf8",
    ),
    backup,
  );
});
