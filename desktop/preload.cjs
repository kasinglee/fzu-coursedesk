const { contextBridge, ipcRenderer } = require("electron");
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
const api = Object.fromEntries(
  methods.map((name) => [
    name,
    async (arg) => {
      const res = await ipcRenderer.invoke("course:invoke", {
        method: aliases[name] ?? name,
        args: arg,
      });
      if (res.error) throw Error(res.error);
      return res.value;
    },
  ]),
);
contextBridge.exposeInMainWorld("courses", {
  ...api,
  onPortal: (fn) => {
    const handler = (_, type, data, account, request) =>
      fn(type, data, account, request);
    ipcRenderer.on("portal", handler);
    return () => ipcRenderer.removeListener("portal", handler);
  },
});
