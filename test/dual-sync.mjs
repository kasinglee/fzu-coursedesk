import { app, session, webContents } from "electron";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { startWindow } from "../desktop/app.mjs";
import { campus, signIn } from "./quick-page.mjs";
import { sample } from "./fixtures.mjs";
const profile = await mkdtemp(join(tmpdir(), "fzu-two-sessions-"));
app.setPath("userData", profile);
app
  .whenReady()
  .then(async () => {
    const left = { id: "self", name: "同学甲", number: "000000001" };
    const right = {
      id: "7788bbaa-3344-4433-bbaa-4411aa88bb22",
      name: "同学乙",
      prefill: "000000002",
      number: "",
    };
    await writeFile(
      join(profile, "profiles.json"),
      JSON.stringify({ current: left.id, items: [left, right] }),
    );
    const opts = [
      { currentOverview: true },
      { failed: true },
      { changed: true },
    ];
    const sessions = [];
    let unblock,
      blocked = false;
    const barrier = new Promise((done) => {
      unblock = done;
    });
    const win = startWindow({
      profile,
      legacy: [],
      makePortalSession: () => {
        const k = sessions.length;
        const local = session.fromPartition("test-pair-" + k, { cache: false });
        sessions.push(local);
        local.protocol.handle("https", async (req) => {
          if (req.url.includes("jc_view.aspx")) {
            assert.equal(k, 0);
            blocked = true;
            await barrier;
            return new Response(sample(req.url), {
              headers: { "content-type": "text/html; charset=utf-8" },
            });
          }
          return campus(req, opts[k]);
        });
        return local;
      },
    });
    win.removeAllListeners("ready-to-show");
    win.setContentSize(1440, 908);
    const js = (code) =>
      win.webContents.executeJavaScript(
        `(()=>{const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];${code}})()`,
      );
    const wait = async (expr) => {
      for (let i = 0; i < 130; i++) {
        if (await js("return !!(" + expr + ")").catch(() => false)) return;
        await sleep(40);
      }
      throw Error(
        expr + " " + (await js("return $('#modal').innerText.slice(-200)")),
      );
    };
    async function click(sel) {
      await wait(`$('${sel}')&&!$('${sel}').disabled`);
      await js(`$('${sel}').click()`);
      await sleep(80);
    }
    const act = (k) => click(`[data-act="${k}"]`);
    const name = (i) => `[data-side="${i}"].sync-person`;
    const status = (i, key) => wait(`$('${name(i)}[data-state=${key}]')`);
    const page = async (k, number) => {
      let w;
      for (let i = 0; i < 90; i++) {
        w = webContents
          .getAllWebContents()
          .find(
            (c) =>
              c.session === sessions[k] && c.getURL().endsWith("login.htm"),
          );
        if (
          w &&
          (await w.executeJavaScript(
            "!!document.querySelector('#loginForm label') && !document.querySelector('#login_btn').disabled",
          ))
        )
          break;
        await sleep(40);
      }
      assert.ok(w);
      assert.equal(
        await w.executeJavaScript("document.querySelector('#UserName').value"),
        number,
      );
      assert.equal(
        await w.executeJavaScript(
          "document.querySelector('.math').offsetHeight",
        ),
        0,
      );
      assert.ok(
        await w.executeJavaScript(
          "document.querySelector('#login_btn').getBoundingClientRect().bottom<=innerHeight",
        ),
      );
      return w;
    };
    const shot = async (key) => {
      win.webContents.invalidate();
      await sleep(350);
      const pic = await win.capturePage();
      if (!pic.isEmpty())
        await writeFile(
          join(import.meta.dirname, "../artifacts/" + key + ".png"),
          pic.resize({ width: win.getContentSize()[0] }).toPNG(),
        );
    };
    try {
      await wait("$('#account b')");
      await act("duo");
      await wait("$('.pair-grid')");
      await act("toggleBid");
      await act("accounts");
      await act("syncBoth");
      await status(0, "login");
      await status(1, "login");
      const a = await page(0, left.number);
      const b = await page(1, right.prefill);
      assert.notEqual(a.session, b.session);
      await click(name(0) + " [data-remember]");
      assert.equal(
        await js(`return $('${name(1)} [data-remember]').checked`),
        false,
      );
      await shot("dual-login");
      await click(name(0) + " input");
      await signIn(a);
      for (let i = 0; i < 90 && !blocked; i++) await sleep(40);
      assert.equal(blocked, true);
      assert.equal(opts[0].sawCurrentOverview, true);
      await signIn(b);
      await status(1, "error");
      assert.equal(opts[1].logins, 1);
      await status(0, "running");
      await click(name(1) + " button");
      await status(1, "login");
      const again = await page(2, right.prefill);
      await signIn(again);
      await status(1, "success");
      await status(0, "running");
      await shot("dual-progress");
      assert.equal(opts[0].logins, 1);
      assert.equal(opts[2].logins, 1);
      unblock();
      await status(0, "success");
      await wait("all('.online').length===2 && all('.session-dot').length===2");
      const stored = JSON.parse(
        await readFile(join(profile, "remembered-logins.json"), "utf8"),
      );
      assert.deepEqual(Object.keys(stored), [left.id]);
      await shot("dual-ready");
      await click("#parallel-close");
      await wait("$('.twins')&&all('.bidlist').length===2");
      await click('#editor .choose[data-id="1"]');
      await click('#peer-editor .choose[data-id="2"]');
      await wait(
        "!$('#editor [data-score=\"1\"]').disabled&&!$('#peer-editor [data-score=\"1\"]').disabled",
      );
      await js(
        `for(const [key,v] of [["editor","22"],["peer-editor","47"]]){const input=$('#'+key+' [data-score="1"]');input.value=v;input.dispatchEvent(new Event("input",{bubbles:true}))}`,
      );
      await act("duoSwap");
      await wait("$('.twins.on-right')&&all('.online').length===2");
      assert.equal(
        await js(`return $('#editor [data-score="1"]').value`),
        "22",
      );
      assert.equal(
        await js(`return $('#peer-editor [data-score="1"]').value`),
        "47",
      );
      await click("#peer-account");
      await wait(
        "$('#account').innerText.includes('同学乙')&&all('.online').length===2",
      );
      assert.equal(
        await js(`return $('#editor [data-score="1"]').value`),
        "47",
      );
      assert.equal(
        await js(`return $('#peer-editor [data-score="1"]').value`),
        "22",
      );
      await shot("dual-live");
      await act("accounts");
      await wait("all('.profile-online').length===2");
      await click('[data-act="endConnection"][data-id="0"]');
      await wait(
        "all('.profile-online').length===1 && $('#editor .online') && !$('#peer-editor .online')",
      );
      assert.equal(again.isDestroyed(), false);
      const saved = JSON.parse(
        await readFile(join(profile, "profiles.json"), "utf8"),
      );
      assert.equal(saved.items[1].number, right.prefill);
      assert.ok(!JSON.stringify(saved).includes("local-test-only"));
      console.log(
        "Independent school sessions: blocked left read, isolated right retry, binding, edits, swap and disconnect passed.",
      );
    } catch (e) {
      console.error(e);
      await shot("dual-failed");
      process.exitCode = 1;
    } finally {
      unblock();
      win.destroy();
      app.exit(process.exitCode || 0);
    }
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
