import {
  mkdir,
  readFile,
  rename,
  writeFile,
  stat,
  mkdtemp,
  unlink,
} from "node:fs/promises";
import { join, basename, extname } from "node:path";
import { randomUUID } from "node:crypto";

export const formats = {
  flat: "courses_flat.json",
  selection: "courses_flat_selection.json",
  merged: "courses_merged.json",
  md: "课程资料.md",
  txt: "课程资料.txt",
  csv: "课程清单.csv",
  html: "课程资料.html",
};
async function readJson(path) {
  if ((await stat(path)).size > 64 * 1024 * 1024)
    throw Error("单个数据文件不能超过 64 MB");
  const raw = await readFile(path, "utf8");
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw Error(`${basename(path)} 不是有效的 JSON 文件`);
  }
}
export async function atomic(file, value) {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(tmp, JSON.stringify(value, null, 2), "utf8");
    await rename(tmp, file);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}
export async function optional(file, empty) {
  try {
    return await readJson(file);
  } catch (error) {
    if (error.code === "ENOENT") return empty;
    throw error;
  }
}
export class Library {
  index = { entries: [], current: null };
  current = null;
  constructor(root, engine) {
    this.root = root;
    this.file = join(root, "index.json");
    this.engine = engine;
  }
  async init(legacy) {
    await mkdir(this.root, { recursive: true });
    this.index = await optional(this.file, this.index);
    if (this.index.current) return this.open(this.index.current);
    for (const path of legacy) {
      try {
        await stat(path);
      } catch {
        continue;
      }
      return this.importFile(path, "旧版课表");
    }
    return this.view();
  }
  view() {
    return {
      ...this.index,
      catalog: this.current?.catalog,
      plan: this.current?.plan,
      bid: this.current?.bid,
      rules: this.current?.rules,
      sync: this.current?.sync,
    };
  }
  folder(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw Error("课程库编号错误");
    return join(this.root, id);
  }
  async snapshot(id, index = this.index) {
    if (!index.entries.some((e) => e.id === id)) throw Error("课程库不存在");
    const dir = this.folder(id);
    const data = await readJson(join(dir, formats.flat));
    const selection = await optional(join(dir, formats.selection), {});
    return { data, selection };
  }
  async open(id) {
    const { data, selection } = await this.snapshot(id);
    const prev = this.index.current;
    this.current = await this.engine.run("load", { data, selection });
    this.current.rules = selection.rules ?? {};
    this.current.sync = selection.sync ?? {};
    this.current.bid = await this.evaluate(
      this.current.plan.selected,
      selection.draft,
    );
    this.index.current = id;
    if (prev !== id) await atomic(this.file, this.index);
    return this.view();
  }
  async importFile(path, source = "文件导入") {
    const data = await readJson(path);
    const companion = path.slice(0, -extname(path).length) + "_selection.json";
    const selection = await optional(companion, {});
    return this.create(data, selection, source);
  }
  async create(data, selection, source, rules = {}, draft = {}, sync = {}) {
    const { flat, plan, catalog } = await this.engine.run("prepare", {
      data,
      selection,
    });
    const id = randomUUID();
    const dir = this.folder(id);
    await mkdir(dir);
    await atomic(join(dir, formats.flat), flat);
    const saved = {
      current_week: plan.week,
      selected_orders: plan.selected,
      rules,
      draft,
      sync,
    };
    await atomic(join(dir, formats.selection), saved);
    const entry = {
      id,
      term: catalog.term,
      time: catalog.time,
      source,
      created: Date.now(),
      count: catalog.groups.length,
    };
    const index = { current: id, entries: [entry, ...this.index.entries] };
    await atomic(this.file, index);
    this.index = index;
    return this.open(id);
  }
  evaluate(selected, draft = {}) {
    return this.engine.run("bid", {
      selected,
      draft,
      rules: this.current.rules,
    });
  }
  async setSync(sync) {
    const file = join(this.folder(this.index.current), formats.selection);
    const saved = await readJson(file);
    await atomic(file, { ...saved, sync });
    this.current.sync = sync;
  }
  async change({ id, selected, week, draft }) {
    if (!this.current || id !== this.index.current)
      throw Error("课程库已切换，请重试");
    const { locked = [], disabled = [] } = this.current.rules;
    if (locked.length || disabled.length) {
      const blocked = new Set(
        locked.map((id) => this.current.catalog.rows[id].group),
      );
      selected = [
        ...locked,
        ...selected.filter(
          (i) =>
            !disabled.includes(i) &&
            !blocked.has(this.current.catalog.rows[i]?.group),
        ),
      ];
    }
    const plan = await this.engine.run("plan", { selected, week });
    const bid = await this.evaluate(
      plan.selected,
      draft ?? this.current.bid.draft,
    );
    await atomic(join(this.folder(id), formats.selection), {
      selected_orders: plan.selected,
      current_week: plan.week,
      rules: this.current.rules,
      draft: bid.draft,
      sync: this.current.sync,
    });
    this.current.bid = bid;
    this.current.plan = plan;
    return plan;
  }
  async exportTo(path, types, only) {
    if (
      !Array.isArray(types) ||
      !types.length ||
      !types.every((t) => Object.hasOwn(formats, t))
    )
      throw Error("请选择导出格式");
    const { week, selected } = this.current.plan;
    if (only && !selected.length) throw Error("请先勾选课程");
    const dir = await mkdtemp(
      join(path, "福大课程-" + new Date().toISOString().slice(0, 10) + "-"),
    );
    const jobs = new Set(types);
    if (jobs.has("flat")) jobs.add("selection");
    for (const format of jobs) {
      const output = await this.engine.run("export", {
        format,
        week,
        selected,
        only,
      });
      const file = join(dir, formats[format]);
      if (typeof output === "string") await writeFile(file, output, "utf8");
      else await atomic(file, output);
    }
    return { dir, count: jobs.size };
  }
}
