import { $, esc, icon, toast } from "./common.mjs";
import { showResults } from "./results.mjs";
import { rememberOption, wireRemember } from "./remember.mjs";

const api = window.courses;
const stamp = (ms) =>
  new Date(ms).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
export function syncNote(s) {
  const { refreshed, tips = [], attempt, restored } = s.sync || {};
  if (!refreshed && !attempt) return "";
  const info = attempt
    ? `${stamp(attempt)} 发起过提交，请先核实学校记录。`
    : s.rules.preview
      ? "学校当前只开放浏览，可先保存预选。"
      : `${stamp(refreshed)} 同步${restored ? " · 沿用 " + restored + " 门预选" : ""}`;
  const today =
    refreshed &&
    new Date(refreshed).toDateString() === new Date().toDateString();
  const compact = attempt
    ? "待核对"
    : s.rules.preview
      ? "预览"
      : today
        ? stamp(refreshed).slice(-5)
        : stamp(refreshed).slice(0, 5);
  return `<span class="cut ${attempt ? "danger" : "muted"}" title="${esc(info)}" aria-label="${esc(info)}">${esc(compact)}</span>${tips.length ? `<button class="flat danger" data-act="syncNotes">${tips.length} 项需核对</button>` : ""}`;
}

export function quickControls(
  s,
  show,
  close,
  draw,
  reset,
  review,
  manual,
  fail,
) {
  const modal = $("#modal");
  let token = 0,
    timer,
    reading = false,
    reviewAfter = false,
    resultsAfter = false,
    placing;
  const active = () => modal.open && modal.classList.contains("quick");
  const bounds = () => {
    const rect = $("#campus-frame")?.getBoundingClientRect();
    return rect
      ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      : null;
  };
  const resize = () => {
    const pos = bounds();
    if (!modal.open || !pos) return;
    api
      .place({ bounds: pos, result: modal.classList.contains("school-result") })
      .catch(fail);
  };
  function stop() {
    clearTimeout(timer);
    token++;
    reading = false;
    placing?.disconnect();
    window.removeEventListener("resize", resize);
    if (modal.open && $("#campus-frame")) $("#campus-frame").remove();
  }
  function track() {
    const frame = $("#campus-frame");
    placing = new ResizeObserver(resize);
    placing.observe(frame);
    window.addEventListener("resize", resize);
    $(".modalbody").addEventListener("scroll", resize);
  }
  function progress(text, loading = true) {
    const area = $("#campus-frame");
    if (!area) return;
    area.innerHTML = `<div class="quick-status">${icon(loading ? "cloud" : "warn", 30)}<b></b><progress hidden></progress><small></small></div>`;
    area.querySelector("b").textContent = text;
    area.querySelector("small").textContent = loading
      ? "预选保存在本机，同步不会提交选课。"
      : "当前课表和原来的预选仍然保留。";
    area.querySelector("progress").hidden = !loading;
  }
  function error(message) {
    if (!active()) return;
    clearTimeout(timer);
    token++;
    reading = false;
    api.cancel({ account: s.account.id }).catch(() => {});
    progress(message, false);
    $("#quick-retry").hidden = false;
    $("[data-remember]").disabled = true;
  }
  const timeout = (duration = 28000) => {
    clearTimeout(timer);
    timer = setTimeout(
      () => error("教务系统长时间没有响应，请检查网络后重试。"),
      duration,
    );
  };
  async function open(after = false, check = false) {
    if (s.connected) {
      await api.disconnect();
      s.connected = false;
      draw(s);
    }
    stop();
    const generation = token;
    reviewAfter = after;
    resultsAfter = check;
    const id = s.account.id;
    show(
      "quick",
      "同步最新选课",
      `<div class="login-domain row">${icon("school", 16)}<b>福州大学教务系统</b><span class="cut right">${esc(s.account.name)}</span>${after ? "" : '<button data-act="loginAccounts" class="flat link" id="login-change">切换账号</button>'}</div>
    <div id="campus-frame"></div>
    <div class="row sync-options"><label class="check-row"><input type="checkbox" id="include-details">同时同步教材、大纲和授课计划</label>${rememberOption}</div>
    <p class="muted">${s.account.number ? "" : "首次同步成功后绑定学号。"}勾选后由 Windows 在本机加密保存密码。同步不会提交选课。</p>`,
      '<button class="flat" data-act="manualSync">手动同步</button><button class="right" data-act="close">取消</button><button id="quick-retry" hidden class="primary" data-act="retryQuick">重新登录</button>',
      "jwcjwxt2.fzu.edu.cn",
    );
    progress("正在连接教务系统…");
    track();
    timeout();
    try {
      await api.quick({
        account: id,
        light: document.documentElement.dataset.theme === "light",
        bounds: bounds(),
      });
      if (active() && generation === token) resize();
    } catch (e) {
      if (generation === token) error(e.message);
    }
  }
  function notes() {
    const info = s.sync;
    show(
      "sync-notes",
      "同步变动",
      `<p>已将能确认的教学班和积分带入新课表。请核对以下变动，再决定是否提交。</p>${info.tips.map((t) => `<article class="panel">${esc(t)}</article>`).join("")}`,
      `${info.previous ? '<button data-act="history">查看历史课表</button>' : ""}<button class="primary right" data-act="close">继续预选</button>`,
    );
  }
  async function latest() {
    if (reading || !active()) return;
    const generation = token;
    reading = true;
    progress("正在读取课程和本轮积分…");
    timeout(45000);
    try {
      const result = await api.latest({
        account: s.account.id,
        details: $("#include-details").checked,
        resumeId:
          reviewAfter || s.rules?.live || s.rules?.preview ? s.current : null,
      });
      if (generation !== token || !active()) return;
      clearTimeout(timer);
      modal.classList.remove("quick");
      stop();
      close();
      await reset(result.view);
      if (result.passwordWarning) {
        toast(result.passwordWarning, true);
        return;
      }
      if (resultsAfter && s.sync?.receipt) {
        showResults(s, show);
        return;
      }
      if (result.sync.tips?.length) {
        notes();
        return;
      }
      if (reviewAfter && s.connected && !s.sync.attempt) {
        await review();
        return;
      }
      const suffix = result.failed ? `，${result.failed} 项资料未能读取` : "";
      toast(
        `${s.connected ? "已同步" : "已读取可浏览课程"} · ${s.catalog.groups.length} 门课，${s.catalog.rows.length} 个班${suffix}`,
        !!result.failed,
      );
    } catch (e) {
      if (generation === token) error(e.message);
      else fail(e);
    } finally {
      reading = false;
    }
  }
  function result(reply) {
    stop();
    show(
      "school-result",
      "学校处理结果",
      `<p>${esc(reply.message.replace("教务窗口", "下方教务页面"))}</p><div id="campus-frame"></div>`,
      '<button class="right primary" data-act="close">关闭并保留预选</button>',
    );
    track();
    resize();
  }
  const events = (type, data) => {
    if (!active()) return false;
    if (type === "quickLogin") {
      clearTimeout(timer);
      $("#campus-frame").classList.toggle("with-code", !!data?.manual);
      $("#include-details").disabled = false;
      wireRemember(s, modal, { account: s.account.id }, data);
      if ($("#login-change")) $("#login-change").disabled = false;
      resize();
    }
    if (type === "quickClose") close();
    if (type === "quickStep") {
      timeout();
      progress(data);
      $("#include-details").disabled = true;
      $("[data-remember]").disabled = true;
      if ($("#login-change")) $("#login-change").disabled = true;
    }
    if (type === "error") error(data);
    if (type === "latest") latest();
    if (type === "progress") {
      timeout(45000);
      const bar = $("#campus-frame progress");
      if (bar && data.total) {
        bar.max = data.total;
        bar.value = data.done;
        $("#campus-frame small").textContent =
          `${data.rows} 个班 · 正在同步资料 ${data.done} / ${data.total}`;
      }
    }
    return true;
  };
  return {
    open,
    events,
    stop,
    leaveLogin: async () => {
      stop();
      modal.classList.remove("quick");
      await api.cancel({ account: s.account.id });
    },
    result,
    actions: {
      syncNotes: notes,
      retryQuick: () => open(reviewAfter, resultsAfter),
      manualSync: async () => {
        stop();
        await api.cancel();
        manual();
      },
      sync: () => open(false),
      connect: () => open(false),
      resume: () => open(false),
    },
  };
}
