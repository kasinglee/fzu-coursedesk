// One hidden, offline application per sample. Do not resolve default user data.
import { app } from "electron";
import { current, previous, load } from "./versions.mjs";
import { setTimeout as wait } from "node:timers/promises";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
const [variant, profile, shot] = process.argv.slice(2);
if (
  !["previous", "current"].includes(variant) ||
  dirname(profile) !== tmpdir() ||
  !basename(profile).startsWith("desk-compare-")
)
  throw Error("Test profile required");
app.setPath("userData", profile);
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.commandLine.appendSwitch("force-prefers-reduced-motion");
app
  .whenReady()
  .then(async () => {
    const { startWindow } = await load(
      variant === "current" ? current : previous,
      "desktop/app.mjs",
    );
    const win = startWindow({
      profile,
      hidden: true,
      projectTools: false,
      legacy: [],
      updateOptions: {
        fetcher: () => {
          throw Error("No network");
        },
      },
    });
    win.setContentSize(1426, 904);
    const wc = win.webContents;
    const js = (expr) =>
      wc.executeJavaScript(
        `(()=>{const $=s=>document.querySelector(s);return ${expr}})()`,
      );
    const until = async (expr) => {
      for (let i = 0; i < 400; i++) {
        if (await js(expr).catch(() => false)) return;
        await wait(10);
      }
      throw Error("Timed out: " + expr);
    };
    await until("!!$('.slot') && !!$('#editor .bidgroup')");
    console.log("@@ready");
    await wc.insertCSS(
      "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}",
    );
    await js(
      "document.querySelectorAll('[data-version]').forEach(el=>el.textContent='TEST')",
    );
    const capture = async (name) => {
      if (!shot) return;
      if (name === "settings") {
        await until("!!$('#update-hint')?.textContent");
        await js("$('#update-hint').textContent='vTEST'");
      }
      await wc.executeJavaScript("document.fonts.ready.then(()=>true)");
      wc.invalidate();
      await wait(350);
      const img = await wc.capturePage();
      await writeFile(
        join(current, "artifacts", variant + "-" + name + ".png"),
        img.toPNG(),
      );
      if (variant === "current") {
        const { nativeImage } = await import("electron");
        const ref = nativeImage.createFromPath(
          join(current, "artifacts", "previous-" + name + ".png"),
        );
        const a = ref.toBitmap(),
          b = img.toBitmap();
        if (a.length !== b.length) throw Error("size");
        let mismatch = 0,
          max = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (a.readUInt32LE(i) === b.readUInt32LE(i)) continue;
          mismatch++;
          for (let j = 0; j < 3; j++)
            max = Math.max(max, Math.abs(a[i + j] - b[i + j]));
        }
        console.log("@@image" + JSON.stringify({ name, mismatch, max }));
      }
    };
    await capture("single");
    await js("$('#modes [data-act=duo]').click()");
    await until(
      "!!$('.twins .pair-card')&&!$('.moving-editor')&&!!$('#peer-editor .bidgroup')",
    );
    await wait(750);
    if (!shot) {
      const pids = app.getAppMetrics().map((m) => m.pid);
      const code = `$ErrorActionPreference='Stop';$eng=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} AND Name='course-engine.exe'"|Select-Object -ExpandProperty ProcessId);$ids=@(${pids.join(",")})+$eng; $stats=@(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter (($ids | ForEach-Object {"IDProcess = "+$_}) -join ' OR ') -Property IDProcess,WorkingSetPrivate);[pscustomobject]@{engines=$eng.Count; processes=$ids.Count;sampled=$stats.Count;privateMiB=[math]::Round(($stats|Measure-Object WorkingSetPrivate -Sum).Sum/1MB,2);rustMiB=[math]::Round((($stats|Where-Object {$_.IDProcess -in $eng})|Measure-Object WorkingSetPrivate -Sum).Sum/1MB,2)} |ConvertTo-Json -Compress`;
      const res = spawnSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", code],
        { encoding: "utf8", windowsHide: true, timeout: 20000 },
      );
      if (res.status !== 0) throw Error(res.stderr);
      console.log("@@ram" + res.stdout.trim());
    }
    await capture("duo");
    if (shot) {
      for (const [selector, condition, name] of [
        [
          "#modes [data-act=toggleBid]",
          "!$('.moving-editor')&&!!$('.edge-bid')",
          "table",
        ],
        [".person-picker", "!!$('.picker-menu:popover-open')", "popup"],
        [
          ".picker-menu:popover-open [aria-selected=true]",
          "!$('.picker-menu:popover-open')",
          "closed",
        ],
        [
          ".top [data-act=settings]",
          "!!$('#modal.settings[open]')",
          "settings",
        ],
      ]) {
        await js(`$('${selector}').click()`);
        await until(condition);
        await capture(name);
      }
    }
    win.destroy();
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
