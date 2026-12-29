import { app, session } from "electron";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { sample } from "./fixtures.mjs";
import { Portal } from "../desktop/portal.mjs";
import { Engine } from "../desktop/engine.mjs";
app.setPath("userData", await mkdtemp(join(tmpdir(), "course-portal-")));
app
  .whenReady()
  .then(async () => {
    const engine = new Engine();
    const local = session.fromPartition("course-test", { cache: false });
    const seen = [];
    local.protocol.handle("https", (req) => {
      seen.push(new URL(req.url).pathname);
      return new Response(sample(req.url), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    });
    local.webRequest.onBeforeRequest((d, cb) =>
      cb({ cancel: !d.url.startsWith("https://jwcjwxt2.fzu.edu.cn:") }),
    );
    const portal = new Portal(
      engine,
      () => {},
      () => local,
    );
    try {
      portal.hidden = true;
      await portal.launch();
      const result = await portal.read(true);
      assert.equal(result.failed, 0);
      assert.match(result.data.courses[1].textbook, /示范出版社/);
      assert.equal(seen.filter((p) => p.includes("jc_view")).length, 1);
      assert.doesNotMatch(JSON.stringify(result), /test-value/);
      console.log(
        "Local Electron portal fixture: nested frame, 2 classes, 4 shared/detail requests OK",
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
