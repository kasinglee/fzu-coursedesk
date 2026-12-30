import { app, session } from "electron";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import assert from "node:assert/strict";
import { startWindow } from "../desktop/app.mjs";
import { campus, loginContents, signIn } from "./quick-page.mjs";
const profile = await mkdtemp(join(tmpdir(), "fzu-restart-"));
app.setPath("userData", profile);
app
  .whenReady()
  .then(async () => {
    app.on("window-all-closed", () => {});
    const opt = {};
    let win;
    const art = join(import.meta.dirname, "..", "artifacts");
    await mkdir(art, { recursive: true });
    const js = (code) =>
      win.webContents.executeJavaScript(
        `(()=>{const $=s=>document.querySelector(s);${code}})()`,
      );
    const execute = (expr) => js("return " + expr);
    async function wait(expr) {
      for (let i = 0; i < 120; i++) {
        if (await execute(expr).catch(() => false)) return;
        await sleep(40);
      }
      throw Error(
        `timeout ${expr}: ${await execute("document.body.innerText.slice(-210)")}`,
      );
    }
    async function click(sel) {
      await wait(`$('${sel}')&&!$('${sel}').disabled`);
      await js(`$('${sel}').click()`);
    }
    const act = (name) => click(`[data-act="${name}"]`);
    async function open() {
      win = startWindow({
        profile,
        hidden: true,
        legacy: [],
        makePortalSession: () => {
          const local = session.fromPartition("test-" + Math.random(), {
            cache: false,
          });
          local.protocol.handle("https", (req) => campus(req, opt));
          return local;
        },
      });
      win.setContentSize(1330, 852);
      await wait("$('#account b')");
    }
    async function leave() {
      const end = once(win, "closed");
      win.close();
      await Promise.race([
        end,
        sleep(4200).then(() => {
          throw Error("close timed out");
        }),
      ]);
      await sleep(90);
    }
    async function form(manual = false) {
      await wait("$('#modal.quick[open]')");
      let page;
      for (let i = 0; i < 90; i++) {
        page = loginContents();
        if (
          page &&
          (await page
            .executeJavaScript(
              "!!document.querySelector('#loginForm label')&&!document.querySelector('#login_btn').disabled",
            )
            .catch(() => false))
        )
          break;
        await sleep(40);
      }
      assert.ok(page);
      assert.equal(
        await page.executeJavaScript(
          "!!document.querySelector('#Verifycode').offsetHeight",
        ),
        manual,
        JSON.stringify(opt),
      );
      assert.equal(
        await page.executeJavaScript(
          "document.querySelector('#Verifycode').value",
        ),
        manual ? "" : "22",
      );
      await wait(
        manual
          ? "$('#campus-frame.with-code')"
          : "$('#campus-frame:not(.with-code)')",
      );
      const bottom = await page.executeJavaScript(
        "document.querySelector('#login_btn').getBoundingClientRect().bottom",
      );
      const available = await execute("$('#campus-frame').clientHeight");
      assert.ok(
        bottom <= available,
        `button bottom ${bottom}, frame height ${available}`,
      );
      return page;
    }
    async function enter() {
      const page = await form();
      assert.equal(
        await page.executeJavaScript("typeof window.courses"),
        "undefined",
      );
      assert.equal(
        await page.executeJavaScript(
          "document.querySelector('#login_btn').textContent",
        ),
        "登录并同步选课",
      );
      assert.equal(
        await page.executeJavaScript(
          "document.querySelector('#passWord').value",
        ),
        "",
      );
      if (!opt.logins) {
        await sleep(200);
        const pic = await page.capturePage().catch(() => null);
        if (pic && !pic.isEmpty())
          await writeFile(join(art, "quick-form.png"), pic.toPNG());
      }
      assert.ok(await signIn(page));
    }
    const index = async () =>
      JSON.parse(
        await readFile(join(profile, "library", "index.json"), "utf8"),
      );
    async function stored(id) {
      const raw = await readFile(
        join(profile, "library", id, "courses_flat_selection.json"),
        "utf8",
      );
      assert.doesNotMatch(
        raw,
        /local-test-only|passwd|Verifycode|logincheck|authToken/,
      );
      return JSON.parse(raw);
    }
    try {
      await open();
      await act("history");
      await click("#modal .start-sync");
      await enter();
      await wait("$('.online')&&!$('#modal').open");
      assert.ok((await execute("$('#term').innerText")).includes("第二学期"));
      const first = (await index()).current;
      await click('.choose[data-id="2"]');
      await wait(`!$('[data-score="1"]').disabled`);
      await js(
        `const sel=$('[data-material="1"]');sel.value="自行购买";sel.dispatchEvent(new Event("change",{bubbles:true}));const input=$('[data-score="1"]');for(const v of ['1','11','19','49','79']){input.value=v;input.dispatchEvent(new Event('input',{bubbles:true}))}`,
      );
      await leave();
      const saved = await stored(first);
      assert.deepEqual(saved.selected_orders, [0, 2]);
      assert.equal(saved.draft.scores[1], "79");
      assert.equal(saved.draft.materials[1], "自行购买");
      const users = await readFile(join(profile, "profiles.json"), "utf8");
      assert.doesNotMatch(users, /local-test-only|password|passwd|Verifycode/);
      assert.equal(JSON.parse(users).items[0].number, "000000001");
      await open();
      await wait(`$('[data-score="1"]')?.value==='79'&&!$('.online')`);
      assert.equal(await execute(`$('[data-material="1"]').value`), "自行购买");
      await act("review");
      await enter();
      await wait("$('#send-bid')");
      assert.equal((await index()).entries.length, 1);
      assert.equal((await index()).current, first);
      assert.ok(await execute("$('.review').innerText.includes('79 分')"));
      await act("close");
      await act("disconnect");
      await wait("!$('.online')");
      opt.changed = true;
      await act("resume");
      await enter();
      await wait("$('.sync-notes[open]')");
      assert.equal((await index()).entries.length, 2);
      assert.equal((await stored(first)).draft.scores[1], "79");
      assert.ok(
        await execute("$('.sync-notes').innerText.includes('重新选班')"),
      );
      await act("close");
      await act("disconnect");
      await wait("!$('.online')");
      opt.failed = true;
      await act("sync");
      await enter();
      await wait("$('#quick-retry')&&!$('#quick-retry').hidden");
      assert.equal((await index()).entries.length, 2);
      assert.equal(opt.logins, 4);
      assert.match(await execute("$('#campus-frame').innerText"), /学号和密码/);
      assert.ok(!(await execute("$('#campus-frame.with-code')")));
      opt.failed = false;
      opt.preview = true;
      await act("retryQuick");
      await enter();
      await wait(
        "!$('#modal').open&&$('.bidhead')?.innerText.includes('教务预览')",
      );
      assert.equal((await index()).entries[0].source, "教务预览");
      assert.equal((await stored(first)).draft.scores[1], "79");
      assert.equal(opt.logins, 5);
      opt.images = 0;
      opt.unreadable = 2;
      await act("sync");
      await form();
      assert.equal(opt.images, 3);
      assert.equal(opt.logins, 5);
      await click("#modal footer [data-act=close]");
      await sleep(90);
      opt.images = 0;
      opt.unreadable = 3;
      await act("sync");
      const manual = await form(true);
      await sleep(400);
      assert.equal(opt.images, 3);
      assert.equal(opt.logins, 5);
      const pic = await manual.capturePage();
      if (pic && !pic.isEmpty())
        await writeFile(join(art, "quick-manual.png"), pic.toPNG());
      await manual.executeJavaScript(
        "document.querySelector('#yzm_pic').click()",
      );
      await sleep(300);
      await form(true);
      assert.equal(opt.images, 4);
      assert.equal(opt.logins, 5);
      await click("#modal footer [data-act=close]");
      await sleep(90);
      opt.offline = true;
      await act("sync");
      await wait("$('#quick-retry')&&!$('#quick-retry').hidden");
      assert.match(await execute("$('#campus-frame').innerText"), /网络/);
      assert.equal(opt.logins, 5);
      opt.offline = false;
      opt.badImage = true;
      await act("retryQuick");
      for (let n = 1; n <= 3; n++) {
        await enter();
        await sleep(220);
        const next = await form(n === 3);
        assert.equal(
          await next.executeJavaScript(
            "document.querySelector('#passWord').value",
          ),
          "",
        );
        assert.equal(opt.logins, 5 + n);
      }
      await leave();
      console.log(
        "Quick sync and restart passed: embedded sign-in, rapid close, material, latest term, preserved scores, stale class, preview, three-image fallback, manual refresh and no credential replay.",
      );
    } finally {
      if (win && !win.isDestroyed()) win.destroy();
    }
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
