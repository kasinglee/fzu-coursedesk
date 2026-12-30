import { Portal } from "./portal.mjs";

// A school browser belongs to an account, independently of the editor's focus.
// A replacement also gets a new Portal, so late events cannot target a retry.
export class CampusSessions {
  browsers = new Map();
  constructor({
    accounts,
    passwords,
    engine,
    win,
    hidden,
    makePortalSession,
    enqueue,
  }) {
    Object.assign(this, {
      accounts,
      passwords,
      engine,
      win,
      hidden,
      makePortalSession,
      enqueue,
    });
  }
  get active() {
    const id = this.accounts.current;
    return this.browsers.get(id) || this.create(id);
  }
  create(id, request) {
    const wc = this.win.webContents;
    const browser = new Portal(
      this.engine,
      (type, value) => {
        if (this.browsers.get(id) === browser && !wc.isDestroyed())
          wc.send("portal", type, value, id, request);
      },
      this.makePortalSession,
    );
    browser.host = this.win;
    browser.hidden = this.hidden;
    browser.request = request;
    this.browsers.set(id, browser);
    return browser;
  }
  connections() {
    return Object.fromEntries(
      [...this.browsers].flatMap(([id, p]) =>
        p.link?.id && p.link.account === id && p.verified
          ? [[id, p.link.id]]
          : [],
      ),
    );
  }
  clearTickets() {
    for (const p of this.browsers.values()) p.ticket = null;
  }
  cancel({ account = this.accounts.current, request } = {}) {
    const p = this.browsers.get(account);
    if (
      !p ||
      (request && (p.request !== request || p.link?.id || p.committing))
    )
      return;
    p.cancel();
    this.browsers.delete(account);
  }
  close() {
    for (const p of this.browsers.values()) p.cancel();
    this.browsers.clear();
  }
  place({ account = this.accounts.current, request, bounds, result = false }) {
    const p = this.browsers.get(account);
    if (p && (!request || p.request === request)) p.place(bounds, result);
  }
  async remember({ account, request, enabled }) {
    const p = this.browsers.get(account);
    if (
      !p?.quick ||
      p.request !== request ||
      p.verified ||
      p.account.id !== account ||
      typeof enabled !== "boolean"
    )
      throw Error("登录窗口已切换，请重试。");
    if (enabled && !this.passwords?.enabled)
      throw Error("系统加密不可用，无法保存密码。");
    if (!enabled) await this.passwords.forget(account);
    if (this.browsers.get(account) === p && p.quick) {
      p.quick.remember = enabled;
      for (const pane of p.windows)
        if (!pane.isDestroyed())
          pane.webContents.send("campus:remember", enabled);
    }
    return this.passwords.ids;
  }
  async quick({ account, light, bounds, request, parallel }) {
    const profile = this.accounts.all.find((a) => a.id === account);
    if (!profile) throw Error("账号不存在，请重新选择。");
    if (this.browsers.get(account)?.committing)
      throw Error("正在保存课表，请稍后重试。");
    this.cancel({ account });
    const p = this.create(account, request);
    const taken = (number) =>
      this.accounts.all.some(
        (a) => a.id !== account && (a.number || a.prefill) === number,
      ) ||
      [...this.browsers].some(
        ([id, other]) => id !== account && other.candidate === number,
      );
    await p.launch(profile, true, {
      light: !!light,
      bounds,
      taken,
      parallel: !!parallel,
      passwords: this.passwords,
      remember: !!(
        this.passwords?.enabled &&
        profile.number &&
        this.passwords.ids.includes(profile.id)
      ),
    });
  }
  async latest({ account, request, details, resumeId }) {
    const p = this.browsers.get(account);
    if (
      !p?.quick ||
      p.request !== request ||
      p.account.id !== account ||
      !p.verified ||
      !p.candidate ||
      p.committing ||
      p.link?.id
    )
      throw Error("未能核对登录学号，请重新登录。");
    const session = p.session;
    // Network and page reads run in parallel. Only the final on-disk update
    // joins the editor's save queue, including simultaneous first bindings.
    const result = await p.read(!!details);
    return this.enqueue(async () => {
      if (
        this.browsers.get(account) !== p ||
        !p.quick ||
        p.session !== session ||
        !p.verified
      )
        throw Error("同步已取消");
      const profile = this.accounts.all.find((a) => a.id === account);
      if (!profile || (profile.number && profile.number !== p.candidate))
        throw Error("账号已变更，请重新登录。");
      p.committing = true;
      // Loading a background library must not replace the editor's Rust catalog.
      const aux =
        account === this.accounts.current ? null : this.accounts.engine.fork();
      try {
        const lib = aux
          ? this.accounts.libraryFor(account, aux)
          : this.accounts.lib;
        if (aux) await lib.init([]);
        if (!profile.number)
          await this.accounts.save({ ...profile, number: p.candidate });
        if (p.session !== session) throw Error("同步已取消");
        result.resumeId = resumeId;
        const info = await lib.syncLatest(result);
        const sheet = lib.index.current;
        let passwordWarning = "";
        const sealed = p.quick?.pendingPassword;
        if (p.quick) delete p.quick.pendingPassword;
        if (p.quick?.remember && sealed) {
          try {
            const current = this.accounts.all.find((a) => a.id === account);
            await this.passwords.save(current, await sealed);
          } catch {
            passwordWarning = "课程已同步，但未能保存密码。";
          }
        }
        if (result.edit && p.link) p.park(sheet);
        else this.cancel({ account });
        return {
          account,
          sheet,
          count: lib.current.catalog.groups.length,
          term: lib.current.catalog.term,
          failed: result.failed,
          passwordWarning,
          ...info,
        };
      } finally {
        aux?.close();
        p.committing = false;
      }
    });
  }
}
