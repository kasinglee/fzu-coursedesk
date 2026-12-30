import { app, BrowserWindow, session } from "electron";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { campus, loginContents, signIn } from "./quick-page.mjs";
import { demo } from "./demo.mjs";
import { startWindow } from "../desktop/app.mjs";
const profile = await mkdtemp(join(tmpdir(), "course-flow-"));
app.setPath("userData", profile);
app
  .whenReady()
  .then(async () => {
    const local = session.fromPartition("fake-campus", { cache: false });
    local.protocol.handle("https", (req) => campus(req));
    const win = startWindow({
      hidden: true,
      profile,
      legacy: await demo(profile),
      makePortalSession: () => local,
    });
    win.setContentSize(1360, 860);
    const js = (code) =>
      win.webContents.executeJavaScript(
        `(()=>{ const $=s=>document.querySelector(s);${code} })()`,
      );
    const wait = async (condition) => {
      for (let n = 0; n < 95; n++) {
        if (await js("return !!(" + condition + ")").catch(() => false)) return;
        await sleep(45);
      }
      throw Error(
        condition +
          " " +
          (await js("return document.body.innerText.slice(-180)")),
      );
    };
    const shot = async (key) => {
      win.webContents.invalidate();
      await sleep(170);
      const pic = await win.webContents.capturePage();
      await writeFile(
        join(import.meta.dirname, "../artifacts/" + key + ".png"),
        pic.resize({ width: win.getContentSize()[0] }).toPNG(),
      );
    };
    const click = async (sel) => {
      const locator = `$('${sel}')`;
      await wait(locator + " && !" + locator + ".disabled");
      await js(locator + ".click()");
      await sleep(70);
    };
    const act = async (k) => click('[data-act="' + k + '"]');
    const fill = async (sel, value, evt = "input") => {
      await wait(`$('${sel}')&&!$('${sel}').disabled`);
      await js(
        `$('${sel}').value='${value}';$('${sel}').dispatchEvent(new Event('${evt}',{bubbles:true}))`,
      );
      await sleep(60);
    };
    const score = (g, val) => fill('[data-score="' + g + '"]', val);
    let other;
    const login = async () => {
      for (let i = 0; i < 40; i++) {
        other = loginContents();
        if (
          other &&
          (await other.executeJavaScript(
            "!!document.querySelector('#loginForm label')&&!document.querySelector('#login_btn').disabled",
          ))
        )
          break;
        await sleep(60);
      }
      assert.equal(other.session, local);
      assert.equal(await signIn(other), true);
      await wait("$('.online')&&!$('#modal').open");
    };
    try {
      await wait("$('.slot')");
      if (!(await js("return !!$('#editor:not([hidden])')")))
        await click('[data-id="bid"]');
      await score(0, "15");
      await score(1, "30");
      await score(2, "12");
      await shot("bid");
      await act("history");
      await shot("history");
      await act("close");
      await click('#modes [data-id="duo"]');
      await wait("$('.pair-grid')&&$('.add-person')&&!$('.pair-card.half')");
      assert.ok(
        await js(
          "return new Set([...document.querySelectorAll('.pair-card')].map(el=>getComputedStyle(el).getPropertyValue('--tint'))).size>=6",
        ),
      );
      await shot("duo-start");
      await act("addAccount");
      await fill("#nickname", "测试账号");
      await fill("#student", "000000001");
      await act("saveAccount");
      await wait(
        "$('.welcome')&&$('.pair-grid')&&$('.edit-label').innerText.includes('右')",
      );
      if (!(await js("return !!$('#editor:not([hidden])')")))
        await click('[data-id="bid"]');
      await act("connect");
      await login();
      await wait(
        "$('.pair-grid')&&$('.online')&&$('.edit-label').innerText.includes('右')",
      );
      await act("single");
      await click('.choose[data-id="1"]');
      await wait(`$('[data-score="1"]').value==='1'`);
      await score(1, "80");
      assert.equal(
        await js(`return $('[data-material="1"]').value`),
        "自行购买",
      );
      assert.ok(
        await js(
          `return $('[data-material="1"]').classList.contains("uses-default")`,
        ),
      );
      await click('.fold[data-id="2"]');
      await click('.choose[data-id="3"]');
      await score(2, "220");
      await wait("$('.conflicting')");
      await click('.choose[data-id="2"]');
      await wait(
        "!$('.conflicting')&&$('.possible').innerText.includes('数据挖掘')",
      );
      await score(2, "320");
      await wait("!$('#issues').classList.contains('danger')");
      await act("review");
      await wait(
        "$('#modal .full-score')?.innerText.includes('数据挖掘（320 分）') && $('#send-bid:enabled')",
      );
      assert.doesNotMatch(await js("return $('#modal').innerText"), /确认后会在学校页面|请核对学校返回的最终提示/);
      await shot("full-score-review");
      await act("close");
      await score(2, "220");
      await click('.fold[data-id="3"]');
      await click('.choose[data-id="4"]');
      await score(3, "130");
      await wait("$('.budget.over')");
      await act("review");
      await wait("$('.issues[open]')");
      await act("close");
      await score(3, "100");
      await wait(
        "!$('.budget.over')&&!$('#issues').classList.contains('danger')",
      );
      await wait("$('#toast').hidden");
      await shot("fixture");
      await score(1, "1");
      await act("review");
      await wait("$('#modal .minimum-score')?.innerText.includes('编译原理')");
      assert.equal(await js("return !!$('#modal .full-score')"), false);
      await shot("one-point-review");
      await act("close");
      await score(1, "80");
      win.setContentSize(1000, 660);
      await sleep(200);
      assert.equal(
        await js(
          "return document.body.scrollWidth>innerWidth||$('.bidlist').scrollWidth>$('.bidlist').clientWidth+2",
        ),
        false,
      );
      await shot("bid-small");
      win.setContentSize(1360, 860);
      await click('#modes [data-id="duo"]');
      await wait(
        "$('.pair-grid')&&document.querySelectorAll('[data-duo-side]').length===2",
      );
      await wait("$('.pair-grid')&&$('.bidlist')&&$('.online')");
      await shot("planner-live");
      const currentSide = await js("return $('#peer-account').dataset.id");
      await act("accounts");
      await wait("$('#modal.accounts .profile-online')");
      await click('[data-act="editAccount"][data-id="0"]');
      await fill("#nickname", "测试账号");
      await act("saveAccount");
      await wait("$('#modal .modal-error')");
      assert.equal(other.isDestroyed(), false);
      await fill("#nickname", "同学甲");
      await act("saveAccount");
      await wait(
        "$('#modal.accounts .profile-online')&&$('#modal').innerText.includes('同学甲')",
      );
      await shot("accounts");
      await act("close");
      await wait(
        "$('.online')&&$('.pair-grid')&&$('#account').innerText.includes('测试账号')",
      );
      await click("#peer-account");
      await wait(
        "$('#account').innerText.includes('同学甲')&&!$('#editor .online')&&$('#peer-editor .online')&&!$('#modal').open",
      );
      await click("#peer-account");
      await wait(
        "$('.online')&&$('.pair-grid')&&$('#account').innerText.includes('测试账号')",
      );
      assert.equal(other.isDestroyed(), false);
      await click('.choose[data-id="1"]');
      await wait("$('.pair-card.personal-clash')&&$('.conflicting')");
      await click('.choose[data-id="2"]');
      await wait("!$('.pair-card.personal-clash')&&!$('.conflicting')");
      await act("duoSwap");
      assert.notEqual(
        await js("return $('#peer-account').dataset.id"),
        currentSide,
      );
      await click('#modes [data-act="single"]');
      await wait("$('.online')&&!$('#modal').open");
      assert.equal(await js(`return $('[data-score="1"]').value`), "80");
      assert.equal(
        await js(`return $('[data-material="1"]').value`),
        "自行购买",
      );
      assert.equal(other.isDestroyed(), false);
      await act("disconnect");
      await act("resume");
      await login();
      await act("review");
      await wait("$('#send-bid')");
      await wait("$('#toast').hidden");
      await shot("review");
      await act("submit");
      await wait(
        "$('.receipt.after-submit')&&$('.receipt').innerText.includes('与学校记录不同')",
      );
      await shot("receipt");
      await act("schoolOriginal");
      await wait(
        "$('.school-result')&&$('.school-result').innerText.includes('已点击')",
      );
      await act("close");
      await act("accounts");
      await click('[data-act="switchAccount"][data-id="0"]');
      if (!(await js("return !!$('#editor:not([hidden])')")))
        await click('[data-id="bid"]');
      assert.equal(await js(`return $('[data-score="0"]').value`), "15");
      await act("accounts");
      await click('[data-act="switchAccount"][data-id="1"]');
      if (!(await js("return !!$('#editor:not([hidden])')")))
        await click('[data-id="bid"]');
      assert.equal(await js(`return $('[data-score="1"]').value`), "80");
      assert.equal(
        await js(`return $('[data-material="1"]').value`),
        "自行购买",
      );
      assert.equal(await js(`return !!$('.online')`), false);
      console.log(
        "Electron e2e passed: accounts, live form, course choice, points, conflict, review, reconnect and mocked commit.",
      );
    } catch (e) {
      await shot("flow-failed");
      throw e;
    } finally {
      win.destroy();
    }
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
