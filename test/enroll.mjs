import { app, session } from "electron";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { fixture } from "./enroll-page.mjs";
import { Portal } from "../desktop/portal.mjs";
import { Engine } from "../desktop/engine.mjs";
import { Library } from "../desktop/library.mjs";
const profile = await mkdtemp(join(tmpdir(), "course-test-enroll-"));
app.setPath("userData", profile);
app
  .whenReady()
  .then(async () => {
    const engine = new Engine();
    const local = session.fromPartition("enrollment-test", { cache: false });
    local.protocol.handle(
      "https",
      (req) =>
        new Response(fixture(req.url), {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );
    const lib = new Library(join(profile, "library"), engine);
    await lib.init([]);
    const progress = [];
    const portal = new Portal(
      engine,
      (event) => progress.push(event),
      () => local,
    );
    portal.hidden = true;
    try {
      const user = { id: "self", number: "000000001" };
      await portal.launch(user, true);
      const main = [...portal.windows][0].webContents;
      assert.equal(
        await main.executeJavaScript(
          "document.querySelector('#UserName').readOnly",
        ),
        true,
      );
      await main.executeJavaScript("document.querySelector('button').click()");
      for (let i = 0; i < 90 && !progress.includes("editable"); i++)
        await sleep(75);
      assert.ok(
        progress.includes("editable"),
        "Automatic navigation: " + progress,
      );
      const { data, edit } = await portal.read(false);
      const { current: id } = await lib.create(
        data,
        { selected_orders: edit.selected },
        "教务投分",
        edit.rules,
        edit.draft,
      );
      portal.park(id);
      const frame = portal.link.frame;
      const check = async (selected, scores, materials = {}) => {
        await lib.change({
          id,
          selected,
          week: 1,
          draft: { scores, materials },
        });
        return lib.current.bid;
      };
      assert.equal(lib.current.catalog.rows.length, 5);
      assert.deepEqual(lib.current.plan.selected, [0]);
      assert.deepEqual(
        lib.current.bid.pools.map((p) => p.cap),
        [100, 320],
      );
      assert.equal(lib.current.bid.groups[1].issue, "必修课尚未选班");
      const bid1 = await check([1, 3], { 1: "10", 2: "101" });
      assert.equal(bid1.groups[1].issue, "请选择教材获取方式");
      assert.equal(bid1.conflicts.length, 1);
      assert.equal(
        (await check([2, 3], { 1: "1", 2: "1" })).warnings[1].other,
        3,
      );
      assert.equal((await check([2], { 1: "1" })).warnings[1], null);
      await assert.rejects(portal.review(id, "self", bid1));
      const materials = { 1: "自行购买" };
      const tooMany = await check(
        [2, 3, 4],
        { 1: "70", 2: "120", 3: "240" },
        materials,
      );
      assert.equal(tooMany.pools[1].remaining, -40);
      assert.equal(tooMany.pools[0].remaining, 30);
      const good = await check(
        [2, 3, 4],
        { 1: "70", 2: "120", 3: "200" },
        materials,
      );
      assert.deepEqual(good.errors, []);
      assert.equal(good.pools[1].remaining, 0);
      await assert.rejects(portal.review(id, "another", good));
      const timedOut = await portal.review(id, "self", good);
      portal.ticket.until = Date.now() - 1;
      await assert.rejects(portal.submit(timedOut, id, "self", good));
      const first = await portal.review(id, "self", good);
      await frame.executeJavaScript(
        "document.querySelector('[name=f2]').value='2'",
      );
      await assert.rejects(portal.submit(first, id, "self", good));
      assert.equal(
        await frame.executeJavaScript(
          'document.querySelector("#feedback").textContent',
        ),
        "",
      );
      await frame.executeJavaScript(
        "document.querySelector('[name=f2]').value=''",
      );
      const ticket = await portal.review(id, "self", good);
      const result = await portal.submit(ticket, id, "self", good);
      assert.match(result.message, /已点击/);
      await assert.rejects(portal.submit(ticket, id, "self", good));
      const feedback = JSON.parse(
        await frame.executeJavaScript(
          'document.querySelector("#feedback").textContent',
        ),
      );
      assert.equal(feedback[0], 1);
      assert.deepEqual(feedback[2], [
        "编译原理",
        "郑老师",
        "70",
        "自行购买",
        "1",
      ]);
      assert.equal(feedback[3][2], "120");
      assert.equal(feedback[4][2], "200");
      console.log(
        "Local submission OK: automatic menus, cap validation, materials, conflict, locked rows, account, stale state, no replay.",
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
