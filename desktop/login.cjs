// Isolated preload for the visible FZU login page only. Never clicks "登录".
// No page scripts can invoke native APIs through this preload.
const { ipcRenderer } = require("electron");
mountLogin(
  ipcRenderer,
  process.isMainFrame,
  "https://jwcjwxt2.fzu.edu.cn:82",
  () => ipcRenderer.sendSync("campus:login", "settings"),
);

// Shared isolated login document logic.
function mountLogin(ipcRenderer, main, origin, settings) {
  if (
    main &&
    location.origin === origin &&
    location.pathname.toLowerCase() === "/login.htm"
  ) {
    window.addEventListener(
      "DOMContentLoaded",
      async () => {
        const compact = await settings();
        const panel = compact && compactLogin(compact);
        if (compact && !panel) return;
        const input = document.querySelector("input#Verifycode");
        const image = document.querySelector("img#yzm_pic");
        if (!input || !image) return;
        let generation = 0;
        let userEdit = !!input.value;
        let retry, watchdog;
        const networkError = () => {
          generation++;
          clearTimeout(retry);
          clearTimeout(watchdog);
          if (panel) ipcRenderer.send("campus:display", "image-error");
          else manual();
        };
        const pending = () => {
          generation++;
          clearTimeout(retry);
          clearTimeout(watchdog);
          userEdit = false;
          input.value = "";
          if (panel) {
            panel.busy(true);
            watchdog = setTimeout(networkError, 15000);
          }
          input.placeholder = "正在识别算式…";
          input.title = "正在识别新图片";
        };
        const manual = () => {
          if (userEdit) return;
          input.placeholder = "请输入算式结果";
          input.title = "请手动输入或点击图片换题";
          if (!panel) {
            input.placeholder = "请手动输入算式结果";
            return;
          }
          panel.manual();
        };
        const unreadable = () => {
          if (userEdit) return;
          if (!panel || panel.expanded()) return manual();
          const failures = ipcRenderer.sendSync("campus:login", "unreadable");
          if (!failures || failures >= 3) return manual();
          const seq = generation;
          retry = setTimeout(() => {
            if (seq === generation && image.isConnected && !userEdit)
              image.click();
          }, 350);
        };
        input.addEventListener("input", (event) => {
          if (event.isTrusted) {
            userEdit = true;
            input.title = "手动输入";
          }
        });
        const read = async () => {
          const seq = ++generation;
          const src = image.currentSrc;
          if (userEdit || !image.complete) return;
          clearTimeout(watchdog);
          clearTimeout(retry);
          if (!src || !image.naturalWidth) return networkError();
          if (panel?.expanded()) return manual();
          if (
            !src.startsWith(location.origin + "/plus/verifycode.asp") ||
            image.naturalWidth !== 72 ||
            image.naturalHeight !== 10
          )
            return unreadable();
          try {
            const canvas = document.createElement("canvas");
            canvas.width = 72;
            canvas.height = 10;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(image, 0, 0);
            const rgba = ctx.getImageData(0, 0, 72, 10).data;
            let mask = "";
            for (let i = 0; i < rgba.length; i += 4) {
              mask +=
                rgba[i + 3] > 127 &&
                Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) < 200
                  ? "1"
                  : "0";
            }
            const result = await ipcRenderer.invoke(
              "course:read-login-image",
              mask,
            );
            if (
              userEdit ||
              seq !== generation ||
              !input.isConnected ||
              image.currentSrc !== src
            )
              return;
            if (!result) return unreadable();
            input.value = result.answer;
            panel?.busy(false);
            input.title =
              result.label + " = " + result.answer + "，本机识别，可直接修改";
            input.placeholder = "请输入算式结果";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
          } catch {
            if (seq === generation) unreadable();
          }
        };
        new MutationObserver(pending).observe(image, {
          attributes: true,
          attributeFilter: ["src"],
        });
        image.addEventListener("load", read);
        image.addEventListener("error", networkError);
        // Use the existing page control. If a page has no refresh handler,
        // request a fresh image from that same endpoint, avoiding memory cache.
        if (panel) {
          image.addEventListener(
            "click",
            () => {
              const seq = generation;
              setTimeout(() => {
                if (generation !== seq || !image.isConnected) return;
                const next = new URL(image.src);
                if (
                  next.origin !== location.origin ||
                  next.pathname.toLowerCase() !== "/plus/verifycode.asp"
                )
                  return networkError();
                next.searchParams.set("_", String(Date.now()));
                image.src = next.href;
              }, 0);
            },
            true,
          );
          pending();
        }
        if (image.complete) read();
      },
      { once: true },
    );
  }

  // Keep the school's real fields, validation, submit handler and destination.
  // Only a verified, opted-in account can use the OS-backed password store.
  function compactLogin(options) {
    const form = document.querySelector("form#loginForm");
    const user = document.querySelector("#UserName"),
      pass = document.querySelector("#passWord");
    const answer = document.querySelector("#Verifycode"),
      picture = document.querySelector("#yzm_pic");
    const submit = document.querySelector("#login_btn");
    if (
      !form ||
      form.method !== "post" ||
      form.action !== location.origin + "/logincheck.asp" ||
      !picture ||
      pass?.type !== "password" ||
      ![user, pass, answer, submit].every((el) => el?.form === form)
    ) {
      ipcRenderer.send("campus:display", "unsupported");
      return;
    }
    const style = document.createElement("style");
    style.textContent = `
 html,body{margin:0!important;padding:0!important;overflow:hidden!important;min-width:0!important;height:100%!important;background:var(--panel)!important;color:var(--text)!important;font:13px/1.45 "HarmonyOS Sans SC","Microsoft YaHei UI",sans-serif!important}
 html{color-scheme:dark;--panel:#242424;--text:#eee;--muted:#a5abb3;--line:#ffffff1c;--input:#1c1d1f;--blue:#4580fc;--danger:#f8a3a3}
 html.light{color-scheme:light;--panel:#fff;--text:#202b38;--muted:#697586;--line:#263c5d22;--input:#f6f8fb;--blue:#235bc4;--danger:#b53333}
 body>*:not(#loginForm){display:none!important}
 #loginForm{display:grid!important;align-content:start!important;grid-template-columns:minmax(0,1fr)!important;gap:10px!important;margin:0!important;padding:1px!important;width:auto!important;height:auto!important;background:none!important}
 #loginForm label{display:grid;gap:5px;font:inherit;color:var(--text);text-align:left}
 #loginForm input:not([type=hidden]),#loginForm button{display:block!important;width:100%!important;height:38px!important;min-width:0!important;box-sizing:border-box!important;margin:0!important;float:none!important;box-shadow:none!important;line-height:normal!important;border:1px solid var(--line)!important;color:var(--text)!important;font:14px "Microsoft YaHei UI",sans-serif!important;background:var(--input)!important;border-radius:8px!important;text-indent:0!important;padding:0 12px!important}
 #loginForm input:focus{border-color:var(--blue)!important;outline:none!important}
 #loginForm input[readonly]{color:var(--muted)!important}
 #loginForm button{cursor:pointer!important;background:var(--blue)!important;color:white!important;font-weight:550!important;letter-spacing:0!important}
 #loginForm button:disabled{opacity:.68}
 #loginForm button:hover{filter:brightness(1.08)}
 #loginForm .math{display:grid;grid-template-columns:minmax(0,1fr) 125px;align-items:end;gap:12px}
 #loginForm .math[hidden]{display:none!important}
 #yzm_pic{cursor:pointer;width:125px!important;height:38px!important;border-radius:8px!important;margin:0!important;float:none!important;object-fit:contain!important;background:#fffafa!important}
 #loginForm output{color:var(--danger);display:block;font-size:12px;height:17px;text-align:left}
 `;
    document.head.append(style);
    document.documentElement.classList.toggle("light", options.light);
    const field = (text, el) => {
      const label = document.createElement("label");
      label.append(document.createTextNode(text), el);
      return label;
    };
    const math = document.createElement("div"),
      note = document.createElement("output");
    math.className = "math";
    math.hidden = !options.manual;
    math.append(field("验证码 · 请手动填写", answer), picture);
    picture.title = "点击换一题";
    note.role = "status";
    user.value = options.number || options.prefill || "";
    user.readOnly = !!options.number;
    user.placeholder = "输入学号";
    user.removeAttribute("onfocus");
    user.removeAttribute("onblur");
    user.inputMode = "numeric";
    user.autocomplete = "off";
    pass.autocomplete = "off";
    answer.autocomplete = "off";
    answer.inputMode = "numeric";
    const busy = (value) => {
      submit.disabled = value;
      submit.textContent = value ? "正在准备登录…" : "登录并同步选课";
    };
    busy(true);
    const explain = () => {
      note.textContent = !math.hidden
        ? "连续 3 次未能通过验证，请填写算式结果，点击图片可换题。"
        : options.rejected
          ? "学校提示验证码有误，已换题，请重新输入密码。"
          : "";
    };
    explain();
    document.body.append(form);
    form.replaceChildren(
      ...form.querySelectorAll("input[type=hidden]"),
      field("学号", user),
      field("教务密码", pass),
      math,
      submit,
      note,
    );
    let sent = false,
      remember = !!options.remember,
      saved = "",
      entered = "";
    const originalHint = pass.placeholder || "请输入密码";
    const correctTarget = () =>
      form.isConnected &&
      form.method === "post" &&
      form.action === location.origin + "/logincheck.asp" &&
      !submit.hasAttribute("formaction") &&
      user.form === form &&
      pass.form === form &&
      pass.type === "password" &&
      submit.form === form &&
      (!options.number || user.value.trim() === options.number);
    ipcRenderer.on("campus:remember", (_, enabled) => {
      remember = enabled;
      if (!remember) {
        saved = entered = "";
        pass.placeholder = originalHint;
      }
    });
    // Don't populate a remote DOM with a stored password on page load.
    // Keep it in the isolated preload until a trusted click or Enter.
    if (remember && options.number && correctTarget()) {
      ipcRenderer
        .invoke("campus:remembered")
        .then((value) => {
          if (!remember || sent || !correctTarget()) return;
          saved = value || "";
          pass.placeholder = saved
            ? "••••••••　已保存，可直接登录"
            : "密码不可用，请重新输入";
        })
        .catch(() => {});
    }
    function authorize(e) {
      if (!correctTarget()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        note.textContent = "登录表单已变化，请重新同步。";
        return false;
      }
      if (sent || submit.disabled || !answer.value.trim()) {
        if (!sent && !submit.disabled && !math.hidden) {
          note.textContent = "请先填写图片中的算式结果。";
          answer.focus();
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        return false;
      }
      if (e.type === "click" && e.isTrusted && remember && saved && !pass.value)
        pass.value = saved;
      if (!pass.value) {
        e.preventDefault();
        e.stopImmediatePropagation();
        note.textContent = saved ? "请直接点击登录按钮。" : "请输入教务密码。";
        pass.focus();
        return false;
      }
      if (e.type === "click" && remember) {
        // The school's handler can transform the field before the submit event.
        entered = pass.value;
        setTimeout(() => {
          entered = "";
          if (!sent && saved && pass.value === saved) pass.value = "";
        }, 0);
      }
      const response = ipcRenderer.sendSync(
        "campus:login",
        e.type === "submit" ? "submit" : "identify",
        user.value.trim(),
        e.type === "submit" && remember ? entered || pass.value : undefined,
      );
      if (response !== true) {
        note.textContent = response || "请重新同步";
        e.preventDefault();
        e.stopImmediatePropagation();
        user.focus();
        return false;
      }
      note.textContent = "";
      return true;
    }
    submit.addEventListener("click", authorize, true);
    form.addEventListener(
      "submit",
      (e) => {
        if (!authorize(e)) return;
        sent = true;
        saved = entered = "";
        user.readOnly = true;
      },
      true,
    );
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") ipcRenderer.send("campus:display", "cancel");
    });
    const display = () =>
      ipcRenderer.send("campus:display", math.hidden ? "login" : "manual-code");
    display();
    (user.value ? pass : user).focus();
    return {
      busy,
      expanded: () => !math.hidden,
      manual() {
        if (math.hidden) {
          math.hidden = false;
          display();
        }
        busy(false);
        explain();
      },
    };
  }
}
