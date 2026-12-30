import { join } from "node:path";
export const formats = {
  flat: "courses_flat.json",
  selection: "courses_flat_selection.json",
  merged: "courses_merged.json",
  md: "课程资料.md",
  txt: "课程资料.txt",
  csv: "课程清单.csv",
  html: "课程资料.html",
};
export class Library {
  index = { entries: [], current: null };
  current = null;
  constructor(root, engine, preferences = {}) {
    this.root = root;
    this.file = join(root, "index.json");
    this.engine = engine;
    this.preferences = preferences;
  }
  get materialDefault() {
    return this.preferences.materialDefault ?? "";
  }
  // IPC and MCP both use this adapter. A response replaces cached data only
  // after the Rust command has validated and persisted the entire change.
  // Bounded, per-catalogue transport cache. Mutable snapshots invalidate all
  // entries; connection state, confirmation, previews and writes never cache.
  #reads = new Map();
  async request(method, args = {}) {
    const read = ["get_selection", "list_courses", "list_teachers"].includes(
      method,
    );
    const key = read ? method + JSON.stringify(args) : null;
    if (read && this.#reads.has(key)) return this.#reads.get(key);
    const result = await this.engine.run("domain", {
      method,
      root: this.root,
      sheetId: this.loadedId,
      args,
    });
    if (read) {
      if (this.#reads.size >= 6)
        this.#reads.delete(this.#reads.keys().next().value);
      this.#reads.set(key, result);
    } else if (result?.revision || result?.index || method === "save_sync")
      this.#reads.clear();
    if (result?.revision && !result.index) {
      this.revision = result.revision;
      if (result.plan) this.current.plan = result.plan;
      if (result.bid) this.current.bid = result.bid;
    }
    return result;
  }
  async load(method, args = {}) {
    const res = await this.request(method, {
      ...args,
      root: this.root,
      materialDefault: this.materialDefault,
    });
    this.index = res.index;
    this.current = res.current;
    this.loadedId = method === "load_sheet" ? args.sheetId : this.index.current;
    this.revision = res.revision;
    return res;
  }
  view() {
    return { ...this.index, ...this.current, revision: this.revision };
  }
  folder(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw Error("课程库编号错误");
    return join(this.root, id);
  }
  async init(legacy = []) {
    await this.load("init_sheet", { legacy });
    return this.view();
  }
  async loadSheet(sheetId) {
    await this.load("load_sheet", { sheetId });
  }
  async open(sheetId) {
    await this.load("open_sheet", { sheetId });
    return this.view();
  }
  async importFile(path, source = "文件导入") {
    await this.load("import_sheet", { path, source });
    return this.view();
  }
  async create(data, selection, source, rules = {}, draft = {}, sync = {}) {
    await this.load("create_sheet", {
      data,
      selection,
      source,
      rules,
      draft,
      sync,
    });
    return this.view();
  }
  async syncLatest(result) {
    const { reused } = await this.load("sync_latest", { result });
    return { reused, sync: this.current.sync };
  }
  evaluate(selected, draft = {}, materialDefault = this.materialDefault) {
    return this.request("evaluate", { selected, draft, materialDefault });
  }
  async setSync(sync) {
    this.current.sync = await this.request("save_sync", { sync });
  }
  async change({ id, selected, week, draft, revision, gesture, field }) {
    if (!this.current || id !== this.index.current)
      throw Error("课程库已切换，请重试");
    const res = await this.request("save_selection", {
      selected,
      week,
      draft,
      gesture,
      field,
      revision: revision ?? this.revision,
    });
    return res.plan;
  }
  exportTo(path, types, only) {
    return this.request("export_files", {
      path,
      types,
      only,
      date: new Date().toISOString().slice(0, 10),
    });
  }
}
