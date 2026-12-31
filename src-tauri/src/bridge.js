(() => {
  if (window !== top) return;
  const invoke = (method, args) =>
    window.__TAURI_INTERNALS__
      .invoke("course", { method, args: args ?? null })
      .catch((e) => {
        throw Error(String(e));
      });
  const methods = [
    "start",
    "updates",
    "duo",
    "copyPlan",
    "open",
    "import",
    "export",
    "detail",
    "change",
    "setMaterialDefault",
    "login",
    "quick",
    "remember",
    "forgetPassword",
    "latest",
    "place",
    "read",
    "cancel",
    "folder",
    "account",
    "switchAccount",
    "review",
    "dismissReview",
    "submit",
    "disconnect",
    "reconnect",
  ];
  const aliases = {
    change: "save_selection",
    detail: "get_class_details",
    duo: "compare_timetables",
    switchAccount: "switch_account",
    open: "switch_sheet",
    review: "prepare_submission",
    disconnect: "disconnect_account",
    quick: "sync_courses",
    copyPlan: "copy_plan",
    account: "save_account",
    submit: "confirm_on_device",
  };

  const listeners = new Set();
  Object.defineProperty(window, "courses", {
    value: Object.freeze({
      ...Object.fromEntries(
        methods.map((name) => [
          name,
          (arg) => invoke(aliases[name] ?? name, arg),
        ]),
      ),
      onPortal(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    }),
  });
  window.__deskEvent = (...args) => {
    for (const fn of listeners) fn(...args);
  };
  window.__deskClose = async () => {
    const ok = await (window.flushDraft?.() ?? true);
    if (ok) await invoke("finish_close");
  };
})();
