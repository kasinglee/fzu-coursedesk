import { app, session, nativeImage } from "electron";
import { join } from "node:path";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { Portal } from "../desktop/portal.mjs";
import { Engine } from "../desktop/engine.mjs";

app.setPath(
  "userData",
  await mkdtemp(join(tmpdir(), "coursedesk-reader-test-")),
);
function bitmap(k) {
  const bytes = Buffer.alloc(72 * 10 * 4, 255);
  const mark = (x, y) => {
    bytes[(72 * y + x) * 4 + 2] = 0;
  };
  const one = [8, 56, 8, 8, 8, 8, 8, 8, 8, 62];
  const four = [4, 4, 12, 20, 36, 36, 63, 4, 4, 15];
  for (const [x, d] of [
    [2, one],
    [12, k === "b" ? one : four],
    [32, four],
    [42, one],
  ]) {
    d.forEach((line, y) => {
      for (let i = 0; i < 6; i++) if (line & (32 >> i)) mark(x + i, y);
    });
  }
  if (k !== "unknown")
    for (let j = 1; j < 9; j++) {
      mark(24, j);
      mark(20 + j, 4);
    }
  for (let j = 1; j < 9; j++) {
    mark(50 + j, 3);
    mark(50 + j, 6);
  }
  mark(42, 5);
  mark(19, 2);
  return nativeImage.createFromBitmap(bytes, { width: 72, height: 10 }).toPNG();
}
app
  .whenReady()
  .then(async () => {
    const local = session.fromPartition("login-fixture", { cache: false });
    const seen = [];
    local.protocol.handle("https", (req) => {
      const url = new URL(req.url);
      seen.push(url.pathname);
      if (url.pathname === "/login.htm")
        return new Response(
          '<form><input id=UserName type=text><input id=Verifycode><img id=yzm_pic src="/plus/verifycode.asp?n=a"><button type=submit>test</button></form>',
          { headers: { "content-type": "text/html" } },
        );
      if (url.pathname === "/plus/verifycode.asp")
        return new Response(bitmap(url.searchParams.get("n")), {
          headers: { "content-type": "image/png", "cache-control": "no-store" },
        });
      throw Error("unplanned request");
    });
    const engine = new Engine();
    let slow = false;
    const portal = new Portal(
      {
        async run(op, payload) {
          assert.equal(op, "readLoginImage");
          assert.deepEqual(Object.keys(payload), ["mask"]);
          if (slow) {
            await wait(270);
          }
          return engine.run(op, payload);
        },
      },
      () => {},
      () => local,
    );
    portal.hidden = true;
    try {
      await portal.launch({ number: "000000001", id: "test" }, true);
      const wc = [...portal.windows][0].webContents;
      const js = (script) =>
        wc.executeJavaScript(
          `(()=>{const i=document.getElementById("Verifycode");const p=document.getElementById("yzm_pic");${script}})()`,
          true,
        );
      async function until(cond) {
        for (let i = 0; i < 60; i++) {
          if (await js("return " + cond)) return;
          await wait(25);
        }
        throw Error("Timed out: " + cond);
      }
      const change = (k) =>
        js(
          `return new Promise(resolve=>{p.addEventListener("load",()=>resolve(true),{once:true});p.src="/plus/verifycode.asp?n=${k}"})`,
        );
      await until("i.value==='55'");
      assert.equal(await js("return typeof window.require"), "undefined");
      await change("b");
      await until("i.value==='52'");
      await change("unknown");
      await until("i.value===''&&i.placeholder.includes('手动')");
      slow = true;
      await change("a");
      slow = false;
      await change("b");
      await until("i.value==='52'");
      await wait(350);
      assert.equal(await js("return i.value"), "52");
      slow = true;
      await change("a");
      await js("i.focus();document.execCommand('insertText',false,'8')");
      await wait(380);
      assert.equal(await js("return i.value"), "8");
      slow = false;
      await wc.loadURL(wc.getURL());
      await until(
        "i.value==='55'&&document.querySelector('#UserName').readOnly",
      );
      assert.equal(portal.verified, true);
      assert.equal(seen.filter((p) => p === "/login.htm").length, 2);
      assert.equal(seen.filter((p) => p === "/plus/verifycode.asp").length, 7);
      console.log(
        "Offline login UI: initial image, refresh, unknown glyphs, late response, manual edit and reload passed.",
      );
    } finally {
      portal.cancel();
      engine.close();
    }
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
