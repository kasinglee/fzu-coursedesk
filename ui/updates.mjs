import { $, esc, icon } from "./common.mjs";
const mb = (bytes) => (bytes / 1048576).toFixed(1) + " MB";
export function updatePanel(show, settings, fail) {
  let current = null;
  const active = () =>
    $("#modal").open && $("#modal").classList.contains("software");
  const send = async (op, attrs = {}) => {
    const result = await window.courses.updates({ op, ...attrs });
    if (result) receive(result);
  };
  function receive(state) {
    current = state;
    const {
      phase,
      version,
      installed,
      auto,
      checkedAt,
      total,
      downloaded,
      message,
    } = state;
    const found = !!version && phase !== "current";
    for (const gear of document.querySelectorAll('[data-act="settings"]'))
      gear.classList.toggle("new-version", found);
    if ($("#update-hint"))
      $("#update-hint").textContent = found
        ? "发现 " + version
        : "v" + state.current;
    if (!active()) return;
    const time = checkedAt
      ? new Date(checkedAt).toLocaleString("zh-CN", { hour12: false })
      : "尚未检查";
    const percent = total ? Math.floor((downloaded / total) * 100) : 0;
    const titles = {
      idle: "手动覆盖安装",
      checking: "正在检查 GitHub 发布版本…",
      current: "已是最新版本",
      available: "发现新版本 " + version,
      downloading: "正在下载 " + version,
      paused: "已暂停下载",
      verifying: "正在校验更新包…",
      ready: "可以安装 " + version,
      installing: "正在安装…",
      error: "暂时无法更新",
    };
    const transfer = ["paused", "downloading"].includes(phase);
    $("#auto-check").checked = auto;
    $("#version-status").textContent = titles[phase];
    $("#version-status").classList.toggle("danger", phase === "error");
    $("#check-time").textContent = "上次检查　" + time;
    $("#update-description").textContent =
      message ||
      (transfer
        ? mb(downloaded) + " / " + mb(total) + "　" + percent + "%"
        : phase === "ready"
          ? "已通过 SHA-256 校验。安装时将保存草稿并重启软件。"
          : phase === "available"
            ? installed
              ? "下载后由你决定何时安装。"
              : "请前往发布页下载 Setup.exe 进行安装。"
            : phase === "installing"
              ? "请等待安装器完成操作。若安装中断，可重新打开软件。"
              : "下载新版 Setup.exe 并运行，即可覆盖安装。账号和预选会保留。");
    const bar = $("#ota-progress");
    bar.hidden = !transfer;
    bar.value = percent;
    const choice = {
      available: installed
        ? ["download", "下载更新" + (total ? " · " + mb(total) : "")]
        : ["release", "获取安装包"],
      downloading: ["pause", "暂停"],
      paused: ["resume", "继续下载"],
      ready: ["install", "重启并安装"],
      checking: ["", "检查中…"],
      verifying: ["", "正在校验…"],
      installing: ["", "安装中…"],
    }[phase] || ["check", "检查更新"];
    const main = $("#ota-main");
    main.disabled = !choice[0];
    main.dataset.id = choice[0];
    main.textContent = choice[1];
    $("#ota-cancel").hidden = !transfer && phase !== "ready";
    $("#ota-cancel").textContent =
      phase === "ready" ? "丢弃更新包" : "取消下载";
  }
  function open() {
    show(
      "software",
      "版本与更新",
      `
      <div class="app-banner row"><img src="app.svg" alt="" width="46" height="46">
        <div><b>福大课表</b><div class="muted">v${esc(current.current)}　·　Windows x64</div></div>
        <button class="right flat" data-act="ota" data-id="release">GitHub 发布页${icon("arrow", 14)}</button>
      </div>
      <div class="panel update-state">
        <div class="row">${icon("refresh", 17)}<b id="version-status" role="status"></b></div>
        <p id="update-description"></p>
        <progress max="100" id="ota-progress" hidden></progress>
        <div class="row"><small id="check-time" class="muted"></small>
          <button class="right flat" data-act="ota" data-id="cancel" id="ota-cancel" hidden>取消下载</button>
          <button class="primary" data-act="ota" id="ota-main"></button></div>
      </div>
      <label class="row auto-row"><span class="grow"><b>自动检查在线更新（OTA）</b>
      <span class="muted">启动时检查，每 6 小时最多一次。下载和安装均需确认。</span></span>
      <input type="checkbox" id="auto-check" role="switch"></label>`,
      '<button class="flat" data-act="settings">返回设置</button><button class="right" data-act="close">完成</button>',
    );
    $("#auto-check").onchange = (e) =>
      send("auto", { enabled: e.target.checked }).catch(fail);
    receive(current);
  }
  return {
    start: () => send("status").catch(fail),
    receive,
    settings() {
      settings();
      if (current) receive(current);
    },
    actions: {
      updates: async () => {
        await send("status");
        if ($("#modal").open) open();
      },
      ota: (op) => send(op, { version: current.version }),
    },
  };
}
