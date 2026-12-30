import { join } from "node:path";
import { cp, stat } from "node:fs/promises";
import { Library } from "./library.mjs";

// Electron supplies the Windows profile location and discovers the old
// installation. Rust owns validation, account files and course snapshots.
export class Accounts {
  constructor(profile, engine, legacy, previous) {
    this.root = profile;
    this.path = join(profile, "profiles.json");
    this.engine = engine;
    this.legacy = legacy;
    this.previous = previous;
    this.preferences = {};
  }
  command(method, args = {}) {
    return this.engine.run("domain", {
      method,
      args: { ...args, root: this.root },
    });
  }
  async init() {
    if (this.previous && !(await stat(this.path).catch(() => false))) {
      const old = join(this.previous, "library");
      if (await stat(join(old, "index.json")).catch(() => false))
        await cp(old, join(this.root, "library"), {
          recursive: true,
          force: false,
          filter: (src) => !src.endsWith(".tmp"),
        });
    }
    const { profiles, materialDefault, materialMethods } =
      await this.command("init_accounts");
    this.preferences.materialDefault = materialDefault;
    this.materialMethods = materialMethods;
    this.all = profiles.items;
    return this.activate(profiles.current);
  }
  get active() {
    return this.all.find((a) => a.id === this.current);
  }
  describe() {
    return {
      accounts: this.all,
      account: this.active,
      materialMethods: this.materialMethods,
      materialDefault: this.preferences.materialDefault,
    };
  }
  async setMaterialDefault(value, peer) {
    this.preferences.materialDefault = await this.command(
      "set_material_default",
      { value },
    );
    for (const lib of [this.lib, peer])
      if (lib?.current)
        await lib.request("refresh_default", { materialDefault: value });
  }
  libraryFor(id, engine = this.engine) {
    if (
      !this.all.some((a) => a.id === id) ||
      !(id === "self" || /^[0-9a-f-]{36}$/.test(id))
    )
      throw Error("找不到这个账号");
    const root =
      id === "self"
        ? join(this.root, "library")
        : join(this.root, "accounts", id, "library");
    return new Library(root, engine, this.preferences);
  }
  compare(sides, week) {
    return this.command("compare_timetables", { sides, week });
  }
  async activate(id) {
    const library = this.libraryFor(id);
    try {
      await library.init(id === "self" ? this.legacy : []);
      const users = await this.command("activate_account", { accountId: id });
      this.all = users.items;
    } catch (error) {
      if (this.lib?.index.current) await this.lib.open(this.lib.index.current);
      throw error;
    }
    this.current = id;
    this.lib = library;
    return this.describe();
  }
  async save(record, { use = true } = {}) {
    const users = await this.command("save_account", {
      record: { ...record, use },
    });
    this.all = users.items;
    if (users.current !== this.current) return this.activate(users.current);
    return this.describe();
  }
}
