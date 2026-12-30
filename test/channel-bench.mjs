// Exercise the renderer and real SDK transport with synthetic local data only.
import { app } from "electron";
import { current, previous, fixtures, load } from "./versions.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";

const sandbox = mkdtempSync(join(tmpdir(), "course-channels-"));
app.setPath("userData", sandbox);
app.on("window-all-closed", () => {});
const raw = {};
async function measure(test, key, callback) {
  const samples = (raw[test] ??= { previous: [], current: [] })[key];
  for (let i = 0; i < 60; i++) {
    const start = performance.now();
    const ms = await callback(i);
    if (i >= 10)
      samples.push(typeof ms === "number" ? ms : performance.now() - start);
  }
}
async function run(key) {
  const base = key === "previous" ? previous : current;
  const [
    { startWindow },
    { Accounts },
    { Engine },
    { enableBridge },
    { connectTools },
  ] = await Promise.all(
    [
      "desktop/app.mjs",
      "desktop/accounts.mjs",
      "desktop/engine.mjs",
      "desktop/mcp-pipe.mjs",
      "mcp/tools-client.mjs",
    ].map((file) => load(base, file)),
  );
  const root = mkdtempSync(join(sandbox, "profile-")),
    profile = join(root, "FZU-CourseDesk-2");
  const { data, selection, draft, rules } = fixtures();
  await enableBridge(profile);
  const engine = new Engine();
  try {
    const account = new Accounts(profile, engine, []);
    await account.init();
    await account.lib.create(data, selection, "教务投分", rules, draft);
  } finally {
    engine.close();
  }
  const win = startWindow({
    profile,
    hidden: true,
    legacy: [],
    projectTools: true,
    updateOptions: {
      fetcher: () => {
        throw Error("offline only");
      },
    },
  });
  win.setContentSize(1426, 904);
  const wc = win.webContents;
  let client;
  try {
    for (let i = 0; i < 250; i++) {
      if (
        await wc
          .executeJavaScript(
            "!!document.querySelector('#editor [data-score=\"2\"]')",
          )
          .catch(() => false)
      )
        break;
      await pause(15);
    }
    await measure("uiScore", key, async (i) => {
      const value = 11 + (i % 10);
      return wc.executeJavaScript(`new Promise((resolve,reject)=>{
      const input=document.querySelector('#editor [data-score="2"]'), budget=document.querySelector('#budgets');
      const timer=setTimeout(()=>{mo.disconnect();reject(Error('Score timeout'))},3000);
      const mo=new MutationObserver(()=>{
        if(Number(budget.querySelector('.meter b').textContent)!==${60 + value})return;
        clearTimeout(timer);mo.disconnect();resolve(performance.now()-start);
      });
      mo.observe(budget,{childList:true,subtree:true});
      const start=performance.now();
      input.value="${value}";input.dispatchEvent(new Event('input',{bubbles:true}));
    })`);
    });
    client = await connectTools({
      env: { APPDATA: root, COURSEDESK_NO_LAUNCH: "1" },
      command: "node.exe",
    });
    const call = async (name, args = {}) => {
      const answer = await client.callTool({ name, arguments: args });
      if (answer.isError) throw Error(answer.content[0].text);
      return answer.structuredContent;
    };
    const initial = await call("get_selection");
    const scope = { accountId: initial.accountId, sheetId: initial.sheetId };
    assert.equal(initial.pools[0].used, 80);
    for (const name of [
      "get_selection",
      "list_courses",
      "listFiltered",
      "get_class_details",
    ]) {
      await measure("sdk." + name, key, async (i) => {
        await call(name === "listFiltered" ? "list_courses" : name, {
          ...scope,
          ...(name === "get_class_details"
            ? { classId: 1 }
            : name === "listFiltered"
              ? { query: "示例课程" + (i % 23) }
              : {}),
        });
      });
    }
    let revision = initial.revision;
    for (const name of ["preview_changes", "save_selection"]) {
      await measure("sdk." + name, key, async (i) => {
        const v = await call(name, {
          ...scope,
          revision,
          changes: [{ classId: 2, score: 21 + (i % 10) }],
        });
        assert.equal(v.saved, name === "save_selection");
        assert.equal(v.validDraft, true);
        revision = v.revision;
      });
    }
    assert.equal((await call("get_selection")).pools[0].used, 90);
    for (let i = 0; i < 100; i++) {
      if (
        await wc.executeJavaScript(
          "document.querySelector('#editor [data-score=\"2\"]')?.value==='30'",
        )
      )
        return;
      await pause(10);
    }
    throw Error("MCP value not reflected in UI");
  } finally {
    await client?.close();
    win.destroy();
    await pause(130);
  }
}
app
  .whenReady()
  .then(async () => {
    for (let i = 0; i < 4; i++) {
      for (const v of i % 2 ? ["current", "previous"] : ["previous", "current"])
        await run(v);
      writeFileSync(
        join(current, "artifacts/channels-240.json"),
        JSON.stringify(raw),
      );
    }
    console.log(
      Object.keys(raw).length,
      "paths,",
      raw.uiScore.current.length,
      "samples each",
    );
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
