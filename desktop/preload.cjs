const { contextBridge, ipcRenderer } = require("electron");
const methods = [
  "start",
  "updates",
  "duo",
  "open",
  "import",
  "export",
  "detail",
  "change",
  "login",
  "quick",
  "latest",
  "place",
  "read",
  "cancel",
  "folder",
  "account",
  "switchAccount",
  "review",
  "submit",
  "disconnect",
  "reconnect",
];
const api = Object.fromEntries(
  methods.map((name) => [
    name,
    async (arg) => {
      const res = await ipcRenderer.invoke("course:" + name, arg);
      if (res.error) throw Error(res.error);
      return res.value;
    },
  ]),
);
contextBridge.exposeInMainWorld("courses", {
  ...api,
  onPortal: (fn) => {
    const handler = (_, type, data) => fn(type, data);
    ipcRenderer.on("portal", handler);
    return () => ipcRenderer.removeListener("portal", handler);
  },
});
