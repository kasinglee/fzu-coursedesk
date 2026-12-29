import {
  BrowserWindow,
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
import { syncLatest } from "./drafts.mjs";
import { Portal } from "./portal.mjs";

import pkg from "../package.json" with { type: "json" };
const release = pkg.version.split(".").slice(0, 2).join(".");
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
  let lib;
  const portal = new Portal(
    engine,
    (type, value) => {
      if (!wc.isDestroyed()) wc.send("portal", type, value);
    },
    makePortalSession,
  );
  portal.hidden = hidden;
  portal.host = win;
  function view() {
    return {
      ...lib.view(),
      ...accounts.describe(),
      release,
      connected: !!portal.link && portal.link.id === lib.index.current,
    };
  }
  async function validate({ id, account }) {
    if (
      id !== lib.index.current ||
      account !== accounts.current ||
      !lib.current?.rules.live
    )
      throw Error("请先连接当前账号的投分页。");
    return lib.evaluate(lib.current.plan.selected, lib.current.bid.draft);
  }
  const actions = {
    updates: async (arg) => {
      await updatesReady;
      if (arg?.op === "release") return shell.openExternal(releases);
      return updates.action(arg);
    },
    start: async () => {
      await accounts.init();
      lib = accounts.lib;
      return view();
    },
    duo: (sides) => accounts.compare(sides),
    account: async (opts) => {
      portal.cancel();
      await accounts.save(opts);
      lib = accounts.lib;
      return view();
    },
    switchAccount: async (id) => {
      portal.cancel();
      await accounts.activate(id);
      lib = accounts.lib;
      return view();
    },
    open: async (id) => {
      if (id !== lib.index.current) portal.cancel();
      await lib.open(id);
      return view();
    },
    folder: async () => {
      const error = await shell.openPath(lib.root);
      if (error) throw Error(error);
    },
    change: async (opts) => {
      portal.ticket = null;
      if (opts.account !== accounts.current) throw Error("账号已切换");
      const plan = await lib.change(opts);
      return { plan, bid: lib.current.bid };
    },
    detail: (row) => engine.run("detail", { row }),
    import: async () => {
      const pick = await dialog.showOpenDialog(win, {
        title: "导入课程列表",
        properties: ["openFile"],
        filters: [{ name: "课程 JSON（平铺或合并）", extensions: ["json"] }],
      });
      if (!pick.canceled) {
        await lib.importFile(pick.filePaths[0]);
        portal.cancel();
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
    quick: async ({ account, light, bounds }) => {
      if (account !== accounts.current) throw Error("账号已切换，请重试。");
      return portal.launch(accounts.active, true, {
        light: !!light,
        bounds,
        taken: accounts.all
          .filter((a) => a.id !== account && a.number)
          .map((a) => a.number),
      });
    },
    place: ({ bounds, result = false }) => portal.place(bounds, result),
    latest: async ({ account, details, resumeId }) => {
      if (
        !portal.quick ||
        account !== accounts.current ||
        portal.account.id !== account ||
        !portal.verified ||
        !portal.candidate
      )
        throw Error("未能核对登录学号，请重新登录。");
      const session = portal.session;
      const result = await portal.read(!!details);
      if (!portal.quick || portal.session !== session)
        throw Error("同步已取消");
      if (!accounts.active.number) {
        await accounts.save({ ...accounts.active, number: portal.candidate });
        lib = accounts.lib;
      }
      if (
        accounts.active.number !== portal.candidate ||
        session !== portal.session
      )
        throw Error("账号已变更，请重新登录。");
      result.resumeId = resumeId;
      const info = await syncLatest(lib, result);
      if (result.edit && portal.link) portal.park(lib.index.current);
      else portal.cancel();
      return { view: view(), failed: result.failed, ...info };
    },
    login: ({ edit = false } = {}) => {
      if (edit && !accounts.active.number) throw Error("请先绑定学号。");
      return portal.launch(accounts.active, edit);
    },
    disconnect: () => portal.cancel(),
    review: async (opts) =>
      portal.review(opts.id, opts.account, await validate(opts)),
    submit: async (opts) => {
      const bid = await validate(opts);
      const embedded = !!portal.quick;
      const reply = await portal.submit(opts.nonce, opts.id, opts.account, bid);
      if (!reply.blocked) {
        const sync = { ...lib.current.sync, attempt: Date.now() };
        try {
          await lib.setSync(sync);
        } catch {
          return {
            ...reply,
            embedded,
            message:
              "已发起提交，但未能保存操作时间。请先核对学校记录，切勿重复提交。",
          };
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
      const result = await portal.read(false);
      const rules = result.edit?.rules;
      if (
        !rules ||
        JSON.stringify(rules) !== JSON.stringify(lib.current.rules)
      ) {
        portal.invalidate();
        throw Error(
          "官网班级、已有投分或额度有变化，请改用「新建同步」保留旧稿并重新读取。",
        );
      }
      portal.park(lib.index.current);
      return view();
    },
    cancel: () => portal.cancel(),
    read: async ({ details, retain }) => {
      const selection =
        retain && lib.current
          ? await engine.run("export", {
              format: "selection",
              selected: lib.current.plan.selected,
              week: lib.current.plan.week,
            })
          : {};
      const { data, failed, edit } = await portal.read(!!details);
      if (edit) {
        await lib.create(
          data,
          { selected_orders: edit.selected, current_week: 1 },
          "教务投分",
          edit.rules,
          edit.draft,
        );
        portal.park(lib.index.current);
      } else {
        await lib.create(data, selection, "教务同步");
        portal.cancel();
      }
      return { view: view(), failed };
    },
  };
  // Serialize mutations with exports, while keeping the cancel channel responsive.
  let tail = Promise.resolve();
  let quitting = false;
  for (const [name, fn] of Object.entries(actions))
    ipcMain.handle("course:" + name, async (event, arg) => {
      if (event.sender !== wc || event.senderFrame !== wc.mainFrame)
        return { error: "无法访问" };
      try {
        if (name === "cancel" || name === "place" || name === "updates")
          return { value: await fn(arg) };
        const run = tail.then(() => fn(arg));
        tail = run.catch(() => {});
        return { value: await run };
      } catch (e) {
        return { error: e.message || "操作失败" };
      }
    });
  win.on("close", (e) => {
    e.preventDefault();
    if (quitting) return;
    quitting = true;
    portal.cancel();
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
    for (const name of Object.keys(actions))
      ipcMain.removeHandler("course:" + name);
    updates.close();
    engine.close();
    portal.cancel();
  });
  if (!hidden) win.once("ready-to-show", () => win.show());
  win.loadFile(join(root, "ui/index.html"));
  return win;
}
