import { app, session, safeStorage } from "electron";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { startWindow } from "../desktop/app.mjs";
import { Passwords } from "../desktop/passwords.mjs";
import { loginContents, campus, signIn } from "./quick-page.mjs";
const profile = await mkdtemp(join(tmpdir(), "test-coursedesk-vault-"));
app.setPath("userData", profile);
app
  .whenReady()
  .then(async () => {
    app.on("window-all-closed", () => {});
    const fixtures = {},
      posted = [];
    const mock = session.fromPartition("test-school-password", {
      cache: false,
    });
    mock.protocol.handle("https", async (req) => {
      if (req.method === "POST")
        posted.push(
          new URLSearchParams(await req.clone().text()).get("passwd"),
        );
      return campus(req, fixtures);
    });
    const expected = "local-test-only";
    const db = join(profile, "remembered-logins.json");
    const load = () => readFile(db, "utf8");
    const shots = join(import.meta.dirname, "../artifacts");
    await mkdir(shots, { recursive: true });
    let win;
    const js = (code) =>
      win.webContents.executeJavaScript(
        `(()=>{const $=s=>document.querySelector(s);return ${code}})()`,
        true,
      );
    async function wait(fn) {
      for (let i = 0; i < 160; i++) {
        if (await fn().catch(() => false)) return;
        await delay(35);
      }
      throw Error("timeout " + fn);
    }
    const until = (expr) =>
      wait(() => js(expr)).catch(() => {
        throw Error("Timeout: " + expr + " [POSTs: " + posted.length + "]");
      });
    async function click(selector) {
      await until(`$('${selector}')&&!$('${selector}').disabled`);
      await js(`$('${selector}').click()`);
      await delay(90);
    }
    async function launch() {
      win = startWindow({ profile, legacy: [], makePortalSession: () => mock });
      win.removeAllListeners("ready-to-show");
      win.setContentSize(1426, 903);
      win.setSkipTaskbar(true);
      win.setOpacity(0);
      win.showInactive();
      await until("$('#account b')!=null");
    }
    async function quick() {
      await click('.solo-toolbar [data-act="sync"]');
      await until("$('[data-remember]')&&!$('[data-remember]').disabled");
      await wait(async () =>
        loginContents()?.executeJavaScript(
          "!!document.querySelector('#loginForm label')&&!document.querySelector('#login_btn').disabled",
        ),
      );
      return loginContents();
    }
    try {
      assert.ok(await safeStorage.isAsyncEncryptionAvailable());
      await launch();
      const page = await quick();
      assert.equal(await js("$('[data-remember]').checked"), false);
      await click("[data-remember]");
      await until("!$('[data-remember]').disabled");
      await signIn(page);
      await until("$('#editor .online')&&!$('#modal').open");
      const initial = await load();
      assert.ok(!initial.includes(expected) && !initial.includes("000000001"));
      assert.equal(
        await js(
          "Object.keys(window.courses).some(n=>/decrypt|readPassword|restorePassword/.test(n))",
        ),
        false,
      );
      assert.equal(posted.length, 1);
      assert.equal(posted[0], expected);
      const vault = new Passwords(profile, safeStorage);
      await vault.init();
      assert.equal(
        await vault.restore({ id: "self", number: "000000001" }),
        expected,
      );
      await assert.rejects(vault.restore({ id: "self", number: "000000002" }));
      assert.equal(
        await vault.restore({ id: "different", number: "000000001" }),
        "",
      );
      const unavailable = new Passwords(profile, {
        isAsyncEncryptionAvailable: async () => false,
      });
      await unavailable.init();
      assert.equal(
        await unavailable.restore({ id: "self", number: "000000001" }),
        "",
      );
      assert.equal(await unavailable.seal("self", "000000001", expected), null);
      win.destroy();
      await delay(200);
      await launch();
      const reopened = await quick();
      assert.equal(await js("$('[data-remember]').checked"), true);
      const checkSaved = async (page) =>
        wait(() =>
          page.executeJavaScript(
            "document.querySelector('#passWord')?.placeholder.includes('已保存')",
          ),
        );
      await checkSaved(reopened);
      assert.equal(
        await reopened.executeJavaScript(
          "document.querySelector('#passWord').value",
        ),
        "",
      );
      assert.equal(posted.length, 1);
      reopened.focus();

      // Drive a trusted input in this isolated local fixture. Synthetic DOM .click()
      // must never cause the saved password to be inserted.
      await reopened.executeJavaScript(
        "document.querySelector('#login_btn').click()",
      );
      assert.equal(posted.length, 1);
      reopened.debugger.attach();
      await reopened.debugger.sendCommand(
        "Emulation.setFocusEmulationEnabled",
        { enabled: true },
      );
      // The login pane is attached asynchronously. Let Chromium paint its
      // hit-test regions before dispatching the pointer in this transparent window.
      await reopened.capturePage();
      const pos = await reopened.executeJavaScript(
        "(()=>{const r=document.querySelector('#login_btn').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()",
      );
      await reopened.debugger.sendCommand("Input.dispatchMouseEvent", {
        ...pos,
        type: "mouseMoved",
      });
      for (const type of ["mousePressed", "mouseReleased"])
        await reopened.debugger.sendCommand("Input.dispatchMouseEvent", {
          ...pos,
          type,
          button: "left",
          clickCount: 1,
        });
      reopened.debugger.detach();
      await delay(450);

      await until("$('#editor .online')&&!$('#modal').open");
      assert.equal(posted.length, 2);
      assert.equal(posted[1], expected);
      await click('#editor [data-act="disconnect"]');
      const again = await quick();
      await checkSaved(again);
      const previous = await load();
      fixtures.failed = true;
      await again.executeJavaScript(
        "(()=>{document.querySelector('#passWord').value='test-wrong-only';document.querySelector('#login_btn').click()})()",
      );
      await until("$('#quick-retry')&&!$('#quick-retry').hidden");
      assert.equal(await load(), previous);
      await click('#modal [data-act="close"]');
      fixtures.failed = false;
      const optOut = await quick();
      await checkSaved(optOut);
      await click("[data-remember]");
      await until(
        "!$('[data-remember]').disabled&&!$('[data-remember]').checked",
      );
      assert.deepEqual(JSON.parse(await load()), {});
      await wait(() =>
        optOut.executeJavaScript(
          "!document.querySelector('#passWord').placeholder.includes('已保存')",
        ),
      );
      await click("[data-remember]");
      await until("!$('[data-remember]').disabled");
      await signIn(optOut);
      await until("$('#editor .online')&&!$('#modal').open");
      assert.deepEqual(Object.keys(JSON.parse(await load())), ["self"]);
      await click("#account");
      await click('#modal [data-act="editAccount"]');
      await click('#modal [data-act="forgetPassword"]');
      await until("!$('[data-act=forgetPassword]')");
      assert.deepEqual(JSON.parse(await load()), {});
      assert.equal(posted.length, 4);
      console.log(
        "Password option passed: opt in, OS encryption, restart, user-click fill, no silent POST, identity mismatch, failure, no plaintext fallback, opt out and forget.",
      );
    } finally {
      if (win && !win.isDestroyed()) win.destroy();
    }
  })
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
