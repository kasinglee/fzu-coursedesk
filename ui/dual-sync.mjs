import { $, esc, icon } from "./common.mjs";

import { rememberOption, wireRemember } from "./remember.mjs";
const api = window.courses;
const bounds = (node) => {
  const { x, y, width, height } = node.getBoundingClientRect();
  return { x, y, width, height };
};

export function dualSync(s, show, apply, fail) {
  let jobs = [],
    sides,
    observer;
  const live = (job) => jobs[job.side] === job && $("#modal").open;
  const route = (job) => ({ account: job.account, request: job.request });
  const resize = () => {
    for (const job of jobs) {
      if (!job.request || job.done || !live(job)) continue;
      api.place({ ...route(job), bounds: bounds(job.frame) }).catch(fail);
    }
  };
  function status(job, state, message, hint = "") {
    const { row, frame } = job;
    row.dataset.state = state;
    const ready = state === "success",
      failed = state === "error";
    job.done = ready || failed;
    const label = row.querySelector(".sync-label");
    label.textContent = {
      success: "已完成",
      error: "未同步",
      login: "等待登录",
      running: "同步中",
      opening: "连接中",
    }[state];
    frame.innerHTML = `<div class="quick-status">${icon(ready ? "good" : failed ? "warn" : "cloud", 26)}<b></b><progress hidden></progress><small></small></div>`;
    frame.querySelector("b").textContent = message;
    frame.querySelector("small").textContent = hint;
    frame.querySelector("progress").hidden = job.done || state === "login";
    row.querySelector("input").disabled = !["login", "opening"].includes(state);
    row.querySelector("[data-remember]").disabled = true;
    const button = row.querySelector("button");
    button.hidden = false;
    button.textContent = failed ? "重试" : ready ? "重新同步" : "取消";
    if (job.done) {
      clearTimeout(job.timer);
      frame.classList.remove("with-code");
    }
    const count = jobs.filter((j) => j.row.dataset.state === "success").length;
    $("#parallel-count").textContent = `已完成 ${count} / 2`;
    $("#parallel-close").textContent = jobs.every((j) => j.done)
      ? "完成"
      : "关闭";
  }
  function stopJob(job, message) {
    if (!live(job) || job.done) return;
    const key = route(job);
    job.request = null;
    status(job, "error", message, "本地预选已保留，另一侧可以继续同步。");
    if (key.request) api.cancel(key).catch(fail);
  }
  function timeout(job, duration = 28000) {
    clearTimeout(job.timer);
    job.timer = setTimeout(
      () => stopJob(job, "教务系统没有响应，请检查网络后重试。"),
      duration,
    );
  }
  async function start(previous) {
    const job = { ...previous, reading: false, request: crypto.randomUUID() };
    jobs[job.side] = job;
    status(job, "opening", "正在连接学校…");
    timeout(job);
    try {
      await api.quick({
        ...route(job),
        bounds: bounds(job.frame),
        parallel: true,
        light: document.documentElement.dataset.theme === "light",
      });
      if (live(job)) resize();
    } catch (e) {
      stopJob(job, e.message);
    }
  }
  async function read(job) {
    if (job.reading || job.done) return;
    job.reading = true;
    status(job, "running", "正在读取课程和本轮积分…");
    timeout(job, 45000);
    let result;
    try {
      result = await api.latest({
        ...route(job),
        details: job.row.querySelector("input").checked,
        resumeId: sides[job.side].sheet,
      });
    } catch (e) {
      stopJob(job, e.message);
      return;
    }
    if (!live(job) || job.done) return;
    const notes = [result.term, `${result.count} 门课程`];
    if (result.sync.restored) notes.push(`沿用 ${result.sync.restored} 门预选`);
    if (result.sync.tips?.length)
      notes.push(`${result.sync.tips.length} 项需核对`);
    if (result.passwordWarning) notes.push(result.passwordWarning);
    if (result.failed) notes.push(`${result.failed} 项资料未读到`);
    status(
      job,
      "success",
      result.view.connections[job.account] ? "教务已连接" : "已同步可浏览课程",
      notes.filter(Boolean).join(" · "),
    );
    sides[job.side].sheet = result.sheet;
    await apply(
      result.view,
      sides.map((p) => ({ ...p })),
      job.account,
    ).catch(fail);
  }
  function events(type, data, account, request) {
    if (!request) return false;
    const job = jobs.find(
      (j) => j.account === account && j.request === request,
    );
    if (!job || !live(job) || job.done)
      return !["closed", "expired"].includes(type);
    if (type === "quickLogin") {
      clearTimeout(job.timer);
      job.frame.classList.toggle("with-code", !!data?.manual);
      status(job, "login", "等待登录");
      wireRemember(s, job.row, route(job), data);
      resize();
    } else if (type === "quickStep") {
      timeout(job);
      status(job, "running", data);
    } else if (type === "latest") read(job);
    else if (type === "progress") {
      timeout(job, 45000);
      const bar = job.frame.querySelector("progress");
      if (data.total && bar) {
        bar.max = data.total;
        bar.value = data.done;
        job.frame.querySelector("small").textContent =
          `${data.rows} 个班 · 正在同步资料 ${data.done} / ${data.total}`;
      }
    } else if (type === "quickClose") stopJob(job, "已取消本次同步");
    else if (type === "error") stopJob(job, data);
    else if (type === "expired" || type === "closed") return false;
    return true;
  }
  function stop() {
    observer?.disconnect();
    window.removeEventListener("resize", resize);
    for (const j of jobs) {
      clearTimeout(j.timer);
      if (!j.done && j.request) api.cancel(route(j)).catch(fail);
    }
    jobs = [];
  }
  function open() {
    if (s.view !== "duo" || !s.duo?.profiles[1]) return;
    stop();
    sides = s.duo.profiles.map(({ account, sheet }) => ({ account, sheet }));
    const cards = s.duo.profiles
      .map(
        (p, i) =>
          `<section class="sync-person ${i ? "mint" : "blue"}" data-side="${i}">
        <div class="row person-title"><span class="profile-tag">${i ? "右" : "左"}</span><b class="cut">${esc(p.name)}</b><span class="sync-label right"></span></div>
        <div class="campus-pane" aria-live="polite"></div>
        <div class="row person-options"><label class="check-row"><input type="checkbox">同步教材、大纲和授课计划</label>${rememberOption}
        <button class="flat link right" data-act="sideSync" data-id="${i}">取消</button></div>
      </section>`,
      )
      .join("");
    show(
      "pair-sync",
      "双人同步",
      `<div class="sync-columns">${cards}</div>`,
      `<span id="parallel-count"></span><small class="muted">关闭会取消未完成的同步，已连接的账号会保持登录。</small>
       <button class="primary right" id="parallel-close" data-act="close">关闭</button>`,
      "福州大学教务系统 · jwcjwxt2.fzu.edu.cn　各账号独立登录，勾选后由 Windows 在本机加密保存密码。",
    );
    jobs = sides.map(({ account }, side) => {
      const row = $(`.sync-person[data-side="${side}"]`);
      return { row, side, account, frame: row.querySelector(".campus-pane") };
    });
    observer = new ResizeObserver(resize);
    observer.observe($("#modal"));
    window.addEventListener("resize", resize);
    $(".modalbody").addEventListener("scroll", resize);
    for (const job of jobs) {
      observer.observe(job.frame);
      if (s.connections?.[job.account])
        status(
          job,
          "success",
          "教务已连接",
          "无需重复登录。重新同步将替换此账号的连接。",
        );
      else start(job);
    }
  }
  return {
    events,
    stop,
    actions: {
      syncBoth: open,
      sideSync: (i) => {
        const job = jobs[+i];
        if (!job) return;
        if (job.done) return start(job);
        stopJob(job, "已取消本次同步");
      },
    },
  };
}
