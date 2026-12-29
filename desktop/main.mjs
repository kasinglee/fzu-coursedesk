import { app, BrowserWindow } from "electron";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { startWindow } from "./app.mjs";
const checking = process.argv.includes("--smoke-test");
const profile = checking
  ? mkdtempSync(join(tmpdir(), "course-build-"))
  : join(app.getPath("appData"), "FZU-CourseDesk-2");
mkdirSync(profile, { recursive: true });
app.setName("福大课表");
app.setPath("userData", profile);
app.setAppUserModelId("cn.fzu.coursedesk.v2");
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    const w = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().startsWith("file:"),
    );
    w?.restore();
    w?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(() => {
    const fixture = join(profile, "demo.json");
    if (checking) {
      writeFileSync(
        fixture,
        JSON.stringify({
          courses: [
            {
              course_name: "示例课程",
              teacher: "示例教师",
              time_info: "1-16 星期1:1-2节 A101",
              credit: "2",
            },
          ],
        }),
      );
      writeFileSync(
        join(profile, "demo_selection.json"),
        JSON.stringify({ selected_orders: [0] }),
      );
    }
    const win = startWindow({
      legacy: checking ? [fixture] : undefined,
      hidden: checking,
      previous: checking
        ? null
        : join(app.getPath("appData"), "FZU-CourseDesk"),
    });
    if (checking) {
      const timer = setTimeout(() => app.exit(2), 15000);
      win.webContents.once("did-finish-load", async () => {
        const result = await win.webContents
          .executeJavaScript(`new Promise(done=>{
          const poll=()=>{
            if(document.querySelector('.grid,.welcome')){
              const info={
               loaded:!!document.querySelector('.grid'),
               bid:!!document.querySelector('#views [data-id="bid"]'),
               accounts:!!document.querySelector('#account b'),
               selected:document.querySelector('#bottom').textContent,
               visible:document.querySelectorAll('.slot').length,
               sandbox:typeof require==='undefined'&&typeof courses==='object'
              }
              const pair=document.querySelector('#views [data-id="duo"]')
              if(!pair||!info.loaded){done(info);return}
              pair.click()
              const verify=()=>{
                const grid=document.querySelector('.pair-grid')
                if(!grid)return setTimeout(verify,60)
                done({...info,duo:grid.querySelectorAll('.pair-card').length>0&&!!document.querySelector('[data-duo-side="0"]')})
              }
              verify()
            }
            else setTimeout(poll,60)
          };poll()
        })`);
        clearTimeout(timer);
        console.log(JSON.stringify(result));
        win.destroy();
        app.exit(
          result.sandbox &&
            result.loaded &&
            result.bid &&
            result.accounts &&
            result.duo
            ? 0
            : 1,
        );
      });
    }
  });
}
