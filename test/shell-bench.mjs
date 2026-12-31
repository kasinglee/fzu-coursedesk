// Same CDP setup for both engines, cold disposable profile, complete process tree.
import { launch, fixture, clone, dispose } from "./shell-driver.mjs";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import assert from "node:assert/strict";
function memory(pid) {
  const script = `$ErrorActionPreference="Stop"
 $all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId
 $ids=@(${pid})
 do{
   $next=@($all|Where-Object {$_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids}|Select-Object -ExpandProperty ProcessId)
   $ids+=$next
 }while($next.Count -gt 0)
 $t=Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter (($ids|ForEach-Object {"IDProcess="+$_}) -join ' OR ') -Property IDProcess,WorkingSetPrivate
 [pscustomobject]@{total=$ids.Count;sampled=@($t).Count;ram=[math]::Round(($t|Measure-Object WorkingSetPrivate -Sum).Sum/1MB,2)}|ConvertTo-Json -Compress`;
  return JSON.parse(
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", windowsHide: true, timeout: 30000 },
    ),
  );
}
const s = await fixture();
const res = [];
const median = (values) => {
  const v = values.slice().sort((a, b) => a - b);
  return +((v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2).toFixed(2);
};
async function run(kind) {
  const profile = await clone(s.profile);
  let app;
  try {
    app = await launch(kind, profile);
    const { js, until } = app;
    await until("!!document.querySelector('#editor .bidgroup')");
    const detail = await js(`(async()=>{const runs=[];for(let i=0;i<32;i++){
      const start=performance.now(),v=await courses.detail(i%22);if(!v.syllabus)throw Error("empty");
      runs.push(performance.now()-start)
    }return runs.slice(2)})()`);
    const now = performance.now();
    await js("document.querySelector('#modes [data-act=duo]').click()");
    await until(
      "!!document.querySelector('.pair-card') && !!document.querySelector('#peer-editor .bidgroup')",
    );
    const duo = performance.now() - now;
    await wait(1100);
    const mem = memory(app.pid);
    assert.ok(mem.sampled === mem.total && mem.total >= 3);
    const rec = {
      kind,
      ready: +app.ready.toFixed(2),
      detail: median(detail),
      duo: +duo.toFixed(2),
      ...mem,
    };
    console.log(rec);
    res.push(rec);
    await writeFile("artifacts/bench-250.json", JSON.stringify(res, null, 2));
  } finally {
    await app?.close();
    await dispose(profile);
  }
}
try {
  for (let n = 0; n < Number(process.env.DESK_ROUNDS || 4); n++) {
    for (let kind of n % 2 ? ["tauri", "electron"] : ["electron", "tauri"])
      await run(kind);
  }
  for (let k of ["ready", "ram", "detail", "duo"]) {
    const [e, t] = ["electron", "tauri"].map((kind) =>
      median(res.filter((r) => r.kind === kind).map((row) => row[k])),
    );
    console.log(k, e, t, ((t / e - 1) * 100).toFixed(1) + "%");
  }
} finally {
  await dispose(s.profile);
}
