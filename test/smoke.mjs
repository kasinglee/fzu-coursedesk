import { app } from "electron";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { demo } from "./demo.mjs";
import { startWindow } from "../desktop/app.mjs";
const root = join(import.meta.dirname, "..");
const art = join(root, "artifacts");
await mkdir(art, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), "course-ui-"));
const legacy = await demo(profile);
app.setPath("userData", profile);
app
  .whenReady()
  .then(async () => {
    app.on("window-all-closed", () => {});
    let win;
    const errors = [];
    function launch(args = {}) {
      win = startWindow({ profile, legacy, hidden: true, ...args });
      win.webContents.on("console-message", (_, details) => {
        if (details.level === "error") {
          console.error(details.message);
          errors.push(details.message);
        }
      });
      win.webContents.on("render-process-gone", (_, d) => console.error(d));
    }
    const js = (code) =>
      win.webContents.executeJavaScript(
        "(()=>{const $=s=>document.querySelector(s);" + code + "})()",
        true,
      );
    async function wait(cond) {
      for (let i = 0; i < 120; i++) {
        if (await js("return !!(" + cond + ")").catch(() => false)) return;
        await sleep(60);
      }
      throw Error(
        "Timeout: " +
          cond +
          " / " +
          (await js("return document.body.innerText.slice(-300)")),
      );
    }
    const click = async (selector) => {
      await wait(`$('${selector}')`);
      await js(`$('${selector}').click()`);
      await sleep(65);
    };
    async function shot(name) {
      win.webContents.invalidate();
      await sleep(250);
      const img = await win.webContents.capturePage();
      const size = img.getSize();
      await writeFile(
        join(art, name + ".png"),
        img.resize({ width: win.getContentSize()[0] }).toPNG(),
      );
      console.log(
        name,
        size,
        await js(
          `return {cut:[...document.querySelectorAll('.slot')].filter(e=>e.scrollHeight>e.clientHeight+1||e.scrollWidth>e.clientWidth+1).length,overflow:document.body.scrollWidth>innerWidth}`,
        ),
      );
    }
    async function main() {
      launch();
      await wait("$('.slot')");
      win.setContentSize(1420, 890);
      await shot("board");
      const stats = await js(
        `return [$('#bottom').textContent,$('#term').textContent,document.querySelectorAll('.slot').length]`,
      );
      console.log(stats);
      assert.match(stats[0], /44 学分/);
      assert.equal(stats[2], 22);
      await click('[aria-label="下一周"]');
      await wait("$('.week.now').dataset.id==='2'");
      await click('.slot[data-id="17"]');
      await wait("$('#modal.detail[open]')");
      await shot("detail");
      await click('[data-id="textbook"]');
      await wait("$('.isbn')");
      await click('[data-id="syllabus"]');
      await wait("$('.doc') && !$('.doc').textContent.startsWith('正在')");
      await click('[data-id="plan"]');
      await wait("$('.doc') && !$('.doc').textContent.startsWith('正在')");
      await click('[data-id="overview"]');
      await click('.option[data-id="18"]');
      await click('[data-act="compare"]');
      await wait("$('.slot.overlap')");
      await click("#status");
      await wait("$('.conflicts .row-link')");
      await shot("conflicts");
      await click('[data-act="close"]');
      await click(".slot.overlap");
      await click('.row-link[data-id="18"]');
      await click('#modal [data-act="pick"]');
      await wait("!$('.slot.overlap')");
      await click('[data-id="books"]');
      await wait("$('.books .book')");
      assert.equal(
        await js("return document.querySelectorAll('.book').length"),
        4,
      );
      await shot("books");
      await click('[data-id="courses"]');
      await js(
        "$('#search').value='示例甲';$('#search').dispatchEvent(new Event('input'))",
      );
      assert.equal(
        await js("return document.querySelectorAll('tbody tr').length"),
        1,
      );
      await js(
        "$('#search').value='';$('#search').dispatchEvent(new Event('input'))",
      );
      await shot("courses");
      await click('tr[data-id="18"] button.pick');
      await wait(
        `$('tr[data-id="18"] .added') && !$('tr[data-id="17"] .added')`,
      );
      await click('[data-id="board"]');
      await click('[data-act="settings"]');
      await click('[data-act="updates"]');
      await wait("$('#auto-check')");
      assert.equal(await js("return $('#auto-check').checked"), false);
      await shot("update-settings");
      await click("#auto-check");
      await wait("$('#auto-check').checked");
      await click("#auto-check");
      await wait("!$('#auto-check').checked");
      await click('#modal [data-act="settings"]');
      await js(
        "$('#theme').value='light';$('#theme').dispatchEvent(new Event('change',{bubbles:true}))",
      );
      await click('[data-act="close"]');
      win.setContentSize(1000, 630);
      await wait("document.documentElement.dataset.theme==='light'");
      await shot("small");
      await click('[data-act="history"]');
      await wait("$('#modal [data-act=sync]')");
      await click('[data-act="close"]');
      await click('[data-act="export"]');
      await click('[data-act="formats"]');
      assert.equal(
        await js(
          `return document.querySelectorAll('input[name="format"]:checked').length`,
        ),
        6,
      );
      await click('[data-act="close"]');
      await click('input[data-group="1"]');
      await wait("!$('input[data-group=\"1\"]')?.checked");
      win.destroy();
      await sleep(180);
      launch();
      await wait("$('.slot')");
      await wait(
        "$('.week.now').dataset.id==='2' && $('.slot[data-id=\"18\"]') && !$('input[data-group=\"1\"]').checked",
      );
      await click('[data-act="history"]');
      await wait("$('.option.active')");
      await click('[data-act="close"]');
      await click('[data-act="all"]');
      await wait("$('#bottom').textContent.includes('清空')");
      await click('[data-act="all"]');
      await click('[data-act="clear"]');
      await wait("!$('.slot')");
      assert.deepEqual(errors, []);
      console.log("Smoke checks passed");
    }
    try {
      await main();
      app.exit(0);
    } catch (e) {
      console.error(e);
      if (win && !win.isDestroyed()) await shot("failed").catch(() => {});
      app.exit(1);
    }
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
