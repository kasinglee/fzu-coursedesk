import { join } from "node:path";
import { mkdir, cp, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Library, atomic, optional } from "./library.mjs";

// Each account owns a disjoint directory of snapshots. No secrets or web session are stored.
export class Accounts {
  constructor(profile, engine, legacy, previous) {
    this.root = profile;
    this.path = join(profile, "profiles.json");
    this.engine = engine;
    this.legacy = legacy;
    this.previous = previous;
  }
  async init() {
    await mkdir(this.root, { recursive: true });
    const saved = await optional(this.path, null);
    this.all = saved?.items ?? [{ id: "self", name: "我的账号", number: "" }];
    if (!saved && this.previous) {
      const old = join(this.previous, "library");
      if (
        await stat(join(old, "index.json")).then(
          () => true,
          () => false,
        )
      ) {
        await cp(old, join(this.root, "library"), {
          recursive: true,
          force: false,
          filter: (src) => !src.endsWith(".tmp"),
        });
      }
    }
    return this.activate(saved?.current ?? "self");
  }
  get active() {
    return this.all.find((a) => a.id === this.current);
  }
  describe() {
    return { accounts: this.all, account: this.active };
  }
  libraryFor(id) {
    const next = this.all.find((a) => a.id === id);
    if (!next || !(id === "self" || /^[0-9a-f-]{36}$/.test(id)))
      throw Error("找不到这个账号");
    return new Library(
      id === "self"
        ? join(this.root, "library")
        : join(this.root, "accounts", id, "library"),
      this.engine,
    );
  }
  async compare(sides) {
    if (
      !Array.isArray(sides) ||
      sides.length !== 2 ||
      !sides[0]?.account ||
      (sides[1] != null &&
        (!sides[1].account || sides[0].account === sides[1].account))
    ) {
      throw Error("请选择两个不同的账号");
    }
    // Read files without activating either profile or replacing the engine's catalog.
    const sources = await Promise.all(
      sides.map(async (side) => {
        if (side == null) return null;
        const lib = this.libraryFor(side.account);
        const index = await optional(lib.file, lib.index);
        const sheet = side.sheet ?? index.current;
        const snapshot = sheet ? await lib.snapshot(sheet, index) : null;
        if (snapshot) {
          // The comparison doesn't need book texts, scores, or form metadata.
          for (const row of snapshot.data.courses) {
            delete row.textbook;
            delete row.syllabus;
            delete row.plan;
          }
          const { current_week, selected_orders, selected_courses } =
            snapshot.selection;
          snapshot.selection = {
            current_week,
            selected_orders,
            selected_courses,
          };
        }
        return {
          snapshot,
          info: {
            account: side.account,
            name: this.all.find((a) => a.id === side.account).name,
            current: index.current,
            sheet,
            entries: index.entries,
          },
        };
      }),
    );
    const model = await this.engine.run("duo", {
      sides: sources.map((s) => s?.snapshot ?? null),
    });
    return { ...model, profiles: sources.map((s) => s?.info ?? null) };
  }
  async activate(id) {
    const library = this.libraryFor(id);
    try {
      await library.init(id === "self" ? this.legacy : []);
      await atomic(this.path, { current: id, items: this.all });
    } catch (error) {
      if (this.lib?.index.current) await this.lib.open(this.lib.index.current);
      throw error;
    }
    this.current = id;
    this.lib = library;
    return this.describe();
  }
  async save({ id, name, number }) {
    name = String(name ?? "").trim();
    number = String(number ?? "").trim();
    if (!name || name.length > 22 || /[\u0000-\u001f]/.test(name))
      throw Error("请填写 1 至 22 个字的账号名称");
    if (number && !/^\d{6,16}$/.test(number))
      throw Error("学号应为 6 至 16 位数字");
    const current = this.all.find((a) => a.id === id);
    if (id && !current) throw Error("账号不存在");
    if (current?.number && current.number !== number)
      throw Error("已绑定的学号不可替换，请新建另一个账号");
    if (
      this.all.some(
        (a) =>
          a.id !== id && (a.name === name || (number && number === a.number)),
      )
    )
      throw Error("该名称或学号已存在，请切换到已有账号");
    const record = { name, number, id: current?.id ?? randomUUID() };
    const before = this.all;
    this.all = current
      ? this.all.map((a) => (a.id === id ? record : a))
      : [...this.all, record];
    try {
      return await this.activate(record.id);
    } catch (e) {
      this.all = before;
      throw e;
    }
  }
}
