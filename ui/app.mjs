import { $, icon, searchText, toast } from "./common.mjs";
import { draw, sidebar } from "./views.mjs";
import { duoActions } from "./duo.mjs";
import {
  show,
  close,
  settings,
  courseDetail,
  conflictInfo,
  slotInfo,
  history,
  exportDialog,
  syncDialog,
  portalEvent,
} from "./dialogs.mjs";

import {
  accountList,
  editAccount,
  connection,
  refreshCounters,
  issueList,
  configureCaps,
  summary,
} from "./bid.mjs";
import { quickControls } from "./quick.mjs";
import { updatePanel } from "./updates.mjs";
const api = window.courses;
const identity = () => ({ account: s.account.id, id: s.current });
let reading = false,
  submitting = false;
const s = {
  view: "board",
  filter: "all",
  type: "",
  query: "",
  entries: [],
  chosen: new Set(),
  clash: new Set(),
};
const modal = $("#modal");
const search = $("#search");
const prefersLight = matchMedia("(prefers-color-scheme: light)");
function theme() {
  const appearance = localStorage.getItem("theme") || "dark";
  document.documentElement.dataset.theme =
    appearance === "system"
      ? prefersLight.matches
        ? "light"
        : "dark"
      : appearance;
}
function plan(data) {
  s.plan = data;
  s.chosen = new Set(data?.selected);
  s.clash = new Set(data?.conflicts.flatMap((o) => [o.a, o.b]));
}
function reset(view) {
  if (!view) return;
  s.duo = null;
  s.duoRequest = null;
  document.title = ("福大课表 " + (view.release || "")).trim();
  for (const el of document.querySelectorAll("[data-version]"))
    el.textContent = view.release || "";
  Object.assign(
    s,
    { catalog: null, plan: null, bid: null, rules: null, connected: false },
    view,
    {
      query: "",
      filter: "all",
      type: "",
      scope: "all",
      nonce: null,
      view:
        view.connected ||
        view.rules?.live ||
        view.rules?.preview ||
        (view.current &&
          localStorage.getItem("last-bid-" + view.account?.id) === view.current)
          ? "bid"
          : "board",
      expanded: new Set(),
    },
  );
  const first = view.bid?.groups.findIndex((g) => !g.locked && g.pool === 0);
  if (first >= 0) s.expanded.add(first);
  search.value = "";
  s.terms = s.catalog?.rows.map(searchText);
  plan(s.plan);
  draw(s, { keep: false });
  $("#list").scrollTop = 0;
}
function error(e) {
  if (modal.open) {
    const el =
      $("#sync-state") || $(".modal-error") || document.createElement("p");
    if (el.id !== "sync-state") {
      el.className = "modal-error";
      $(".modalbody").prepend(el);
    }
    el.classList.add("danger");
    el.textContent = e.message;
  } else toast(e.message, true);
}
let saves = Promise.resolve(),
  toSave = 0,
  saveFailed = false;
function saveStatus() {
  const label = $("#save-label");
  if (label)
    label.textContent = saveFailed
      ? "保存失败，请重试"
      : toSave
        ? "正在保存…"
        : s.view === "bid"
          ? "预选已自动保存到本机"
          : "本地方案已自动保存";
}
window.flushDraft = async () => {
  document.body.inert = true;
  await saves;
  if (saveFailed) {
    document.body.inert = false;
    toast("上次修改未保存，请检查磁盘后重试。再次关闭将退出。", true);
    saveFailed = false;
    return false;
  }
  return true;
};
function update(fn, soft = false) {
  toSave++;
  saveStatus();
  saves = saves
    .then(async () => {
      const opts = fn();
      if (!opts) return;
      const result = await api.change({
        ...identity(),
        week: s.plan.week,
        selected: [...s.chosen],
        ...opts,
      });
      saveFailed = false;
      s.bid = result.bid;
      if (s.view === "bid")
        localStorage.setItem("last-bid-" + s.account.id, s.current);
      plan(result.plan);
      if (soft && s.view === "bid") refreshCounters(s);
      else draw(s, { weekOnly: !opts.selected });
    })
    .catch((e) => {
      saveFailed = true;
      if (s.catalog) draw(s);
      error(e);
    })
    .finally(() => {
      toSave--;
      saveStatus();
    });
  return saves;
}
function week(value) {
  return update(() =>
    value >= 1 && value <= s.catalog.maxWeek ? { week: value } : null,
  );
}
async function pick(id, compare = false) {
  await update(() => {
    const group = s.catalog.rows[id].group;
    const selected = [...s.chosen];
    return {
      selected: s.chosen.has(id)
        ? selected.filter((i) => i !== id)
        : [
            ...selected.filter(
              (i) => compare || s.catalog.rows[i].group !== group,
            ),
            id,
          ],
    };
  });
  if (modal.open && modal.classList.contains("detail") && !$(".modal-error"))
    close();
}
function filter() {
  if (!s.catalog) return;
  if (s.view === "board") sidebar(s);
  else draw(s, { keep: false });
  $("#list").scrollTop = 0;
}
function sync() {
  if (s.connected) {
    toast("请先断开当前投分会话再进行普通同步。");
    return;
  }
  syncDialog(s);
}
function patchDraft(patch, soft = false) {
  return update(
    () => ({ draft: { ...s.bid.draft, ...patch(s.bid.draft) } }),
    soft,
  );
}
async function connect(resume = false) {
  if (!s.account?.number) {
    editAccount(s, show, "bind");
    return;
  }
  connection(s, show, resume);
  await login();
}
async function login() {
  $("#login").disabled = true;
  $("#sync-state").classList.remove("danger");
  $("#sync-state").textContent = "正在打开教务窗口…";
  try {
    await api.login({ edit: modal.classList.contains("enroll") });
    if (!modal.open || !$("#login")) return;
    $("#login").classList.remove("primary");
    $("#login").textContent = "返回教务窗口";
    $("#read").disabled = false;
    $("#read").classList.add("primary");
    $("#sync-state").textContent = modal.classList.contains("enroll")
      ? "请在学校窗口完成登录，随后自动读取投分表。"
      : "请登录并打开学期选课列表。";
  } finally {
    if ($("#login")) $("#login").disabled = false;
  }
}
async function read() {
  if (reading || !modal.open || !$("#read")) return;
  reading = true;
  const enroll = modal.classList.contains("enroll");
  const retain = $("#retain")?.checked || false;
  const details = $("#details").checked;
  $("#sync-state").classList.remove("danger");
  $("#sync-state").textContent = "正在查找课程列表…";
  $("#read").disabled = $("#login").disabled = true;
  try {
    const { view, failed } =
      enroll && s.resume
        ? { view: await api.reconnect(identity()), failed: 0 }
        : await api.read({ retain, details });
    if (view.connected) modal.classList.remove("sync");
    close();
    reset(view);
    toast(
      `同步完成，共 ${s.catalog.rows.length} 个教学班${failed ? "，有 " + failed + " 个详情页未能读取" : ""}`,
      !!failed,
    );
  } finally {
    reading = false;
    if ($("#read")) $("#read").disabled = $("#login").disabled = false;
  }
}
async function importFile() {
  const view = await api.import();
  if (view) {
    close();
    reset(view);
    toast("已导入 " + s.catalog.groups.length + " 门课程");
  }
}
async function saveExport() {
  const types = [
    ...document.querySelectorAll('input[name="format"]:checked'),
  ].map((i) => i.value);
  if (!types.length) throw Error("请至少选择一种导出格式");
  const count = await api.export({
    types,
    only: $("#scope").value === "chosen",
  });
  if (count) {
    close();
    toast(`已导出 ${count} 个文件`);
  }
}
const quick = quickControls(
  s,
  show,
  close,
  draw,
  reset,
  () => actions.review(),
  sync,
  error,
);
const software = updatePanel(show, settings, error);
const actions = {
  ...software.actions,
  ...quick.actions,
  ...duoActions(s, show, close, draw, reset),
  accounts: () => accountList(s, show),
  editAccount: () => editAccount(s, show, "edit"),
  addAccount: () => editAccount(s, show, "new"),
  saveAccount: async () => {
    const mode = s.accountMode;
    if (mode === "bind" && !$("#student").value.trim())
      throw Error("请输入用于登录教务系统的学号。");
    const view = await api.account({
      id: mode === "new" ? null : s.account.id,
      name: $("#nickname").value,
      number: $("#student").value,
    });
    reset(view);
    if (mode === "bind") {
      s.view = "bid";
      draw(s);
      await connect();
    } else close();
  },
  switchAccount: async (i) => {
    const id = s.accounts[+i].id;
    if (id !== s.account.id) reset(await api.switchAccount(id));
    else if (s.view === "duo") {
      s.view = "board";
      draw(s, { keep: false });
    }
    close();
  },
  choose: (id) => {
    const c = s.catalog.rows[+id];
    if (s.chosen.has(+id) && s.bid.groups[c.group].chosen.length === 1) return;
    return update(() => ({
      selected: [
        ...[...s.chosen].filter((i) => s.catalog.rows[i].group !== c.group),
        +id,
      ],
    }));
  },
  unpick: (g) =>
    update(() => ({
      selected: [...s.chosen].filter((i) => s.catalog.rows[i].group !== +g),
    })),
  expand: (g) => {
    s.expanded.has(+g) ? s.expanded.delete(+g) : s.expanded.add(+g);
    draw(s);
  },
  unfold: () => {
    const displayed = [...document.querySelectorAll(".bidgroup")].map(
      (el) => +el.dataset.g,
    );
    const all = displayed.every((g) => s.expanded.has(g));
    for (const g of displayed) all ? s.expanded.delete(g) : s.expanded.add(g);
    draw(s, { keep: false });
  },
  scope: (k) => {
    s.scope = k;
    draw(s, { keep: false });
  },
  issues: () => issueList(s, show),
  problem: (g) => {
    close();
    s.filter = "all";
    s.query = search.value = "";
    s.scope = "all";
    s.expanded.add(+g);
    draw(s);
    $('.bidgroup[data-g="' + g + '"]')?.scrollIntoView({ block: "center" });
    $('.score[data-score="' + g + '"]')?.focus({ preventScroll: true });
  },
  caps: () => configureCaps(s, show),
  saveCaps: async () => {
    const caps = [0, 1].map((i) =>
      $("#cap" + i).value === "" ? null : Number($("#cap" + i).value),
    );
    if (
      caps.some(
        (v) => v !== null && (!Number.isInteger(v) || v < 0 || v > 99999),
      )
    )
      throw Error("额度应为 0 至 99999 的整数");
    close();
    await patchDraft(() => ({ caps }));
  },
  manualConnect: () => connect(false),
  disconnect: async () => {
    await api.disconnect();
    s.connected = false;
    draw(s);
  },
  review: async () => {
    s.nonce = null;
    if (!s.connected && s.rules.live) return quick.open(true);
    if (s.connected && s.bid.errors.length) {
      issueList(s, show);
      return;
    }
    if (s.connected) s.nonce = await api.review(identity());
    summary(s, show, s.nonce);
  },
  submit: async () => {
    if (
      submitting ||
      !s.nonce ||
      !s.connected ||
      !modal.open ||
      !$("#send-bid")
    )
      return;
    const nonce = s.nonce;
    submitting = true;
    s.nonce = null;
    $("#send-bid").disabled = true;
    try {
      const result = await api.submit({ ...identity(), nonce });
      s.connected = false;
      if (result.sync) s.sync = result.sync;
      draw(s);
      if (result.embedded) {
        quick.result(result);
        return;
      }
      show(
        "result",
        result.blocked ? "已停止提交" : "请核对教务结果",
        result.message,
        '<button class="right" data-act="close">知道了</button>',
      );
    } finally {
      submitting = false;
    }
  },
  close,
  settings: software.settings,
  login,
  read,
  import: importFile,
  saveExport,
  folder: () => api.folder(),
  open: async (index) => {
    const view = await api.open(s.entries[index].id);
    close();
    reset(view);
  },
  history: () => history(s),
  conflicts: () => conflictInfo(s),
  slot: (id) => slotInfo(s, +id),
  jump: (id) => {
    close();
    s.view = "board";
    return week(+id);
  },
  export: () => exportDialog(s),
  formats: () => {
    const boxes = [...document.querySelectorAll('input[name="format"]')];
    const all = boxes.every((i) => i.checked);
    for (const box of boxes) box.checked = !all;
  },
  week: (id) => week(+id),
  filter: (mode) => {
    s.filter = mode;
    filter();
  },
  view: (view) => {
    if (view === "duo") return s.view !== "duo" ? actions.duo() : undefined;
    s.duoRequest = null;
    s.view = view;
    s.type = "";
    draw(s, { keep: false });
  },
  detail: (id) => courseDetail(s, +id),
  section: (key) => courseDetail(s, s.detail, key),
  pick: (id) => pick(+id),
  compare: (id) => pick(+id, true),
  copy: async (isbn) => {
    await navigator.clipboard.writeText(isbn);
    if (modal.open) $("#modal .isbn").title = "已复制";
    toast("已复制 ISBN");
  },
  all: () => {
    if (s.plan.count !== s.catalog.groups.length) {
      return update(() => ({
        selected: s.catalog.groups.map(
          (g) => g.ids.find((id) => s.chosen.has(id)) ?? g.ids[0],
        ),
      }));
    }
    show(
      "confirm",
      "清空当前课表？",
      s.rules?.locked?.length
        ? "将清空可以更改的勾选，保留已中选的课程和课程资料。"
        : "将取消本方案的所有勾选，课程资料会保留。",
      '<button class="right" data-act="close">取消</button><button class="primary" data-act="clear">清空课表</button>',
    );
  },
  clear: () => {
    close();
    return update(() => ({ selected: [] }));
  },
};
async function act(name, id) {
  try {
    if (name !== "close") await saves;
    await actions[name]?.(id);
  } catch (e) {
    error(e);
  }
}
function init() {
  theme();
  prefersLight.addEventListener("change", theme);
  for (const el of document.querySelectorAll("[data-icon]"))
    el.innerHTML = icon(
      el.dataset.icon,
      el.dataset.icon === "settings" ? 18 : 16,
    );
  search.addEventListener("input", () => {
    s.query = search.value.trim().toLowerCase();
    filter();
  });
  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-act]");
    if (target && !target.disabled) act(target.dataset.act, target.dataset.id);
  });
  document.addEventListener("input", (e) => {
    if (e.target.matches("[data-score]")) {
      const g = e.target.dataset.score,
        value = e.target.value;
      patchDraft((d) => ({ scores: { ...d.scores, [g]: value } }), true);
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target.matches("[data-material]")) {
      const g = e.target.dataset.material,
        value = e.target.value;
      patchDraft((d) => ({ materials: { ...d.materials, [g]: value } }), true);
    }
    const el = e.target;
    if (el.matches("[data-duo-side]")) {
      act("duoSelect", { side: +el.dataset.duoSide, id: el.value });
      return;
    }
    if (el.matches("[data-group]")) {
      const group = +el.dataset.group,
        checked = el.checked;
      update(() => {
        const selected = [...s.chosen].filter(
          (id) => s.catalog.rows[id].group !== group,
        );
        if (checked) selected.push(+el.dataset.candidate);
        return { selected };
      });
    }
    if (el.id === "theme") {
      localStorage.setItem("theme", el.value);
      theme();
    }
    if (el.id === "type") {
      s.type = el.value;
      draw(s, { keep: false });
    }
  });
  document.addEventListener("keydown", (e) => {
    if (modal.open || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (s.view === "duo") {
      if (e.ctrlKey && ["k", "o", "e"].includes(key)) {
        e.preventDefault();
        if (key === "k") $("[data-duo-side]")?.focus();
      }
      if (
        !e.target.closest("input,select") &&
        ["ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        e.preventDefault();
        act("duoWeek", s.duoWeek + (e.key === "ArrowRight" ? 1 : -1));
      }
      return;
    }
    if (e.ctrlKey && ["k", "o", "e"].includes(key)) {
      e.preventDefault();
      if (key === "k") {
        search.focus();
        search.select();
      }
      if (key === "o") act("import");
      if (key === "e" && s.catalog) act("export");
    } else if (
      s.catalog &&
      s.view === "board" &&
      !e.target.closest("input,select") &&
      ["ArrowLeft", "ArrowRight"].includes(e.key)
    ) {
      e.preventDefault();
      update(() => ({
        week: Math.min(
          s.catalog.maxWeek,
          Math.max(1, s.plan.week + (e.key === "ArrowLeft" ? -1 : 1)),
        ),
      }));
    }
  });
  modal.addEventListener("close", () => {
    if (modal.open) return;
    if (
      modal.classList.contains("quick") ||
      modal.classList.contains("school-result")
    ) {
      quick.stop();
      api.cancel().catch(error);
    }
    if (modal.classList.contains("sync")) api.cancel().catch(error);
    modal.innerHTML = "";
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      const r = modal.getBoundingClientRect();
      if (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      )
        close();
    }
  });
  api.onPortal((type, data) => {
    if (type === "updates") {
      software.receive(data);
      return;
    }
    if (quick.events(type, data)) return;
    if ((type === "expired" || type === "closed") && s.connected) {
      s.connected = false;
      s.nonce = null;
      draw(s);
      if (modal.classList.contains("review") && modal.open) close();
      if (type === "expired")
        toast("学校页面已刷新，草稿已保留，请重新连接。", true);
    }
    if (
      type === "editable" &&
      modal.open &&
      modal.classList.contains("enroll") &&
      !reading
    ) {
      act("read");
      return;
    }
    portalEvent(type, data);
  });
  const resize = $("#resize");
  const setWidth = (x) =>
    document.documentElement.style.setProperty(
      "--sidebar",
      Math.min(460, Math.max(265, x)) + "px",
    );
  setWidth(Number(localStorage.getItem("sidebar")) || 304);
  resize.onpointerdown = (e) => resize.setPointerCapture(e.pointerId);
  resize.onpointermove = (e) => {
    if (resize.hasPointerCapture(e.pointerId)) setWidth(e.clientX);
  };
  resize.onpointerup = () =>
    localStorage.setItem("sidebar", $("aside").offsetWidth);
  software.start();
  api
    .start()
    .then(reset)
    .catch((e) => {
      reset({ entries: [] });
      error(e);
    });
}
init();
