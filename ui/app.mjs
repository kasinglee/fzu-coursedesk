import { $, icon, searchText, toast } from "./common.mjs";
import { bindPickers } from "./picker.mjs";
import { draw, sidebar } from "./views.mjs";
import {
  syncDialog as courseSyncDialog,
  followChange,
} from "./course-sync.mjs";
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
  connection,
  refreshCounters,
  issueList,
  configureCaps,
  summary,
} from "./bid.mjs";
import { quickControls } from "./quick.mjs";
import { dualSync } from "./dual-sync.mjs";
import { showResults } from "./results.mjs";
import { peerControls } from "./peer.mjs";
import { bindBidPanel } from "./bid-panel.mjs";
import { accountControls } from "./accounts.mjs";
import { updatePanel } from "./updates.mjs";
const api = window.courses;
const identity = () => ({ account: s.account.id, id: s.current });
let reading = false,
  submitting = false,
  actionsRunning = 0,
  reviewTimer;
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
      view: "board",
      lastPlanner: "board",
      bidding: !!(
        view.connected ||
        view.rules?.live ||
        view.rules?.preview ||
        (view.current &&
          localStorage.getItem("last-bid-" + view.account?.id) === view.current)
      ),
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
        : s.bidding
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
function update(fn, soft = false, owner = s) {
  toSave++;
  saveStatus();
  saves = saves
    .then(async () => {
      const opts = fn();
      if (!opts) return;
      const selectionChanged = !!(opts.selected || opts.gesture);
      const before = new Set(owner.plan.selected);
      const result = await api.change({
        id: owner.current,
        account: owner.account.id,
        peer: owner !== s,
        revision: owner.revision,
        week: owner.plan.week,
        selected: [...owner.chosen],
        ...opts,
      });
      saveFailed = false;
      owner.revision = result.revision;
      if (selectionChanged && s.courseLink) {
        const copy = await followChange(s, owner, before).catch((e) => {
          s.courseLink = null;
          toast("实时同步已停止 · " + e.message, true);
        });
        if (copy) {
          const { target, selected, count, details } = copy;
          try {
            if (count) {
              const changed = await api.change({
                id: target.current,
                account: target.account.id,
                peer: target !== s,
                revision: target.revision,
                week: target.plan.week,
                selected,
              });
              if (target === s) {
                s.bid = changed.bid;
                s.revision = changed.revision;
                plan(changed.plan);
              } else Object.assign(target, changed);
              localStorage.setItem(
                "last-bid-" + target.account.id,
                target.current,
              );
            }
            const skipped = details.filter(
              (d) => !d.apply && d.status !== "已一致",
            );
            if (skipped.length)
              toast(
                "实时同步跳过 " +
                  skipped
                    .map((d) => d.row.name + "（" + d.status + "）")
                    .join("、"),
                true,
              );
            else if (count)
              toast(
                "已同步到 " +
                  target.account.name +
                  (target.plan.conflicts.length ? "，请检查课表冲突" : ""),
              );
          } catch (e) {
            s.courseLink = null;
            toast("实时同步已停止 · " + e.message, true);
          }
        }
      }
      if (owner !== s) {
        const p = owner;
        Object.assign(p, result, {
          chosen: new Set(result.plan.selected),
          clash: new Set(result.plan.conflicts.flatMap((c) => [c.a, c.b])),
        });
        Object.assign(p.source, result);
        localStorage.setItem("last-bid-" + p.account.id, p.current);
        if (selectionChanged) await actions.refreshDuo().catch(error);
        else if (soft) refreshCounters(p, $("#peer-editor"));
        else draw(s);
        return;
      }
      s.bid = result.bid;
      if (s.bidding)
        localStorage.setItem("last-bid-" + s.account.id, s.current);
      plan(result.plan);
      if (selectionChanged && s.view === "duo" && s.duo) {
        await actions.refreshDuo().catch(error);
      } else if (soft && s.bidding) refreshCounters(s);
      else draw(s, { weekOnly: !selectionChanged });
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
  await update(() => ({
    gesture: { op: compare ? "compare" : "toggle", classId: id },
  }));
  if (modal.open && modal.classList.contains("detail") && !$(".modal-error"))
    close();
}
let panelTransition;
function animatePanel(change) {
  if (
    !document.startViewTransition ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return change();
  }
  panelTransition?.skipTransition();
  document.documentElement.classList.add("moving-editor");
  const transition = (panelTransition = document.startViewTransition(change));
  transition.finished.finally(() => {
    if (transition !== panelTransition) return;
    document.documentElement.classList.remove("moving-editor");
    panelTransition = null;
  });
  return transition.updateCallbackDone;
}
function filter() {
  if (!s.catalog) return;
  if (s.view === "board" && !s.bidding) sidebar(s);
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
    actions.bindAccount();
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
    await resetSynced(view);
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
    if (s.view === "duo" && s.duo) await resetSynced(view);
    else reset(view);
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
async function resetSynced(view) {
  const pair =
    s.view === "duo" && s.duo
      ? s.duo.profiles.map((p) =>
          p
            ? {
                account: p.account,
                sheet: p.account === view.account.id ? view.current : p.sheet,
              }
            : null,
        )
      : null;
  reset(view);
  s.bidding = true;
  if (pair) await actions.restoreDuo(pair);
  else draw(s, { keep: false });
}
const quick = quickControls(
  s,
  show,
  close,
  draw,
  resetSynced,
  () => actions.review(),
  sync,
  error,
);
const software = updatePanel(show, () => settings(s), error);
const duo = duoActions(s, show, close, draw, reset);
const parallel = dualSync(
  s,
  show,
  async (view, sides, account) => {
    const bidding = s.bidding;
    if (account === s.account.id) reset(view);
    else
      Object.assign(s, {
        accounts: view.accounts,
        account: view.account,
        connections: view.connections,
        savedPasswords: view.savedPasswords,
      });
    s.bidding = bidding;
    await duo.restoreDuo(sides);
  },
  error,
);
const actions = {
  ...parallel.actions,
  courseSync: () =>
    courseSyncDialog(
      s,
      show,
      close,
      async (target, selected) => {
        const owner =
          target === s
            ? s
            : {
                ...target,
                source: target,
                chosen: new Set(target.plan.selected),
              };
        await update(() => ({ selected }), false, owner);
        return !saveFailed;
      },
      draw,
    ),
  ...software.actions,
  ...quick.actions,
  ...duo,
  ...accountControls(s, show, close, draw, reset, {
    sync: quick.actions.sync,
    connect,
    restoreDuo: duo.restoreDuo,
    leaveLogin: quick.leaveLogin,
  }),
  single: () => {
    if (s.view === "board") return;
    return animatePanel(() => {
      s.view = "board";
      s.duoRequest = null;
      draw(s, { keep: false });
    });
  },
  duo: () => (s.view === "duo" ? duo.duo() : animatePanel(duo.duo)),
  soloAccount: async (id) => {
    if (s.account.id === id) return;
    const editing = s.bidding;
    const data = await api.switchAccount(id);
    reset(data);
    s.bidding = editing;
    draw(s, { keep: false });
  },
  materialDefault: async (value) => {
    const field = $("#material-default");
    if (field) field.disabled = true;
    try {
      Object.assign(s, await api.setMaterialDefault(value));
      s.nonce = null;
      if (s.view === "duo" && s.duo) await actions.refreshDuo();
      else draw(s);
    } catch (e) {
      if (modal.open && modal.classList.contains("settings"))
        software.settings();
      throw e;
    } finally {
      if (field) field.disabled = false;
    }
  },
  railLayout: (mode) => {
    if (!["standard", "mirror"].includes(mode)) return;
    localStorage.setItem("rail-layout", mode);
    document.documentElement.dataset.railLayout = mode;
    for (const el of document.querySelectorAll("#rail-layout button"))
      el.setAttribute("aria-pressed", String(el.dataset.id === mode));
  },
  appearance: (mode) => {
    if (!["dark", "light", "system"].includes(mode)) return;
    localStorage.setItem("theme", mode);
    theme();
    for (const el of document.querySelectorAll("#theme button"))
      el.setAttribute("aria-pressed", String(el.dataset.id === mode));
  },
  openRail: async (side) => {
    if (!s.bidding) await actions.toggleBid();
    const field =
      s.view === "duo" && s.duo?.profiles[+side]?.account !== s.account.id
        ? $("#peer-search")
        : search;
    if (field && !field.disabled) field.focus({ preventScroll: true });
  },
  toggleBid: () => {
    s.bidding = !s.bidding;
    s.filter = "all";
    s.scope = "all";
    if (s.current) {
      const key = "last-bid-" + s.account.id;
      if (s.bidding) localStorage.setItem(key, s.current);
      else localStorage.removeItem(key);
    }
    return animatePanel(() => draw(s));
  },
  pointGroup: (g) => {
    s.bidding = true;
    actions.problem(g);
  },
  ...bindBidPanel(
    $("#editor"),
    () => s,
    update,
    (p, keep) => draw(p, { keep }),
  ),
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
  results: () => showResults(s, show),
  schoolOriginal: () => quick.result(s.reply),
  checkAgain: async () => {
    if (modal.classList.contains("after-submit"))
      await api.cancel({ account: s.account.id });
    return quick.open(false, true);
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
    $("#send-bid").textContent = "正在提交并核对…";
    try {
      const result = await api.submit({ ...identity(), nonce });
      delete s.connections[s.account.id];
      s.connected = false;
      if (result.sync) s.sync = result.sync;
      draw(s);
      if (!result.blocked) {
        s.reply = result;
        showResults(s, show, result);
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
    if (view === "board" && s.view === "duo") return;
    s.duoRequest = null;
    if (s.view === "board" || s.view === "duo") s.lastPlanner = s.view;
    if (view === "board" && s.lastPlanner === "duo" && s.duo)
      return actions.restoreDuo();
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
      return update(() => ({ gesture: { op: "all" } }));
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
    return update(() => ({ gesture: { op: "clear" } }));
  },
};
const peerAction = peerControls(s, actions, update);
async function act(name, id, peer = false) {
  actionsRunning++;
  try {
    if (name !== "close") await saves;
    if (peer) await peerAction(name, id);
    else await actions[name]?.(id);
  } catch (e) {
    error(e);
  } finally {
    actionsRunning--;
  }
}

// The main process serializes project writes with the app's save queue.
// Refuse a handoff while there are still edits queued in this renderer.
window.beginCourseTool = () => {
  if (
    !s.account ||
    toSave ||
    saveFailed ||
    actionsRunning ||
    reading ||
    submitting ||
    modal.open ||
    document.body.inert
  )
    return false;
  document.body.inert = true;
  return true;
};
function receiveTool({
  kind,
  view,
  nonce,
  until,
  includeDetails,
  changedAccount,
}) {
  document.body.inert = false;
  if (!kind) return;
  if (
    kind === "reset" ||
    s.account.id !== view.account.id ||
    s.current !== view.current
  ) {
    reset(view);
    return;
  }
  Object.assign(s, view);
  plan(view.plan);
  if (kind === "sync") {
    quick.open().catch(error);
    if ($("#include-details")) $("#include-details").checked = !!includeDetails;
    return;
  }
  if (kind === "review") {
    s.nonce = nonce;
    summary(s, show, nonce);
    clearTimeout(reviewTimer);
    reviewTimer = setTimeout(
      () => {
        if (s.nonce !== nonce || !modal.open || !$("#send-bid")) return;
        $("#send-bid").disabled = true;
        $("#send-bid").textContent = "核对已过期";
        error(Error("请返回修改并重新核对。"));
      },
      Math.max(0, until - Date.now()),
    );
    return;
  }
  if (s.view === "duo" && s.duo) actions.refreshDuo().catch(error);
  else draw(s);
  if (changedAccount)
    toast(
      `${s.accounts.find((a) => a.id === changedAccount)?.name || "当前账号"}的本地预选已更新`,
    );
}
function init() {
  bindPickers();
  document.documentElement.dataset.railLayout =
    localStorage.getItem("rail-layout") || "standard";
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
    if (target && !target.disabled)
      act(
        target.dataset.act,
        target.dataset.id,
        !!target.closest("#peer-editor") && target.dataset.act !== "editFor",
      );
  });
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el.id === "material-default") {
      act("materialDefault", el.value);
      return;
    }
    if (el.matches("[data-single-account]")) {
      act("soloAccount", el.value);
      return;
    }
    if (el.matches("[data-duo-side]")) {
      act("duoSelect", { side: +el.dataset.duoSide, id: el.value });
      return;
    }
    if (el.matches("[data-group]")) {
      return update(() => ({
        gesture: el.checked
          ? { op: "choose", classId: +el.dataset.candidate }
          : { op: "unpick", group: +el.dataset.group },
      }));
    }
    if (el.id === "type") {
      s.type = el.value;
      draw(s, { keep: false });
    }
  });
  document.addEventListener("keydown", (e) => {
    if (modal.open || document.body.inert || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (key === "k" && e.ctrlKey && s.view === "board" && !s.bidding) {
      e.preventDefault();
      act("openRail", 0);
      return;
    }
    if (s.view === "duo" && (!s.bidding || !e.ctrlKey)) {
      if (e.ctrlKey && ["k", "o", "e"].includes(key)) {
        e.preventDefault();
        if (key === "k") $("[data-duo-side]")?.focus();
      }
      if (
        !e.target.closest("input,.picker") &&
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
      !e.target.closest("input,.picker") &&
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
    clearTimeout(reviewTimer);
    if (modal.classList.contains("review") && s.nonce) {
      api.dismissReview({ account: s.account.id, nonce: s.nonce }).catch(error);
      s.nonce = null;
    }
    if (
      modal.classList.contains("quick") ||
      modal.classList.contains("school-result")
    ) {
      quick.stop();
      api.cancel().catch(error);
    }
    if (
      modal.classList.contains("sync") ||
      modal.classList.contains("after-submit")
    )
      api.cancel({ account: s.account.id }).catch(error);
    if (modal.classList.contains("pair-sync")) parallel.stop();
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
  api.onPortal((type, data, account, request) => {
    if (type === "courseTool") {
      receiveTool(data);
      return;
    }
    if (type === "updates") {
      software.receive(data);
      return;
    }
    if (parallel.events(type, data, account, request)) return;
    if (account && (type === "closed" || type === "expired")) {
      const connected = !!s.connections?.[account];
      if (connected) delete s.connections[account];
      if (modal.open && modal.classList.contains("accounts"))
        actions.accountList();
      if (connected && account !== s.account?.id && s.view === "duo") draw(s);
    }
    if (account && account !== s.account?.id) return;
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
