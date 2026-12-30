import {
  BrowserWindow,
  safeStorage,
  app,
  shell,
  dialog,
  ipcMain,
  Menu,
  net,
} from "electron";
import { createUpdateManager, releases } from "./updates/manager.mjs";
import { join, dirname } from "node:path";
import { Engine } from "./engine.mjs";
import { Accounts } from "./accounts.mjs";
import { Passwords } from "./passwords.mjs";
import { CampusSessions } from "./campus-sessions.mjs";
import { createService } from "./mcp-service.mjs";
import { readAccess, serveBridge } from "./mcp-pipe.mjs";

import pkg from "../package.json" with { type: "json" };
const release = pkg.version;
const root = join(import.meta.dirname, "..");
export function legacyPaths() {
  const dirs = app.isPackaged
    ? [
        dirname(process.execPath),
        join(dirname(process.execPath), ".."),
        join(dirname(process.execPath), "../../.."),
      ]
    : [join(root, "..")];
  return dirs.map((d) =>
    join(d, "course_scraper/course_notes/json/courses_flat.json"),
  );
}
export function startWindow({
  profile = app.getPath("userData"),
  legacy = legacyPaths(),
  hidden = false,
  previous = null,
  makePortalSession = undefined,
  updateOptions = {},
  projectTools = app.isPackaged && !hidden,
} = {}) {
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1000,
    minHeight: 660,
    show: false,
    title: "福大课表 " + release,
    backgroundColor: "#181818",
    icon: join(root, "ui/app.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      offscreen: hidden,
      backgroundThrottling: !hidden,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
      preload: join(import.meta.dirname, "preload.cjs"),
    },
  });
  const wc = win.webContents;
  wc.on("will-navigate", (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  const engine = new Engine();
  const updates = createUpdateManager({
    engine,
    profile,
    current: pkg.version,
    fetcher: (url, init) => net.fetch(url, { ...init, credentials: "omit" }),
    notify: (value) => {
      if (!wc.isDestroyed()) wc.send("portal", "updates", value);
    },
    ...updateOptions,
  });
  const updatesReady = updates.init();
  const accounts = new Accounts(profile, engine, legacy, previous);
  const passwords = new Passwords(profile, safeStorage, engine);
  let lib, peer, peerEngine;
  function clearPeer() {
    peerEngine?.close();
    peer = peerEngine = null;
  }
  async function compare(sides) {
    const model = await accounts.compare(sides);
    const side = model.profiles.findIndex(
      (p) => p?.account === accounts.current && p.sheet === lib.index.current,
    );
    const other = side < 0 ? null : model.profiles[1 - side];
    if (!other || other.sheet !== other.current) {
      clearPeer();
      return model;
    }
    if (
      peer?.account !== other.account ||
      peer?.lib.index.current !== other.current
    ) {
      clearPeer();
      peerEngine = engine.fork();
      const library = accounts.libraryFor(other.account, peerEngine);
      await library.init([]);
      peer = { account: other.account, lib: library };
    }
    model.peer = {
      ...peer.lib.view(),
      account: accounts.all.find((a) => a.id === other.account),
    };
    return model;
  }
  let tail = Promise.resolve();
  const enqueue = (fn) => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
  const campus = new CampusSessions({
    accounts,
    passwords,
    engine,
    win,
    hidden,
    makePortalSession,
    enqueue,
  });
  function view() {
    const connections = campus.connections();
    return {
      ...lib.view(),
      ...accounts.describe(),
      savedPasswords: passwords.ids,
      release,
      connections,
      connected:
        !!lib.index.current &&
        connections[accounts.current] === lib.index.current,
    };
  }
  async function validate({ id, account }) {
    if (
      id !== lib.index.current ||
      account !== accounts.current ||
      !lib.current?.rules.live
    )
      throw Error("请先连接当前账号的投分页。");
    return (await lib.request("prepare_submission", { allowPending: true }))
      .bid;
  }
  let bridge;
  async function startProjectTools() {
    if (!projectTools || bridge || process.platform !== "win32") return;
    try {
      const access = await readAccess(profile);
      bridge = serveBridge(access, (name, args) =>
        enqueue(() => {
          if (quitting) throw Error("课表正在关闭。");
          return service.remote(name, args);
        }),
      );
      await bridge.ready;
    } catch (e) {
      if (e.code !== "ENOENT")
        console.warn("未能启用本机课表 MCP，请检查项目配置或重启应用。");
    }
  }
  const actions = {
    updates: async (arg) => {
      await updatesReady;
      if (arg?.op === "release") return shell.openExternal(releases);
      return updates.action(arg);
    },
    start: async () => {
      await Promise.all([accounts.init(), passwords.init()]);
      lib = accounts.lib;
      await startProjectTools();
      return view();
    },
    compare_timetables: compare,
    copy_plan: ({ from, to, types, before }) => {
      const source = from === lib.index.current ? lib : peer?.lib;
      const target = source === lib ? peer?.lib : lib;
      if (
        !source ||
        !target ||
        from !== source.index.current ||
        to !== target.index.current
      )
        throw Error("课表已变化，请重新核对");
      return accounts.command("copy_plan", {
        from,
        to,
        types,
        before,
        sourceSlot: source.engine.slot,
        targetSlot: target.engine.slot,
      });
    },
    setMaterialDefault: async (value) => {
      await accounts.setMaterialDefault(value, peer?.lib);
      campus.clearTickets();
      return {
        materialDefault: accounts.preferences.materialDefault,
        bid: lib.current?.bid,
        revision: lib.revision,
      };
    },
    save_account: async (opts) => {
      const before = accounts.current;
      await accounts.save(opts, { use: opts.use === true });
      if (before === accounts.current) return accounts.describe();
      campus.clearTickets();
      clearPeer();
      lib = accounts.lib;
      return view();
    },
    switch_account: async (id) => {
      if (id === accounts.current) return view();
      await accounts.activate(id);
      campus.clearTickets();
      clearPeer();
      lib = accounts.lib;
      return view();
    },
    switch_sheet: async (id) => {
      if (id !== lib.index.current) campus.cancel();
      await lib.open(id);
      return view();
    },
    folder: async () => {
      const error = await shell.openPath(lib.root);
      if (error) throw Error(error);
    },
    save_selection: async (opts) => {
      const target =
        opts.peer && opts.account === peer?.account
          ? peer?.lib
          : !opts.peer && opts.account === accounts.current
            ? lib
            : null;
      if (!target) throw Error("账号已切换，请刷新后重试。");
      const browser = campus.browsers.get(opts.account);
      if (browser) browser.ticket = null;
      const plan = await target.change(opts);
      return { plan, bid: target.current.bid, revision: target.revision };
    },
    get_class_details: (row) =>
      lib.request("get_class_details", { classId: row }),
    import: async () => {
      const pick = await dialog.showOpenDialog(win, {
        title: "导入课程列表",
        properties: ["openFile"],
        filters: [{ name: "课程 JSON（平铺或合并）", extensions: ["json"] }],
      });
      if (!pick.canceled) {
        await lib.importFile(pick.filePaths[0]);
        campus.cancel();
        return view();
      }
    },
    export: async ({ types, only }) => {
      const pick = await dialog.showOpenDialog(win, {
        title: "选择导出目录",
        properties: ["openDirectory", "createDirectory"],
      });
      if (!pick.canceled) {
        const { dir, count } = await lib.exportTo(
          pick.filePaths[0],
          types,
          !!only,
        );
        await shell.openPath(dir);
        return count;
      }
    },
    remember: (opts) => campus.remember(opts),
    forgetPassword: async (id) => {
      if (!accounts.all.some((a) => a.id === id)) throw Error("账号不存在。");
      await passwords.forget(id);
      return passwords.ids;
    },
    sync_courses: (opts) => campus.quick(opts),
    place: (opts) => campus.place(opts),
    latest: async (opts) => {
      const result = await campus.latest(opts);
      if (result.account === peer?.account) clearPeer();
      return { ...result, view: view() };
    },
    login: ({ edit = false } = {}) => {
      if (edit && !accounts.active.number) throw Error("请先绑定学号。");
      return campus.active.launch(accounts.active, edit);
    },
    disconnect_account: (options) => campus.cancel(options),
    dismissReview: ({ account, nonce }) => {
      const browser = campus.browsers.get(account);
      if (browser?.ticket?.nonce === nonce) browser.ticket = null;
    },
    prepare_submission: async (opts) =>
      campus.active.review(opts.id, opts.account, await validate(opts)),
    confirm_on_device: async (opts) => {
      const bid = await validate(opts);
      const browser = campus.active;
      const embedded = !!browser.quick;
      const previous = lib.current.sync;
      const order = await engine.run("domain", {
        method: "intent",
        args: { rules: lib.current.rules, picks: bid.picks },
      });
      const submitted = { ...previous, attempt: order.attempt, receipt: order };
      await lib.setSync(submitted);
      let reply;
      try {
        reply = await browser.submit(opts.nonce, opts.id, opts.account, bid);
      } catch (e) {
        await lib.setSync(previous);
        throw e;
      }
      if (reply.blocked) await lib.setSync(previous);
      else {
        try {
          const fresh = await browser.readResult(opts.id, opts.account);
          const receipt = await engine.run("domain", {
            method: "read_back",
            args: { order, snapshot: fresh },
          });
          await lib.setSync({
            ...submitted,
            receipt,
            attempt: receipt.state === "matched" ? undefined : order.attempt,
          });
        } catch {
          // A recorded intent without an independent read is always unverified.
        }
      }
      return {
        ...reply,
        embedded: embedded && !reply.blocked,
        sync: lib.current.sync,
      };
    },
    reconnect: async (opts) => {
      await validate(opts);
      const result = await campus.active.read(false);
      const rules = result.edit?.rules;
      if (
        !rules ||
        JSON.stringify(rules) !== JSON.stringify(lib.current.rules)
      ) {
        campus.active.invalidate();
        throw Error(
          "官网班级、已有投分或额度有变化，请改用「新建同步」保留旧稿并重新读取。",
        );
      }
      campus.active.park(lib.index.current);
      return view();
    },
    cancel: (options) => campus.cancel(options),
    read: async ({ details, retain }) => {
      const selection =
        retain && lib.current
          ? await engine.run("export", {
              format: "selection",
              selected: lib.current.plan.selected,
              week: lib.current.plan.week,
            })
          : {};
      const { data, failed, edit } = await campus.active.read(!!details);
      if (edit) {
        await lib.create(
          data,
          { selected_orders: edit.selected, current_week: 1 },
          "教务投分",
          edit.rules,
          edit.draft,
        );
        campus.active.park(lib.index.current);
      } else {
        await lib.create(data, selection, "教务同步");
        campus.active.cancel();
      }
      return { view: view(), failed };
    },
  };
  const independent = new Set([
    "sync_courses",
    "latest",
    "cancel",
    "place",
    "updates",
  ]);
  let quitting = false;
  const service = createService({
    accounts,
    campus,
    actions,
    view,
    getPeer: () => peer,
    lock: async () =>
      !quitting &&
      !wc.isDestroyed() &&
      (await wc.executeJavaScript("window.beginCourseTool?.() ?? false")),
    finish: (message) => {
      if (wc.isDestroyed() || quitting) return;
      if (!hidden && ["review", "sync"].includes(message.kind)) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
      wc.send("portal", "courseTool", message);
    },
  });
  ipcMain.handle("course:invoke", async (event, { method, args }) => {
    if (event.sender !== wc || event.senderFrame !== wc.mainFrame)
      return { error: "无法访问" };
    const call = () => service.desktop(method, args);
    try {
      return {
        value: await (independent.has(method) ? call() : enqueue(call)),
      };
    } catch (e) {
      return { error: e.message || "操作失败" };
    }
  });
  win.on("close", (e) => {
    e.preventDefault();
    if (quitting) return;
    quitting = true;
    campus.close();
    // The last keystrokes may still be waiting in the renderer's save queue.
    // Drain that queue before awaiting the main-process mutations.
    const flushed =
      wc.isDestroyed() || wc.isCrashed()
        ? Promise.resolve(true)
        : wc
            .executeJavaScript("window.flushDraft?.() ?? true")
            .catch(() => true);
    flushed.then(async (ok) => {
      await tail;
      if (win.isDestroyed()) return;
      if (!ok) {
        quitting = false;
        return;
      }
      win.destroy();
    });
  });
  win.on("closed", () => {
    ipcMain.removeHandler("course:invoke");
    bridge?.close();
    updates.close();
    clearPeer();
    engine.close();
    campus.close();
  });
  if (!hidden) win.once("ready-to-show", () => win.show());
  win.loadFile(join(root, "ui/index.html"));
  return win;
}
