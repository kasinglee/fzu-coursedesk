import { join } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { readAccess, callBridge } from "../desktop/mcp-pipe.mjs";

let launch;
async function openApp() {
  const dir = join(
    process.env.LOCALAPPDATA,
    "Programs",
    "FZU-CourseDesk",
    "app",
  );
  await new Promise((resolve, reject) => {
    const app = spawn(join(dir, "福大课表.exe"), [], {
      cwd: dir,
      stdio: "ignore",
      windowsHide: true,
      detached: true,
    });
    app.once("error", () =>
      reject(Error("无法启动福大课表，请安装 2.3.2 或更新版本。")),
    );
    app.once("spawn", () => {
      app.unref();
      resolve();
    });
  });
}

// Autostart only on first use. A connect failure is retryable only before a
// request was sent. In particular a timed-out submit is never sent again.
export async function request(name, args) {
  if (process.platform !== "win32" || !process.env.APPDATA)
    throw Error("此 MCP 需要本机 Windows 版福大课表。");
  const profile = join(process.env.APPDATA, "FZU-CourseDesk-2");
  const access = await readAccess(profile).catch(() => {
    throw Error("本机尚未启用项目 MCP，请运行项目安装脚本。");
  });
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      return await callBridge(access, name, args);
    } catch (e) {
      if (!["ENOENT", "ECONNREFUSED", "EBUSY"].includes(e.code)) throw e;
      if (process.env.COURSEDESK_NO_LAUNCH === "1")
        throw Error("课表应用未启动。");
      if (attempt === 0) {
        launch ??= openApp().finally(() =>
          setTimeout(() => {
            launch = undefined;
          }, 10000).unref(),
        );
        await launch;
      }
      await sleep(200);
    }
  }
  throw Error(
    "未连接到本机福大课表，请检查是否已打开 2.3.2 或更新版本，并在安装 MCP 后重启应用。",
  );
}
