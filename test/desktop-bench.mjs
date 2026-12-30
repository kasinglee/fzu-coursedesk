import electron from "electron";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { current, previous, session } from "./versions.mjs";
import { performance } from "node:perf_hooks";
const results = [],
  screens = [];
async function measure(variant, shot) {
  const x = await session(variant === "current" ? current : previous);
  x.close();
  const start = performance.now();
  const child = spawn(
    electron,
    [
      join(current, "test/desktop-probe.mjs"),
      variant,
      x.profile,
      ...(shot ? ["screens"] : []),
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"], timeout: 35000 },
  );
  const code = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  let readyMs, mem;
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith("@@ready")) readyMs = performance.now() - start;
    if (line.startsWith("@@ram")) mem = JSON.parse(line.slice(5));
    if (line.startsWith("@@image")) screens.push(JSON.parse(line.slice(7)));
  }
  if ((await code) !== 0 || !readyMs) throw Error("Probe failed");
  if (!shot) {
    if (!mem || mem.processes !== mem.sampled || mem.engines < 1)
      throw Error(JSON.stringify(mem));
    results.push({ variant, readyMs, ...mem });
  }
}
const variants = ["previous", "current"];
for (const variant of variants) await measure(variant, true);
console.log("Stable screens", JSON.stringify(screens));
await writeFile(
  join(current, "artifacts/visual-240.json"),
  JSON.stringify(screens),
);
for (let i = 0; i < Number(process.env.COURSE_APP_ROUNDS ?? 6); i++) {
  for (const v of i % 2 ? variants.slice().reverse() : variants)
    await measure(v, false);
  await writeFile(
    join(current, "artifacts/desktop-240.json"),
    JSON.stringify(results),
  );
}
console.log(results.length, "launches");
