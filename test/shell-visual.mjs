import { fixture, clone, dispose, launch } from "./shell-driver.mjs";
import { PNG } from "pngjs";
import { writeFile, readFile, mkdir, unlink } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const out = process.env.DESK_SW
  ? "artifacts/software-250"
  : "artifacts/visual-250";
await mkdir(out, { recursive: true });
const matrix = [
  [1426, 904, 1],
  [1000, 660, 1.25],
  [1426, 904, 1.5],
  [1280, 800, 1.75],
  [1650, 1010, 1],
];
if (process.env.DESK_SW)
  process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--disable-gpu";
const s = await fixture();
const reports = [],
  motions = {};
const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
async function run(kind) {
  const p = await clone(s.profile);
  let app;
  try {
    app = await launch(kind, p);
    const { js, cdp, until } = app;
    console.log(
      kind,
      await js(
        "[navigator.userAgent,devicePixelRatio,getComputedStyle(document.querySelector('button')).borderWidth]",
      ),
    );
    await js(`window.q=s=>document.querySelector(s);document.querySelectorAll('[data-version]').forEach(el=>el.textContent='2.4.0');
   window.framesChecked=[];window.realTransition=document.startViewTransition?.bind(document);
   if(realTransition) document.startViewTransition=(f)=>{
      const t=realTransition(f);t.ready.then(()=>{
        const group=document.getAnimations().filter(a=>/^slide-(left|right)-panel$/.test(a.animationName));
        framesChecked.push(group.map(a=>[a.animationName,a.effect.getTiming().duration,a.effect.getTiming().easing,a.effect.getTiming().direction,a.effect.getKeyframes().map(k=>[k.offset,k.opacity,k.transform,k.easing])]).sort())
      }).catch(()=>{});return t
   };true`);
    const click = async (sel, condition) => {
      await until(`!!q('${sel}') && !q('${sel}').disabled`);
      await js(`q('${sel}').click()`);
      if (condition) await until(condition);
    };
    const capture = async (name) => {
      await js(
        `document.fonts.ready.then(()=>{if(q('#update-hint'))q('#update-hint').textContent='v2.4.0'; return true})`,
      );
      await until("!q('.moving-editor')");
      await wait(name === "menu" ? 1250 : 580);
      if (process.env.DESK_SW) {
        // Flush the compositor after resizing before the software reference capture.
        await cdp("Page.captureScreenshot", {
          format: "png",
          fromSurface: true,
          captureBeyondViewport: false,
        });
        await wait(130);
      }
      const state = await js(`(()=>{
       const geom=[...document.querySelectorAll("body *:not(svg *)")].filter(e=>e.getClientRects().length).map(e=>{
          const r=e.getBoundingClientRect(),c=getComputedStyle(e)
          return [e.localName,e.id,e.className?.baseVal??e.className, ...[r.x,r.y,r.width,r.height].map(n=>Math.round(n*64)/64),c.color,c.backgroundColor,c.fontFamily,c.fontSize,c.borderRadius,c.fontWeight,c.lineHeight]
       })
       return {geom,text:document.body.innerText,fields:[...document.querySelectorAll("input")].map(e=>[e.value,e.checked,e.disabled]),viewport:[innerWidth,innerHeight,+devicePixelRatio.toFixed(4)]}
     })()`);
      const key = state.viewport.join("-") + "-" + name;
      const { data } = await cdp("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: false,
      });
      const bytes = Buffer.from(data, "base64");
      await writeFile(out + "/" + kind + "-" + key + ".png", bytes);
      const file = out + "/ref-" + key + ".json";
      if (kind === "electron") {
        await writeFile(file, JSON.stringify(state));
        return;
      }
      const ref = JSON.parse(await readFile(file));
      const a = PNG.sync.read(
          await readFile(out + "/electron-" + key + ".png"),
        ),
        b = PNG.sync.read(bytes);
      assert.equal(a.width, b.width);
      assert.equal(a.height, b.height);
      assert.equal(a.width, Math.round(state.viewport[0] * state.viewport[2]));
      assert.equal(a.height, Math.round(state.viewport[1] * state.viewport[2]));
      let diff = 0,
        large = 0,
        sum = 0;
      const delta = new PNG({ width: a.width, height: a.height });
      for (let i = 0; i < a.data.length; i += 4) {
        let d = Math.max(
          ...[0, 1, 2, 3].map((k) => Math.abs(a.data[i + k] - b.data[i + k])),
        );
        if (d) {
          diff++;
          sum += d;
          if (d > 12) large++;
        }
        delta.data[i] = Math.min(255, d * 4);
        delta.data[i + 3] = 255;
      }
      const g =
        state.geom.filter((e, i) => hash(e) !== hash(ref.geom[i])).length +
        Math.max(0, ref.geom.length - state.geom.length);
      const row = {
        key,
        width: a.width,
        height: a.height,
        nodes: state.geom.length,
        layoutDiff: g,
        text: ref.text === state.text,
        inputs: hash(ref.fields) === hash(state.fields),
        diff,
        large,
        percent: (large * 100) / a.width / a.height,
        mean: sum / a.width / a.height,
      };
      reports.push(row);
      if (diff)
        await writeFile(out + "/diff-" + key + ".png", PNG.sync.write(delta));
      else await unlink(out + "/diff-" + key + ".png").catch(() => {});
      if (g || !row.text || !row.inputs)
        await writeFile(out + "/test-" + key + ".json", JSON.stringify(state));
      else await unlink(out + "/test-" + key + ".json").catch(() => {});
      console.log(key, g, diff, row.percent.toFixed(4), row.text, row.inputs);
    };
    const sizes = process.env.SCREEN_LIMIT
      ? matrix.slice(0, +process.env.SCREEN_LIMIT)
      : matrix;
    const screens = async (name) => {
      for (const [width, height, deviceScaleFactor] of sizes) {
        await cdp("Emulation.setDeviceMetricsOverride", {
          width,
          height,
          deviceScaleFactor,
          mobile: false,
        });
        await capture(name);
      }
    };
    await until("!!q('#editor .bidgroup')");
    await screens("single");
    await click("#views [data-id=courses]", "!!q('#content tr')");
    await capture("courses");
    await click("#views [data-id=books]", "!!q('#content .books')");
    await capture("books");
    await click("#views [data-id=board]", "!!q('.slot')");
    await click(".slot[data-act=detail]", "q('#modal').open");
    await capture("detail");
    await click("#modal [data-act=close]", "!q('#modal').open");
    await until("!q('.moving-editor')");
    await click(
      "#modes [data-act=toggleBid]",
      "!!q('.edge-bid')&&!q('.moving-editor')",
    );
    await capture("solo-table");
    await click(
      "#modes [data-act=toggleBid]",
      "!!q('#editor .bidgroup')&&!q('.moving-editor')",
    );
    await click(
      "#modes [data-act=duo]",
      "!!q('.twins .pair-card') && !!q('#peer-editor .bidgroup')",
    );
    await until("framesChecked.length===3 && !q('.moving-editor')");
    await screens("duo");
    await click(
      "#modes [data-act=toggleBid]",
      "!!q('.edge-bid')&&!q('.moving-editor')",
    );
    await screens("table");
    await click(".person-picker", "!!q('.picker-menu:popover-open')");
    await until("!!q('.picker-menu:popover-open .highlight')");
    await capture("menu");
    await click(
      ".picker-menu:popover-open [aria-selected=true]",
      "!q('.picker-menu:popover-open')",
    );
    await click(
      ".top [data-act=settings]",
      "!!q('#modal.settings[open]') && !!q('#update-hint')?.textContent",
    );
    await capture("settings");
    await click(
      "#theme [data-id=light]",
      "document.documentElement.dataset.theme==='light'",
    );
    await click("#rail-layout [data-id=mirror]");
    await capture("light-settings");
    await click("#modal [data-act=close]", "!q('#modal').open");
    await click(
      "#modes [data-act=toggleBid]",
      "!!q('#peer-editor .bidgroup')&&!q('.moving-editor')",
    );
    await until("framesChecked.length>=5 && !q('.moving-editor')");
    await screens("mirror-light");
    await click(".top [data-act=accounts]", "q('#modal').open");
    await capture("accounts");
    motions[kind] = await js("framesChecked");
    assert.deepEqual(app.errors, []);
  } finally {
    await app?.close();
    await dispose(p);
  }
}
try {
  await run("electron");
  await run("tauri");
} finally {
  await writeFile(
    out + "/report.json",
    JSON.stringify({ reports, motions }, null, 2),
  );
  await dispose(s.profile);
}
assert.ok(
  reports.length > 0 &&
    reports.every((x) => x.text && x.inputs && x.layoutDiff === 0),
  "DOM mismatch. Inspect report and diff images",
);
assert.ok(
  motions.electron?.length === 5 && motions.electron.flat().length >= 6,
);
assert.deepEqual(motions.tauri, motions.electron);
assert.ok(
  reports.every((x) => x.diff === 0),
  "Strict screenshot diff failed. Inspect report and diff images",
);
