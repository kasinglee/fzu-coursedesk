import { randomUUID } from "node:crypto";
// The same command service receives UI events and MCP operations. Only the
// desktop surface has access to browser handles, file dialogs and final confirmation.
export function descriptor(accountId, sheetId, lib) {
  const { catalog, rules, sync } = lib.current;
  return {
    accountId,
    sheetId,
    revision: lib.revision,
    term: catalog.term,
    source: lib.index.entries.find((item) => item.id === sheetId)?.source,
    round: rules.round ?? null,
    activeSheet: lib.index.current === sheetId,
    officialForm: !!rules.live,
    lastSync: sync?.refreshed ?? null,
  };
}

const mutations = new Set([
  "add_account",
  "edit_account",
  "switch_account",
  "disconnect_account",
  "switch_sheet",
  "sync_courses",
  "save_selection",
  "prepare_submission",
  "submit_selection",
]);
const revisions = new Set([
  "preview_changes",
  "save_selection",
  "prepare_submission",
  "submit_selection",
]);
const readTools = new Set([
  "list_accounts",
  "list_sheets",
  "get_timetable",
  "compare_timetables",
  "list_courses",
  "list_teachers",
  "get_class_details",
  "get_selection",
  "preview_changes",
  "get_results",
]);

export function createService({
  accounts,
  campus,
  actions,
  view,
  getPeer,
  lock,
  finish,
}) {
  let review, handoff;
  const find = (id) => {
    const account = accounts.all.find((a) => a.id === id);
    if (!account) throw Error("找不到该账号，请重新列出本机账号。");
    return account;
  };
  const summary = (account) => {
    const browser = campus.browsers.get(account.id);
    const connected = campus.connections()[account.id] || null;
    const number = account.number || account.prefill;
    return {
      accountId: account.id,
      name: account.name,
      studentSuffix: number?.slice(-4) || null,
      bound: !!account.number,
      active: account.id === accounts.current,
      connectedSheetId: connected,
      session: connected
        ? "connected"
        : browser?.controller
          ? "reading"
          : browser?.windows.size && !browser.finished
            ? browser.verified
              ? "syncing"
              : "login"
            : "offline",
    };
  };
  async function indexFor(id) {
    if (id === accounts.current) return accounts.lib.index;
    const info = await accounts.command("list_sheets", { accountId: id });
    return {
      current: info.currentSheetId,
      entries: info.sheets.map((s) => ({ id: s.sheetId })),
    };
  }
  async function withSheet(id, args, run) {
    const index = await indexFor(id);
    const sheetId = args.sheetId ?? index.current;
    if (!sheetId) throw Error("该账号还没有课程，请在应用内同步或导入。");
    if (!index.entries.some((e) => e.id === sheetId))
      throw Error("课表不属于该账号。");
    if (revisions.has(args.tool) && (!args.sheetId || !args.accountId))
      throw Error("请明确指定账号和课表。");
    const peer = getPeer();
    let lib =
      id === accounts.current
        ? accounts.lib
        : peer?.account === id
          ? peer.lib
          : null;
    let isolated;
    try {
      if (!lib || lib.index.current !== sheetId) {
        // A historical query must not replace either live editor's Rust catalog.
        isolated = accounts.engine.fork();
        lib = accounts.libraryFor(id, isolated);
        lib.index = index;
        await lib.loadSheet(sheetId);
      }
      return await run(lib, sheetId);
    } finally {
      isolated?.close();
    }
  }
  async function execute(name, a, ui) {
    if (name === "list_accounts") {
      const data = await accounts.command(name);
      for (const row of data.accounts) {
        const { session, connectedSheetId } = summary(find(row.accountId));
        Object.assign(row, { session, connectedSheetId });
      }
      return data;
    }
    if (name === "compare_timetables")
      return accounts.compare(
        [a.left, a.right].map((p) => ({
          account: p.accountId,
          sheet: p.sheetId,
        })),
        a.week,
      );
    if (name === "add_account" || name === "edit_account") {
      const existing = name === "edit_account" ? find(a.accountId) : null;
      if (existing && a.name === undefined && a.studentNumber === undefined)
        throw Error("请提供要修改的昵称或预填学号。");
      if (existing?.number && a.studentNumber !== undefined)
        throw Error("已绑定的学号不能更换。");
      if (
        (a.name !== undefined && typeof a.name !== "string") ||
        (a.studentNumber !== undefined && typeof a.studentNumber !== "string")
      )
        throw Error("账号资料格式错误。");
      await actions.save_account({
        id: existing?.id,
        name: a.name ?? existing?.name,
        number: existing?.number || "",
        prefill: a.studentNumber ?? existing?.prefill ?? "",
        use: false,
      });
      ui.kind = "refresh";
      return {
        account: summary(existing ? find(existing.id) : accounts.all.at(-1)),
        activeAccountId: accounts.current,
      };
    }
    const account = find(
      mutations.has(name) ? a.accountId : (a.accountId ?? accounts.current),
    );
    const id = account.id;
    if (name === "list_sheets")
      return accounts.command(name, { accountId: id });
    if (name === "switch_account") {
      await actions.switch_account(id);
      ui.kind = "reset";
      return {
        account: summary(account),
        currentSheetId: accounts.lib.index.current,
      };
    }
    if (name === "disconnect_account") {
      await actions.disconnect_account({ account: id });
      ui.kind = "refresh";
      return { account: summary(account) };
    }
    if (
      name === "switch_sheet" ||
      name === "sync_courses" ||
      name === "prepare_submission" ||
      name === "submit_selection"
    ) {
      if (id !== accounts.current) throw Error("请先明确切换到目标账号。");
    }
    if (name === "switch_sheet") {
      if (!accounts.lib.index.entries.some((e) => e.id === a.sheetId))
        throw Error("课表不属于该账号。");
      if (accounts.lib.index.current !== a.sheetId) {
        if (campus.connections()[id])
          throw Error("请先断开当前教务连接再更换课表。");
        await actions.switch_sheet(a.sheetId);
        ui.kind = "reset";
      }
      return { accountId: id, currentSheetId: accounts.lib.index.current };
    }
    if (name === "sync_courses") {
      if (campus.connections()[id])
        throw Error("当前已连接。重新同步前请先断开该账号的连接。");
      ui.kind = "sync";
      ui.includeDetails = a.includeDetails === true;
      return {
        accountId: id,
        status: "awaiting_login",
        message: "请在福大课表中登录。同步完成后重新读取课表和草稿版本。",
      };
    }
    return withSheet(id, { ...a, tool: name }, async (lib, sheetId) => {
      const ctx = lib.current;
      const meta = descriptor(id, sheetId, lib);
      const connected = campus.connections()[id] === sheetId;
      if (revisions.has(name) && meta.revision !== a.revision)
        throw Error("课表或预选已变化，请重新读取再核对修改。");
      if (mutations.has(name) && !meta.activeSheet)
        throw Error("历史课表只可查询和试算。请先切换课表再修改。");
      switch (name) {
        case "get_timetable":
        case "list_courses":
        case "list_teachers":
          return { ...meta, ...(await lib.request(name, a)) };
        case "get_class_details":
          return {
            ...meta,
            section: await lib.request(name, { classId: a.classId }),
          };
        case "get_selection":
          return { ...meta, connected, ...(await lib.request(name)) };
        case "get_results": {
          const last =
            handoff?.accountId === id && handoff.sheetId === sheetId
              ? handoff
              : null;
          const confirmation = !last
            ? null
            : ctx.sync.receipt?.attempt >= last.opened
              ? "attempted"
              : Date.now() > last.until
                ? "expired"
                : campus.browsers.get(id)?.ticket?.nonce === last.nonce
                  ? "awaiting_confirmation"
                  : "not_submitted";
          return {
            ...meta,
            connected,
            confirmation,
            ...(await lib.request(name)),
          };
        }
        case "preview_changes":
        case "save_selection": {
          const save = name === "save_selection";
          if (!Array.isArray(a.changes))
            throw Error("请提供 1 至 100 条修改。");
          const { output: next } = await lib.request(name, {
            changes: a.changes,
            revision: a.revision,
          });
          if (save) {
            const browser = campus.browsers.get(id);
            if (browser) browser.ticket = null;
            ui.kind = "refresh";
            ui.changedAccount = id;
          }
          return {
            ...descriptor(id, sheetId, lib),
            saved: save,
            submitted: false,
            ...next,
          };
        }
        case "prepare_submission":
        case "submit_selection": {
          if (!ctx.rules.live || !connected || !account.number)
            throw Error(
              "请先同步并连接本账号的正式教务投分页。本地试排无法提交。",
            );
          if (ctx.sync.attempt)
            throw Error(
              "上一次提交仍待核对。请先查看结果并重新同步，不要重复提交。",
            );
          if (ctx.bid.errors.length)
            throw Error(
              "当前方案尚未通过检查。请用 get_selection 查看待处理项。",
            );
          const browser = campus.active;
          if (name === "prepare_submission") {
            const nonce = await actions.prepare_submission({
              account: id,
              id: sheetId,
            });
            review = {
              accountId: id,
              sheetId,
              revision: meta.revision,
              reviewId: randomUUID(),
              nonce,
              until: browser.ticket.until,
            };
            return {
              ...meta,
              accountName: account.name,
              studentSuffix: account.number.slice(-4),
              ...(await lib.request("get_selection")),
              reviewId: review.reviewId,
              expiresAt: review.until,
              submitted: false,
            };
          }
          if (
            !review ||
            review.reviewId !== a.reviewId ||
            review.accountId !== id ||
            review.sheetId !== sheetId ||
            review.revision !== a.revision ||
            browser.ticket?.nonce !== review.nonce ||
            Date.now() >= review.until
          )
            throw Error("本次核对已失效。请重新核对，不要重复提交。");
          const approved = review;
          review = null;
          await browser.check(sheetId, id);
          if (Date.now() >= approved.until)
            throw Error("核对已过期，请重新核对。");
          handoff = { ...approved, opened: Date.now() };
          // Only the local confirmation UI receives the live portal nonce.
          ui.kind = "review";
          ui.nonce = approved.nonce;
          ui.until = approved.until;
          return {
            accountId: id,
            sheetId,
            status: "awaiting_confirmation",
            submitted: false,
            expiresAt: approved.until,
            message:
              "请在福大课表里核对并点击确认。完成后用 get_results 查看学校记录，切勿自动重发。",
          };
        }
      }
    });
  }
  const remote = async (name, args) => {
    if (!readTools.has(name) && !mutations.has(name))
      throw Error("此项操作未开放。");
    if (!accounts.active) throw Error("福大课表正在启动，请稍后重试。");
    if (readTools.has(name)) return execute(name, args, {});
    if (!(await lock()))
      throw Error("福大课表正在编辑、同步或显示对话框，请先完成当前操作。");
    const ui = {};
    try {
      return await execute(name, args, ui);
    } finally {
      finish(ui.kind ? { ...ui, view: view() } : {});
    }
  };
  return {
    remote,
    desktop(method, args) {
      if (!Object.hasOwn(actions, method)) throw Error("此项操作未开放。");
      return actions[method](args);
    },
  };
}
