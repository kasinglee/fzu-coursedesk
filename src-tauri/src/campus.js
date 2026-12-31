// Per-document WebView2 adapter. Only this school document can see its controls.
// No desktop capabilities, filesystem, or generic script execution are exposed.
((config) => {
  "use strict";
  const here = location.href,
    path = location.pathname.toLowerCase();
  const main = window === window.top;
  const login = main && here.split(/[?#]/)[0] === config.login;
  if (
    !config.origins.includes(location.origin) &&
    !(
      config.production &&
      location.protocol === "https:" &&
      /^jwcjwxt\d*\.fzu\.edu\.cn$/.test(location.hostname)
    )
  )
    return;
  const channel = window.chrome.webview;
  const write = channel.postMessage.bind(channel);
  const page = crypto.randomUUID();
  const post = (event, data) => write({ desk: config.key, page, event, data });
  const pending = new Map();
  const call = (event, data) =>
    new Promise((resolve, reject) => {
      const key = crypto.randomUUID();
      if (event === "remembered") {
        Object.defineProperty(window, "__deskLogin" + key, {
          value: resolve,
          configurable: false,
        });
      } else pending.set(key, resolve);
      post(event, { key, data });
      setTimeout(() => {
        if (pending.delete(key)) reject(Error("timeout"));
      }, 10000);
    });
  let rememberListener;
  const edit = path === "/student/glxk/xqxk/xqxk_kclist.aspx";
  const overview = [
    "/student/glxk/xqxk/xqxk_cszt.aspx",
    "/student/jscp/tealist.aspx",
  ].includes(path);
  /*FORM*/
  async function detail(raw) {
    const url = new URL(raw, here);
    if (
      url.origin !== location.origin ||
      url.username ||
      url.password ||
      ![
        "/student/jscp/jc_view.aspx",
        "/student/glxk/xqxk/jc_view.aspx",
        "/pyfa/jxdg/teachingprogram_view.aspx",
        "/pyfa/skjh/teachingplan_view.aspx",
      ].includes(url.pathname.toLowerCase())
    )
      return null;
    const r = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok || !r.body) return null;
    const reader = r.body.getReader(),
      chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > 4194304) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let start = 0;
    for (const b of chunks) {
      bytes.set(b, start);
      start += b.length;
    }
    const header =
      (r.headers.get("content-type") || "") +
      new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
    const encoding =
      header.match(/charset\s*=\s*['"]?([\w-]+)/i)?.[1] || "utf-8";
    try {
      return new TextDecoder(encoding).decode(bytes);
    } catch {
      return new TextDecoder().decode(bytes);
    }
  }
  channel.addEventListener("message", async (e) => {
    const m = e.data;
    // WebView2 dispatches a synthetic event. The private per-document id is the binding.
    if (m?.page !== page || here !== location.href) return;
    e.stopImmediatePropagation();
    if (m.op === "reply") {
      pending.get(m.id)?.(m.value);
      pending.delete(m.id);
      return;
    }
    if (login && m.op === "remember") {
      rememberListener?.(null, !!m.value);
      return;
    }
    if (!edit && !overview) return;
    let value = null;
    try {
      if (m.op === "read") {
        value = {
          html:
            document.querySelector(
              edit
                ? "table#ContentPlaceHolder1_DataList_kc"
                : "table#ContentPlaceHolder1_DataList_xxk",
            )?.outerHTML || "",
          snapshot: edit ? courseForm() : null,
        };
      } else if (m.op === "inspect" && edit) value = courseForm();
      else if (m.op === "submit" && edit)
        value = courseForm({
          op: "submit",
          expected: m.value.expected,
          picks: m.value.picks,
        });
      else if (m.op === "detail") value = await detail(m.value);
    } finally {
      post("result", { id: m.id, value });
    }
  });
  if (login && !config.probeRead) {
    const ipcRenderer = {
      on: (key, fn) => {
        if (key === "campus:remember") rememberListener = fn;
      },
      send: (key, type) => {
        if (key === "campus:display") post("display", type);
      },
      sendSync(key, method, number, password) {
        if (key !== "campus:login") return null;
        if (method === "unreadable") {
          post("unreadable");
          return ++config.failures;
        }
        if (!/^\d{6,16}$/.test(number || "")) return "请填写正确的学号";
        if (config.form.number && config.form.number !== number)
          return "请切换到对应账号";
        if (method === "submit") post("identify", { number, password });
        return true;
      },
      invoke: (key, arg) =>
        key === "campus:remembered"
          ? call("remembered", null)
          : key === "course:read-login-image"
            ? call("image", arg)
            : Promise.resolve(null),
    };
    post("opening");
    if (!config.quick && config.form.number) {
      addEventListener("DOMContentLoaded", () => {
        const field = document.querySelector("input#UserName[type=text]");
        if (field) {
          field.value = config.form.number;
          field.readOnly = true;
        }
        addEventListener(
          "submit",
          () => {
            if (field?.readOnly && field.value === config.form.number)
              post("identify", { number: field.value });
          },
          true,
        );
      });
    }
    /*LOGIN*/
    mountLogin(ipcRenderer, main, new URL(config.login).origin, async () => {
      if (!config.quick) return null;
      const opt = await call("settings", null);
      Object.assign(config.form, opt);
      config.failures = opt.failures;
      return config.form;
    });
    return;
  }
  addEventListener("DOMContentLoaded", async () => {
    if (config.probeRead) {
      if (main && edit) post("probe", courseForm());
      return;
    }
    if (main && path === "/logincheck.asp" && config.quick) {
      if (
        /(密码|学号|用户|帐号|账号|登录).{0,14}(错误|不存在|失败|不正确|锁定)/.test(
          document.body.innerText,
        )
      )
        post("failure", "学校未接受本次登录，请核对学号和密码后重试。");
      else if (
        /验证码.{0,10}(错|失效|不正确|过期)/.test(document.body.innerText)
      )
        post("rejected");
    }
    if (main && /^\/home\/index\/?$/.test(path) && config.edit) {
      post("step", "登录成功，正在查找最新学期选课…");
      const find = (t) =>
        [...document.querySelectorAll("a")].find(
          (a) => a.textContent.replace(/\s/g, "") === t,
        );
      for (let i = 0; i < 35; i++) {
        if (find("学期选课")) {
          if (!find("学期选课").getClientRects().length)
            find("各类选课")?.click();
          find("学期选课").click();
          return;
        }
        await new Promise((done) => setTimeout(done, 180));
      }
      if (config.quick)
        post("failure", "教务首页未找到「学期选课」，请检查选课开放情况。");
    }
    if (overview) {
      const term =
        (document.body.innerText
          .replace(/\s/g, "")
          .match(/\d{4}[-–—]\d{4}学年第?0?[一二三123]学期/) || [])[0] || "";
      post("term", term);
      const start = document.getElementById("ContentPlaceHolder1_Button_xk");
      if (
        config.edit &&
        start?.value?.replace(/\s/g, "") === "开始选课" &&
        !start.disabled
      )
        start.click();
      else post("overview");
    } else if (edit) post("editing");
  });
  if (edit || overview) addEventListener("pagehide", () => post("gone"));
})(CAMPUS_OPTIONS);
