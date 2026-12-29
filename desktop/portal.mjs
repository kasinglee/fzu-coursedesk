import { CampusPane } from "./campus-pane.mjs";
import { BrowserWindow, session } from "electron";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { allowed, collect, isPortal, loginUrl } from "./collect.mjs";
import { courseForm, mapForm } from "./form.mjs";

const loginPage = (url) => {
  try {
    const u = new URL(url);
    return (
      u.origin === new URL(loginUrl).origin &&
      u.pathname.toLowerCase() === "/login.htm"
    );
  } catch {
    return false;
  }
};
const editing = (url) =>
  isPortal(url) &&
  /^\/student\/glxk\/xqxk\/xqxk_kclist\.aspx$/i.test(new URL(url).pathname);
const overview = (url) =>
  isPortal(url) &&
  /^\/student\/jscp\/TeaList\.aspx$/i.test(new URL(url).pathname);
const inspect = async (frame, args = { op: "inspect" }) =>
  frame.executeJavaScript(
    "(" + courseForm.toString() + ")(" + JSON.stringify(args) + ")",
  );
export class Portal {
  windows = new Set();
  controller = null;
  link = null;
  ticket = null;
  verified = false;
  constructor(
    engine,
    send,
    makeSession = () =>
      session.fromPartition("course-" + randomUUID(), { cache: false }),
  ) {
    this.engine = engine;
    this.send = send;
    this.makeSession = makeSession;
  }
  reveal() {
    const w = [...this.windows].at(-1);
    if (w && !this.hidden) {
      if (w.isMinimized()) w.restore();
      w.show();
      w.focus();
    }
  }
  place(bounds, result = false) {
    if (!this.quick) return;
    this.quick.bounds = bounds;
    const w = this.feedback ?? [...this.windows].at(-1);
    w?.place(bounds);
    if (result && this.finished && this.feedback) this.feedback.show();
  }
  async launch(account = {}, edit = false, quick = null) {
    if (
      !quick &&
      !this.quick &&
      !this.finished &&
      this.windows.size &&
      this.account?.id === account.id &&
      this.edit === edit
    ) {
      this.reveal();
      return;
    }
    this.cancel();
    this.quick = quick;
    this.feedback = null;
    this.candidate = null;
    this.overviewTerm = "";
    this.account = account;
    this.edit = edit;
    this.finished = false;
    this.session = this.makeSession();
    this.session.setPermissionRequestHandler((_wc, _permission, cb) =>
      cb(false),
    );
    this.session.setPermissionCheckHandler(() => false);
    this.session.on("will-download", (e) => e.preventDefault());
    await this.open(loginUrl);
  }
  async open(url) {
    if (!allowed(url)) throw Error("请使用福州大学教务系统页面");
    const options = {
      width: 1130,
      height: 810,
      show: false,
      title: "福州大学教务系统",
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(import.meta.dirname, "login.cjs"),
        session: this.session,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    };
    const w = this.quick
      ? new CampusPane(
          this.host,
          options.webPreferences,
          this.hidden,
          this.quick.bounds,
        )
      : new BrowserWindow(options);
    this.windows.add(w);
    w.on("closed", () => {
      if (!this.windows.delete(w)) return;
      if (!this.windows.size) {
        this.controller?.abort();
        this.invalidate();
        this.verified = false;
        this.session?.clearStorageData().catch(() => {});
        this.session = null;
        this.send("closed");
      }
    });
    const wc = w.webContents;
    const trusted = (e) =>
      this.windows.has(w) &&
      e.sender === wc &&
      e.senderFrame === wc.mainFrame &&
      loginPage(e.senderFrame.url);
    wc.ipc.on("campus:login", (e, method, id) => {
      if (!this.quick || !trusted(e)) {
        e.returnValue = null;
        return;
      }
      if (method === "settings") {
        e.returnValue = {
          light: this.quick.light,
          number: this.account.number || "",
        };
        return;
      }
      if (
        !["identify", "submit"].includes(method) ||
        typeof id !== "string" ||
        !/^\d{6,16}$/.test(id)
      ) {
        e.returnValue = "请填写正确的学号";
        return;
      }
      if (this.account.number && id !== this.account.number) {
        e.returnValue = "请切换到对应账号";
        return;
      }
      if (this.quick.taken.includes(id)) {
        e.returnValue = "学号已绑定其他账号，请在账号管理中切换。";
        return;
      }
      if (method === "submit") {
        this.candidate = id;
        this.verified = true;
        w.hide();
        this.send("quickStep", "正在登录教务系统…");
      }
      e.returnValue = true;
    });
    wc.ipc.on("campus:display", (e, type) => {
      if (!this.quick || !trusted(e)) return;
      if (type === "login") {
        this.verified = false;
        w.show();
        this.send("quickLogin");
      } else if (type === "cancel") this.send("quickClose");
      else if (type === "unsupported")
        this.send("error", "学校登录表单发生变化，请改用手动同步。");
    });
    wc.ipc.handle("course:read-login-image", async (event, mask) => {
      if (
        event.sender !== wc ||
        event.senderFrame !== wc.mainFrame ||
        !loginPage(wc.getURL()) ||
        typeof mask !== "string" ||
        mask.length !== 720
      )
        return null;
      return this.engine.run("readLoginImage", { mask });
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (allowed(url))
        this.open(url).catch(() => this.send("error", "打开教务窗口失败"));
      return { action: "deny" };
    });
    for (const event of ["will-navigate", "will-redirect"])
      wc.on(event, (e) => {
        if (!allowed(e.url)) e.preventDefault();
      });
    wc.on("did-frame-finish-load", (_, isMain, pid, rid) => {
      if (w.isDestroyed()) return;
      const frame = wc.mainFrame.framesInSubtree.find(
        (f) => f.processId === pid && f.routingId === rid,
      );
      if (frame && !loginPage(frame.url)) {
        const requested = frame.url;
        this.navigate(frame, isMain).catch(() => {
          if (
            this.quick &&
            !this.finished &&
            this.windows.has(w) &&
            !frame.detached &&
            frame.url === requested &&
            !wc.isLoading()
          )
            this.send("error", "无法读取选课入口，可重试或改用手动同步。");
        });
      }
    });
    wc.on("did-start-navigation", (e) => {
      const link = this.link;
      if (
        link &&
        link.wc === wc &&
        !e.isInPlace &&
        (e.isMainFrame ||
          (link.routingId === e.frameRoutingId &&
            link.processId === e.frameProcessId))
      ) {
        this.invalidate();
        this.finished = true;
        this.send("expired");
      }
      if (e.isMainFrame && /\/login\.htm/i.test(e.url || "")) {
        this.verified = false;
        this.invalidate();
      }
    });
    // Restore only the bound identifier after login page reloads.
    let binding = Promise.resolve();
    wc.on("dom-ready", () => {
      if (this.quick || !loginPage(wc.getURL()) || !this.account.number) return;
      const currentAccount = this.account.id;
      binding = wc
        .executeJavaScript(
          `(()=>{
          const u=document.querySelector('input#UserName[type=text]')
          if(!u)return false
          u.value=${JSON.stringify(this.account.number)}
          u.readOnly=true
          return u.value===${JSON.stringify(this.account.number)}
       })()`,
        )
        .then((ok) => {
          if (
            !wc.isDestroyed() &&
            currentAccount === this.account.id &&
            loginPage(wc.getURL())
          )
            this.verified = ok;
        })
        .catch(() => {});
    });
    try {
      await w.loadURL(url);
      await binding;
      if (!this.quick) this.reveal();
    } catch (e) {
      if (e.code === "ERR_ABORTED" || !this.windows.has(w)) return;
      if (!w.isDestroyed()) w.destroy();
      throw Error("无法打开教务系统，请检查校园网连接与网站证书。");
    }
  }
  async navigate(frame, main) {
    if (!isPortal(frame.url)) return;
    const path = new URL(frame.url).pathname;
    if (this.finished) return;
    if (this.quick && main && /\/logincheck\.asp$/i.test(path)) {
      const rejected = await frame
        .executeJavaScript(
          `(()=>{
          const t=document.body.innerText
          if(/验证码.{0,10}(错|失效|不正确|过期)/.test(t))return "验证码已失效或有误，请换一题后登录。"
          if(/(密码|学号|用户|帐号|账号|登录).{0,14}(错误|不存在|失败|不正确|锁定)/.test(t))return "学校未接受本次登录，请核对学号、密码和验证码。"
          return ""
        })()`,
        )
        .catch(() => "");
      if (rejected) this.send("error", rejected);
      return;
    }
    if (main && /^\/home\/index\/?$/i.test(path) && this.edit) {
      if (this.quick) this.send("quickStep", "登录成功，正在查找最新学期选课…");
      const found = await frame.executeJavaScript(`(async()=>{
       const find=t=>[...document.querySelectorAll("a")].find(a=>[a.innerText,a.textContent].some(x=>x?.replace(/\\s/g,'')===t))
       for(let i=0;i<35;i++){
         if(find("学期选课")){
           if(!find("学期选课").getClientRects().length)find("各类选课")?.click()
           find("学期选课").click()
           return true
         }
         await new Promise(done=>setTimeout(done,180))
       }
       return false
     })()`);
      if (!found && this.quick)
        this.send("error", "教务首页未找到「学期选课」，请检查选课开放情况。");
    }
    if (this.finished) return;
    if (overview(frame.url) && this.edit) {
      if (this.quick) {
        this.send("quickStep", "正在核对本轮课程、班次和积分…");
        this.overviewTerm = await frame.executeJavaScript(
          `(document.body.innerText.replace(/\\s/g,'').match(/\\d{4}[-–—]\\d{4}学年第?0?[一二三123]学期/)||[])[0]||''`,
        );
      }
      const opened = await frame.executeJavaScript(`(()=>{
       const start=document.getElementById('ContentPlaceHolder1_Button_xk')
       if(start?.value.replace(/\\s/g,'')!=='开始选课'||start.disabled)return false
       start.click()
       return true
     })()`);
      if (!opened && this.quick) {
        this.edit = false;
        this.send("latest", "preview");
      } else if (!opened)
        this.send("error", "学校未开放投分入口，可改用普通同步。");
    } else if (editing(frame.url)) {
      this.send(this.quick ? "latest" : "editable", "live");
    } else if (overview(frame.url)) this.send("ready");
  }
  invalidate() {
    this.ticket = null;
    this.link = null;
  }
  cancel() {
    this.invalidate();
    this.controller?.abort();
    const previous = [...this.windows];
    this.windows.clear();
    this.session?.clearStorageData().catch(() => {});
    this.session = null;
    this.quick = null;
    this.candidate = null;
    this.feedback = null;
    for (const window of previous) window.destroy();
    if (previous.length) this.send("closed");
    this.verified = false;
  }
  async read(withDetails) {
    if (!this.windows.size) throw Error("请先打开教务窗口登录");
    if (this.controller) throw Error("正在读取，请稍候");
    const ctl = (this.controller = new AbortController());
    try {
      for (const w of [...this.windows].reverse()) {
        for (const frame of w.webContents.mainFrame.framesInSubtree) {
          const base = frame.url;
          const edit = editing(base);
          if (!edit && (!overview(base) || this.edit)) continue;
          const selector = edit
            ? "#ContentPlaceHolder1_DataList_kc"
            : "#ContentPlaceHolder1_DataList_xxk";
          const html = await frame
            .executeJavaScript(
              `document.querySelector('table${selector}')?.outerHTML||''`,
            )
            .catch(() => "");
          if (!html || frame.url !== base) continue;
          if (typeof html !== "string" || html.length > 10_000_000)
            throw Error("列表页面过大");
          const snapshot = edit && this.edit ? await inspect(frame) : null;
          const result = await collect({
            html,
            base,
            session: this.session,
            signal: ctl.signal,
            engine: this.engine,
            withDetails,
            progress: (value) => this.send("progress", value),
          });
          if (this.quick && this.overviewTerm)
            result.data.term = this.overviewTerm;
          if (edit && this.edit) {
            const mapped = mapForm(snapshot, result.data.courses);
            if (!mapped)
              throw Error("教务表格与教学班未能逐行匹配，已停止连接。");
            if (
              snapshot.rows.some(
                (r) => r.pool == null && !r.locked && !r.disabled,
              )
            )
              throw Error(
                "无法区分部分班级的必修或选修积分，请在教务窗口核对页面。",
              );
            if (!snapshot.actionable)
              throw Error(
                "该页面不是可完整提交的积分选课表。请检查轮次和表格。",
              );
            if (mapped.rules.caps.includes(null))
              throw Error("无法核实两类积分额度，已停用提交。");
            if (!this.verified)
              throw Error("无法核对教务账号，请在账号管理绑定学号后重新连接。");
            const term = (snapshot.info + "\n" + this.overviewTerm).match(
              /(\d{4})[-–—](\d{4})学年第?0?([一二三123])学期/,
            );
            if (term)
              result.data.term =
                term[1] + "–" + term[2] + " 学年 · 第" + term[3] + "学期";
            const expected = JSON.stringify(snapshot);
            if (expected !== JSON.stringify(await inspect(frame)))
              throw Error("同步期间选课页面发生变化，请重新读取。");
            this.link = {
              frame,
              expected,
              account: this.account.id,
              base,
              wc: w.webContents,
              routingId: frame.routingId,
              processId: frame.processId,
            };
            mapped.rules.original = snapshot.rows.map((r, i) => [
              r.key,
              r.checked,
              r.score,
              r.selected,
              result.data.courses[i].kcdm,
            ]);
            mapped.rules.term = result.data.term || "";
            const rounds = new Set(
              [...snapshot.info.matchAll(/第([一二12])轮/g)].map((m) =>
                ["一", "1"].includes(m[1]) ? 1 : 2,
              ),
            );
            if (rounds.size === 1) mapped.rules.round = [...rounds][0];
            result.edit = mapped;
          }
          return result;
        }
      }
      throw Error(
        this.edit
          ? "未找到投分页，请在「各类选课 → 学期选课」中点击「开始选课」。"
          : "尚未找到课程列表，请进入「学期选课」。",
      );
    } catch (e) {
      if (ctl.signal.aborted) throw Error("已取消读取");
      throw e;
    } finally {
      ctl.abort();
      this.controller = null;
    }
  }
  park(id) {
    if (!this.link) throw Error("教务连接已断开，请重新连接。");
    this.link.id = id;
    for (const w of this.windows) w.hide();
  }
  async check(id, account) {
    const link = this.link;
    if (
      !this.verified ||
      !link ||
      link.id !== id ||
      link.account !== account ||
      link.frame.detached ||
      link.frame.url !== link.base ||
      !editing(link.base)
    )
      throw Error("登录或课程数据已变化，请重新连接。");
    const current = await inspect(link.frame);
    if (this.link !== link || JSON.stringify(current) !== link.expected)
      throw Error("教务页面发生变化，请重新同步。");
    return link;
  }
  async review(id, account, bid) {
    this.ticket = null;
    if (bid.errors.length) throw Error("当前投分未通过检查。");
    const link = await this.check(id, account);
    const nonce = randomUUID();
    this.ticket = { nonce, link, until: Date.now() + 90000, picks: bid.picks };
    return nonce;
  }
  async submit(nonce, id, account, bid) {
    const ticket = this.ticket;
    this.ticket = null;
    if (
      !ticket ||
      ticket.nonce !== nonce ||
      ticket.until < Date.now() ||
      ticket.link !== this.link ||
      bid.errors.length ||
      JSON.stringify(bid.picks) !== JSON.stringify(ticket.picks)
    )
      throw Error("核对信息失效，请重新核对。");
    const link = await this.check(id, account);
    this.link = null;
    this.finished = true;
    if (this.quick)
      this.feedback = [...this.windows].find((w) => w.webContents === link.wc);
    const active = this.quick ? null : BrowserWindow.fromWebContents(link.wc);
    if (active && !this.hidden) {
      active.show();
      active.focus();
    }
    const uncertain = {
      message: "请在教务窗口查看处理结果，核实前请勿重复提交。",
    };
    try {
      const reply = await inspect(link.frame, {
        op: "submit",
        expected: link.expected,
        picks: ticket.picks,
      });
      if (reply?.blocked) return { message: reply.blocked, blocked: true };
      return reply?.clicked
        ? {
            message: "已点击官网「确定选课」。请查看教务窗口的提示并核对结果。",
          }
        : uncertain;
    } catch {
      return uncertain;
    }
  }
}
