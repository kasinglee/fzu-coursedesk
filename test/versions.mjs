// 2.3.10 and 2.4.0 are always run against different disposable profiles.
// No profile discovery, school login or real selection takes place.
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
export const current = fileURLToPath(new URL("../", import.meta.url));
export const previous = resolve(
  process.env.COURSEDESK_BASELINE || join(current, "artifacts/baseline-2.3.10"),
);
export const load = (root, file) => import(pathToFileURL(join(root, file)));
export const fixtures = (count = 35) => {
  const courses = Array.from({ length: count }, (_, i) => {
    const g = i % 23,
      d = (g % 7) + 1,
      p = 2 * Math.floor(g / 7) + 1,
      slot = i < 23 ? p : p + 2;
    return {
      course_name: "示例课程" + g,
      kcdm: "DEMO" + g,
      course_type: g < 7 ? "学科必修" : "专业选修",
      credit: g === 1 ? "0.25" : "2",
      hours: "32",
      teacher: i % 3 ? "教师" + i : "李老师,陈老师",
      max_students: "100",
      time_info:
        "01-16 星期" +
        d +
        ":" +
        slot +
        "-" +
        (slot + 1) +
        "节 示例楼 " +
        (100 + i),
      notes: "",
      status: "",
      textbook: "9787040619867 测试书名 示例出版社 作者 第1版 2020年",
      syllabus: "示例教学大纲".repeat(350),
      plan: "示例授课计划".repeat(70),
    };
  });
  const data = { courses, term: "2026–2027 学年 · 第二学期" };
  const selected = Array.from({ length: 10 }, (_, i) => i);
  const draft = {
    scores: Object.fromEntries(selected.map((i) => [i, "10"])),
    materials: { 1: "自行购买" },
  };
  const rules = {
    live: true,
    round: 1,
    term: data.term,
    locked: [],
    disabled: [34],
    caps: [140, 320],
    totals: [140, 320],
    pools: {},
    limits: { 1: 3 },
    materials: { 1: ["自行购买", "统一购买"] },
    original: courses.map((r, i) => [
      [
        r.course_name,
        r.course_type,
        r.teacher,
        "32/" + r.credit,
        r.time_info,
        r.notes,
      ]
        .join("|")
        .replace(/\s/g, ""),
      i === 3,
      i === 3 ? "10" : "",
      "",
      r.kcdm,
    ]),
  };
  return {
    data,
    selected,
    draft,
    rules,
    selection: { current_week: 5, selected_orders: selected },
  };
};
export async function session(root) {
  if (!existsSync(join(root, "native/course-engine.exe")))
    throw Error("See docs/2.4.md for the required baseline and build.");
  const [{ Accounts }, { Engine }, { createService }] = await Promise.all(
    ["accounts", "engine", "mcp-service"].map((f) =>
      load(root, "desktop/" + f + ".mjs"),
    ),
  );
  const profile = await mkdtemp(join(tmpdir(), "desk-compare-"));
  const engine = new Engine(),
    accounts = new Accounts(profile, engine, []);
  try {
    await accounts.init();
    const { data, selection, draft, rules } = fixtures();
    const add = (sel) =>
      accounts.lib.create(data, sel, "教务投分", rules, draft, {
        refreshed: 1780000000000,
      });
    const home = await add(selection);
    await accounts.save({ name: "对照账号" });
    const peer = await add({
      ...selection,
      selected_orders: [0, 1, 2, 3, 4, 5, 6, 7, 8, 10],
    });
    const pid = accounts.current;
    await accounts.activate("self");
    const lib = accounts.lib;
    const sides = [
      { account: "self", sheet: home.current },
      { account: pid, sheet: peer.current },
    ];
    const scope = { accountId: "self", sheetId: home.current };
    const other = { accountId: pid, sheetId: peer.current };
    const cmd = createService({
      accounts,
      campus: {
        connections: () => ({}),
        browsers: new Map(),
        clearTickets() {},
      },
      actions: {},
      lock: async () => true,
      finish: () => {},
      view: () => lib.view(),
      getPeer: () => null,
    });
    const api = cmd.remote || cmd;
    const ids = new Map([
      [home.current, "home"],
      [peer.current, "peer"],
      [pid, "student2"],
    ]);
    return {
      engine,
      accounts,
      lib,
      scope,
      other,
      sides,
      profile,
      api,
      ids,
      close: () => engine.close(),
    };
  } catch (e) {
    engine.close();
    throw e;
  }
}
