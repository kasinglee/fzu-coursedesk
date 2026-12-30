// Replay the same offline end-to-end scenario via both MCP SDK clients, with
// a fake HTTPS handler and isolated app profiles. Trace only synthetic data.
import { resolve, join } from "node:path";
import { readFile, writeFile, unlink, mkdir } from "node:fs/promises";
import electron from "electron";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { previous, current } from "./versions.mjs";

async function trace(root) {
  const art = join(root, "artifacts");
  await mkdir(art, { recursive: true });
  const path = join(art, "capture-commands-" + process.pid + ".mjs");
  const input = await readFile(join(current, "test/mcp.mjs"), "utf8");
  const script = input
    .replaceAll('from "./', 'from "../test/')
    .replace(
      "return client.callTool({ name, arguments: args });",
      'const res=await client.callTool({ name, arguments: args }); console.log("@@tool"+JSON.stringify({name,error:!!res.isError,reply:res.structuredContent??res.content[0].text})); return res;',
    );
  await writeFile(path, script, { flag: "wx" });
  let raw;
  try {
    raw = execFileSync(electron, [path], {
      cwd: root,
      windowsHide: true,
      timeout: 90000,
      encoding: "utf8",
      maxBuffer: 16000000,
    });
  } finally {
    await unlink(path);
  }
  const ids = new Map();
  const records = raw
    .split(/\r?\n/)
    .filter((x) => x.startsWith("@@tool"))
    .map((line) =>
      JSON.parse(line.slice(6), (k, v) => {
        if (typeof v === "string" && /^[a-f0-9-]{36}$/.test(v)) {
          if (!ids.has(v)) ids.set(v, "id" + ids.size);
          return ids.get(v);
        }
        if (k === "revision" && typeof v === "string") return "<revision>";
        if (typeof v === "number" && v > 1e12) return "<clock>";
        return v;
      }),
    );
  assert.equal(new Set(records.map((r) => r.name)).size, 19);
  return records;
}
const before = await trace(previous),
  after = await trace(current);
assert.equal(before.length, after.length);
for (let i = 0; i < before.length; i++)
  assert.deepEqual(
    after[i],
    before[i],
    "Mismatch at call " + i + " " + before[i].name,
  );
const result = {
  tools: 19,
  calls: before.length,
  errorsTested: before.filter((o) => o.error).length,
  unexplainedDifferences: 0,
};
await writeFile(
  resolve(current, "artifacts/mcp-differential.json"),
  JSON.stringify(result),
);
console.log(result);
