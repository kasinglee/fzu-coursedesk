import { $, esc, icon } from "./common.mjs";

const api = window.courses;
export const tail = (n) => (n ? "•••• " + n.slice(-4) : "未绑定学号");
const caption = (a) =>
  a?.prefill ? "待同步 · " + a.prefill.slice(-4) : tail(a?.number);
export const accountBadge = (s) =>
  `<span class="avatar">${icon("user", 15)}</span><b class="cut">${esc(s.account?.name || "账号管理")}</b><small class="muted right">${esc(caption(s.account))}</small>${icon("down", 14)}`;

export function accountControls(
  s,
  show,
  close,
  draw,
  reset,
  { sync, connect, restoreDuo, leaveLogin },
) {
  let choosing = false,
    form,
    pending = false;
  const pair = () => (s.view === "duo" ? s.duo?.profiles : null);

  function list() {
    form = null;
    const cards = s.accounts
      .map((a, i) => {
        const active = a.id === s.account.id;
        const online = !!s.connections?.[a.id];
        const side = pair()?.findIndex((p) => p?.account === a.id) ?? -1;
        const editing =
          active &&
          s.bidding &&
          (s.view === "board" ||
            (side >= 0 && pair()[side].sheet === s.current));
        const use = choosing && !online ? "同步" : active ? "同步" : "切换";
        return `<article class="profile-row row ${active ? "current" : ""}">
        <span class="avatar">${icon("user", 19)}</span>
        <div class="grow">
          <div class="profile-name row">
            <b class="cut" title="${esc(a.name)}">${esc(a.name)}</b>
            ${side < 0 ? "" : `<span class="profile-tag ${side ? "mint" : "blue"}">${side ? "右侧" : "左侧"}</span>`}
            ${active ? `<span class="profile-tag active-account">${editing ? "正在投分" : "当前账号"}</span>` : ""}
          </div>
          <div class="profile-state row"><span>${esc(caption(a))}</span>${online ? `<span class="profile-online">${icon("good", 12)}教务已连接</span>` : ""}</div>
        </div>
        <button class="flat" data-act="editAccount" data-id="${i}" aria-label="编辑${esc(a.name)}">编辑</button>
        ${online ? `<button class="flat" data-act="endConnection" data-id="${i}" aria-label="断开${esc(a.name)}的教务连接">断开</button>` : ""}
        ${active && online ? "" : `<button class="link" data-act="switchAccount" data-id="${i}" aria-label="${use} · ${esc(a.name)}">${use}</button>`}
      </article>`;
      })
      .join("");
    show(
      "accounts",
      choosing ? "选择要同步的账号" : "账号管理",
      cards,
      `${choosing ? '<button data-act="close">取消</button>' : pair()?.[1] ? `<button data-act="syncBoth">${icon("cloud", 16)}双人同步</button>` : `<button data-act="duo">${icon("people", 16)}双人课表</button>`}
       <button class="primary right" data-act="addAccount">${icon("plus", 15)}添加账号</button>`,
      choosing
        ? "选定账号后，在学校登录表单里输入密码。"
        : "每个账号单独保存预选。切换账号会保留各自的教务连接。",
    );
  }

  function edit(mode, index) {
    const a =
      mode === "new" ? {} : mode === "bind" ? s.account : s.accounts[+index];
    const adding = mode === "new";
    const direct = adding && !$("#modal").open && pair()?.[0] && !pair()[1];
    const bind = mode === "bind";
    form = { mode, id: a.id, direct };
    show(
      "accountForm",
      adding
        ? direct
          ? "添加右侧账号"
          : "添加账号"
        : bind
          ? "绑定学号以连接教务系统"
          : "编辑账号",
      `<label>账号昵称<input id="nickname" autocomplete="off" value="${esc(a.name)}" placeholder="用于区分不同人的课表" maxlength="22"></label>
      <label>学号${a.number ? " · 已绑定" : bind ? "" : "（选填）"}<input id="student" autocomplete="off" inputmode="numeric" value="${esc(a.number || a.prefill)}" ${a.number ? "readonly" : ""} placeholder="${bind ? "学校登录学号" : "也可以在首次同步时填写"}" maxlength="16"></label>
      ${a.id && s.savedPasswords?.includes(a.id) ? `<div class="saved-login row"><span>已在本机记住密码</span><button class="flat right danger" data-act="forgetPassword">清除已存密码</button></div>` : ""}
      <p class="muted">${a.number ? "已绑定的学号不能更换。如需使用其他学号，请添加新账号。" : bind ? "请确认登录学号，绑定后不能更换。" : "首次同步成功后才绑定学号。密码只在学校登录时填写。"}</p>`,
      `<button data-act="${direct || bind ? "close" : "accountList"}">${direct || bind ? "取消" : "返回"}</button>
      ${
        adding
          ? `<button class="right" data-act="saveAccount">${direct ? "添加到右侧" : "仅添加"}</button>
      <button class="primary" data-act="addAndSync">添加并同步</button>`
          : `<button class="primary right" data-act="saveAccount">${bind ? "保存并连接" : "保存"}</button>`
      }`,
    );
    $(bind ? "#student" : "#nickname").focus();
  }

  function refresh(view) {
    s.accounts = view.accounts;
    s.account = view.account;
    for (const p of s.duo?.profiles || []) {
      if (p) p.name = s.accounts.find((a) => a.id === p.account).name;
    }
    draw(s);
  }
  async function change(view, fillRight = false) {
    const sides = pair()?.map((p) =>
      p ? { account: p.account, sheet: p.sheet } : null,
    );
    const bidding = s.bidding;
    if (sides && fillRight) sides[1] = { account: view.accounts.at(-1).id };
    close();
    if (view.account.id === s.account.id) refresh(view);
    else reset(view);
    if (sides?.some((p) => p?.account === s.account.id)) {
      s.bidding = !!(bidding || fillRight);
      const side = sides.find((p) => p?.account === s.account.id);
      if (!fillRight || side === sides[1]) side.sheet = s.current;
      await restoreDuo(sides);
    }
  }
  async function save(startSync) {
    if (pending || !form) return;
    const { id, mode, direct } = form;
    const adding = mode === "new",
      bind = mode === "bind";
    const a = s.accounts.find((p) => p.id === id);
    const student = $("#student").value.trim();
    if (bind && !student) throw Error("请输入用于登录教务系统的学号。");
    const use = adding && (startSync || direct);
    pending = true;
    try {
      const view = await api.account({
        id,
        name: $("#nickname").value,
        number: bind ? student : a?.number || "",
        prefill: student,
        use,
      });
      if (bind) {
        refresh(view);
        return await connect();
      }
      if (use || direct || (adding && pair()?.[0] && !pair()[1])) {
        await change(view, pair()?.[0] && !pair()[1]);
        if (startSync) await sync();
        return;
      }
      refresh(view);
      list();
    } finally {
      pending = false;
    }
  }
  async function switchTo(index) {
    if (pending) return;
    const a = s.accounts[+index];
    if (a.id === s.account.id) return sync();
    const online = !!s.connections?.[a.id];
    pending = true;
    try {
      await change(await api.switchAccount(a.id));
      if (choosing && !online) await sync();
    } finally {
      pending = false;
    }
  }
  return {
    accounts: () => {
      choosing = false;
      list();
    },
    loginAccounts: async () => {
      await leaveLogin();
      choosing = true;
      list();
    },
    accountList: list,
    editAccount: (i) => edit("edit", i),
    addAccount: () => {
      if (!$("#modal").open) choosing = false;
      edit("new");
    },
    bindAccount: () => edit("bind"),
    forgetPassword: async () => {
      if (!form?.id) return;
      s.savedPasswords = await api.forgetPassword(form.id);
      if ($(".saved-login"))
        $(".saved-login").textContent = "本机已清除该账号的密码";
    },
    saveAccount: () => save(false),
    addAndSync: () => save(true),
    switchAccount: (i) => switchTo(i),
    endConnection: async (index) => {
      const account = s.accounts[+index].id;
      await api.disconnect({ account });
      delete s.connections[account];
      if (account === s.account.id) {
        s.connected = false;
        s.nonce = null;
      }
      draw(s);
      list();
    },
  };
}
