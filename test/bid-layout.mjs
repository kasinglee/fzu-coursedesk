import { app } from "electron";
import { join } from "node:path";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { Accounts } from "../desktop/accounts.mjs";
import { Engine } from "../desktop/engine.mjs";
import { startWindow } from "../desktop/app.mjs";

const profile = await mkdtemp(join(tmpdir(), "fzu-bid-layout-"));
app.setPath("userData", profile);
const folder = join(import.meta.dirname, "../artifacts");
const data = [
  ["编译原理", "学科必修", "何老师", 2, 1],
  ["编译原理", "学科必修", "林老师", 4, 3],
  ["编译原理", "学科必修", "柯老师", 2, 5],
  ["计算机系统结构", "学科必修", "罗老师", 2, 3],
  ["计算机系统结构", "学科必修", "邵老师", 4, 1],
  ["编译系统设计实践", "实践必修", "林老师", 5, 5],
  [
    "形势与政策（六）",
    "通识必修",
    "陈老师，王老师，赵老师，李老师，刘老师",
    1,
    3,
  ],
  ["大学生就业与创业指导", "通识必修", "林老师", 3, 1],
  ["网络信息安全", "专业方向（限选）1", "马老师", 3, 5],
  ["嵌入式系统与单片机", "创新创业与素质拓展", "李老师", 1, 1],
  ["数据库系统原理", "专业选修", "杨老师", 5, 1],
  ["数据挖掘与智能信息处理实验", "专业方向（限选）2", "许老师", 4, 7],
];
const courses = data.map(
  ([course_name, course_type, teacher, day, start], i) => ({
    course_name,
    course_type,
    teacher,
    kcdm: "demo-" + course_name,
    credit: i === 6 ? "0.25" : "2.5",
    max_students: "85",
    time_info: `01-17 星期${day}:${start}-${start + 1}节 旗山东3-${301 + i}`,
  }),
);
app
  .whenReady()
  .then(async () => {
    await mkdir(folder, { recursive: true });
    const engine = new Engine(),
      accounts = new Accounts(profile, engine, []);
    await accounts.init();
    await accounts.save({ id: "self", name: "同学甲" });
    const books = ["委托教材供应商统一购买", "自行购买", "从其他渠道获取教材"];
    const create = async (selected) =>
      accounts.lib.create(
        { courses, term: "2026–2027 学年 · 第二学期" },
        { selected_orders: selected, current_week: 6 },
        "教务投分",
        {
          live: true,
          caps: [100, 320],
          totals: [100, 320],
          locked: [8],
          materials: { 0: books, 1: books },
        },
        {
          scores: {
            0: "25",
            1: "20",
            2: "15",
            3: "20",
            4: "20",
            6: "160",
            7: "80",
            8: "80",
          },
          materials: {},
        },
        { refreshed: Date.now() },
      );
    await create([0, 3, 5, 6, 7, 8, 9, 10, 11]);
    await accounts.save({ name: "同学乙" });
    await create([1, 3, 5, 6, 7, 8, 9, 10, 11]);
    await accounts.save({ name: "空白账号" });
    const empty = accounts.current;
    await accounts.activate("self");
    engine.close();
    const win = startWindow({ profile, hidden: true, legacy: [] });
    win.setContentSize(1426, 903);
    const wc = win.webContents;
    const js = (src) =>
      wc.executeJavaScript(
        `(()=>{const $=sel=>document.querySelector(sel),all=sel=>[...document.querySelectorAll(sel)];${src}})()`,
      );
    async function wait(expr) {
      for (let i = 0; i < 150; i++) {
        if (await js("return !!(" + expr + ")").catch(() => false)) return;
        await sleep(30);
      }
      throw Error("Timed out " + expr);
    }
    async function click(sel) {
      await wait(`$('${sel}')&&!$('${sel}').disabled`);
      await js(`$('${sel}').click()`);
      await sleep(70);
    }
    async function shot(key) {
      wc.invalidate();
      await sleep(220);
      const image = await wc.capturePage();
      await writeFile(
        join(folder, key + ".png"),
        image.resize({ width: win.getContentSize()[0] }).toPNG(),
      );
    }
    async function mouse(sel, click = true) {
      const pt = await js(
        `const r=$('${sel}').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`,
      );
      wc.sendInputEvent({ type: "mouseMove", ...pt });
      if (click) {
        for (const type of ["mouseDown", "mouseUp"])
          wc.sendInputEvent({ type, ...pt, button: "left", clickCount: 1 });
      }
      await sleep(110);
    }
    async function menu(sel, shotName) {
      await click(sel);
      await wait("$('.picker-menu:popover-open')");
      if (shotName) await shot(shotName);
      const ok =
        await js(`const field=$('${sel}'), menu=field.popoverTargetElement;
        const r=menu.getBoundingClientRect(), b=field.getBoundingClientRect();
        return field.ariaExpanded==="true" && r.bottom<=innerHeight && r.right<=innerWidth && r.x>=0 && r.y>=0 &&
        (r.top>b.bottom || r.bottom<b.top) && parseFloat(getComputedStyle(menu).borderRadius)>=12 &&
        menu.contains(document.elementFromPoint(r.left+16,r.top+18)) && menu.querySelectorAll('[aria-selected=true]').length===1`);
      assert.ok(ok, "Picker clipped or misplaced " + sel);
    }
    async function hoverEdge(side) {
      const selector = `.edge-bid[data-id="${side}"]`;
      const measure = () =>
        js(
          `const b=$('${selector}').getBoundingClientRect(),grid=$('.timetable').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,grid:[grid.x,grid.width]}`,
        );
      const start = await measure();
      assert.ok(start.h <= 52 && start.w <= 25);
      wc.sendInputEvent({
        type: "mouseMove",
        x: Math.round(start.x + start.w / 2),
        y: Math.round(start.y + start.h / 2),
      });
      await sleep(350);
      await shot("handle-" + side);
      const end = await measure();
      assert.equal(end.w > 150, true);
      assert.ok(
        side === 0 ? start.x === end.x : start.x + start.w === end.x + end.w,
      );
      assert.deepEqual(start.grid, end.grid);
      assert.ok(
        await js(
          `return $('${selector} .edge-copy').innerText.includes("本周")`,
        ),
      );
      wc.sendInputEvent({ type: "mouseMove", x: 400, y: 20 });
      await sleep(320);
      assert.equal((await measure()).w, start.w);
    }
    async function check() {
      const issues = await js(`
      const problems=[];
      const rect=el=>el.getBoundingClientRect(),cx=el=>rect(el).x+rect(el).width/2,cy=el=>rect(el).y+rect(el).height/2;
      for(const side of all('aside[data-side]')){
        const right=document.documentElement.dataset.railLayout==="mirror" && side.dataset.side==="right";
        for(const row of side.querySelectorAll('.bidrow')){
          const select=row.querySelector('.course-toggle'),title=row.querySelector('.fold'),score=row.querySelector('.points');
          if((cx(select)>cx(title))!==right||(cx(score)<cx(title))!==right)problems.push('order');
          if(Math.max(Math.abs(cy(select)-cy(title)),Math.abs(cy(score)-cy(title)))>1.1)problems.push('centering');
          if(parseInt(getComputedStyle(select).borderRadius)<9)problems.push('toggle');
          if(getComputedStyle(title).backgroundColor!=='rgba(0, 0, 0, 0)')problems.push('hover');
        }
        for(const card of side.querySelectorAll('.bidgroup')){
          if(Math.abs(rect(card).right-rect(side.querySelector('.search')).right)>1.1)problems.push("right edge");
        }
      }
      for (const dest of all('.switch-sheet,.floating-stats')) {
        const pill=rect(dest), table=rect($('.timetable'));
        if(pill.left<table.left || pill.right>table.right || pill.bottom>table.bottom || pill.top<table.top) problems.push('outside table');
        if(all('.last-period').some(el=>rect(el).bottom>pill.top && rect(el).right>pill.left && rect(el).left<pill.right))problems.push('overlap');
      }
      for(const el of all('.issues-button')) {
        const css=getComputedStyle(el);
        if(css.paddingLeft!==css.paddingRight || parseFloat(css.paddingLeft)<6)problems.push('issues padding');
      }
      if(all(".week").length!==17)problems.push("week count");
      if(all(".person-picker .picker-value").some(el=>el.scrollWidth>el.clientWidth+1))problems.push("short name cut");
      if($('.timetable').scrollWidth>$('.timetable').clientWidth+1)problems.push("weekend clipped");
      if(all(".weekday").some(w=>rect(w).right>rect($('.timetable')).right+1))problems.push("day cropped");
      for(const el of all('.bidlist,.bidgroup,.course-caption,.course-caption .subject-tag,.fold b,.course-status,.teacher,.choose,.bidtools,.budget,.bidfoot,.bars,.duo-toolbar,.top,#statusline,.floating-stats,.switch-sheet')){
        if(el.clientWidth&&el.scrollWidth>el.clientWidth+2)problems.push(el.className+':'+el.scrollWidth+'/'+el.clientWidth);
      }
      if(all('.week').some(w=>rect(w).right>rect($('.bars')).right+1))problems.push("weeks clipped");
      return [...new Set(problems)];`);
      assert.deepEqual(issues, []);
    }
    try {
      await wait("$('#editor .bidgroup')");
      await wait("$('.planning.is-editing') && !$('.twins')");
      await shot("single-editor");
      await menu("[data-single-account]");
      await click('.picker-menu:popover-open [aria-selected="true"]');
      assert.equal(
        await js(`return $("#editor .uses-default").value`),
        "自行购买",
      );
      await menu("#editor [data-material]", "book-options");
      await mouse(".picker-menu:popover-open [role=option]:first-child");
      await wait("$('#editor .issue').textContent.includes('教材')");
      assert.ok(
        await js(
          `const x=elem=>elem.getBoundingClientRect().x;return Math.abs(x($('#editor .issue'))-x($('#editor .course-toggle')))<1`,
        ),
      );
      await mouse("#issues", false);
      await shot("hint-hover");
      await menu("#editor [data-material]");
      await js(
        `const field=$('#editor [data-material]');field.focus();for (const key of ['End','Enter'])field.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));`,
      );
      await wait(
        "!$('.picker-menu:popover-open') && $('#editor [data-material]').value==='从其他渠道获取教材' && !$('#editor .issue').textContent",
      );
      await menu("#editor [data-material]");
      await click('.picker-menu:popover-open [data-value="自行购买"]');
      await click('.top [data-act="export"]');
      await menu("#scope", "export-options");
      await click('.picker-menu:popover-open [data-value="chosen"]');
      assert.equal(await js("return $('#scope').value"), "chosen");
      await click("#modal [data-act=close]");
      await click('#views [data-id="courses"]');
      await menu("#type", "type-options");
      await click('.picker-menu:popover-open [data-value="学科必修"]');
      await wait("$('#type').value==='学科必修'&&all('tbody tr').length===5");
      await click('#views [data-id="board"]');
      await click("#modes [data-act=toggleBid]");
      await wait("!$('.moving-editor') && !$('.is-editing')");
      await shot("single-floating");
      await click(".edge-bid");
      await wait("!$('.moving-editor') && $('.planning.is-editing')");
      const modeX = () => js("return $('#modes').getBoundingClientRect().left");
      const singleX = await modeX();
      const fades = () =>
        js(
          `const el=$('#editor .bid-viewport');return ['::before','::after'].map(p=>Number(getComputedStyle(el,p).opacity))`,
        );
      assert.deepEqual(await fades(), [0, 1]);
      for (const [pos, expected] of [
        [100, [1, 1]],
        [1e5, [1, 0]],
        [0, [0, 1]],
      ]) {
        await js("$('#editor .bidlist').scrollTop=" + pos);
        await sleep(150);
        assert.deepEqual(await fades(), expected);
      }
      async function checkPreview(selector, picked = true, count = 1) {
        await mouse(selector, false);
        await wait(
          "$('.time-hint') && $('.time-marker') && $('.period.time-axis') && $('.weekday.time-axis')",
        );
        assert.match(
          await js("return $('.time-hint').textContent"),
          /\d{2}:\d{2}/,
        );
        assert.equal(await js("return all('.time-marker').length"), count);
        assert.equal(await js("return !!$('.picked-time')"), picked);
        if (selector.includes(".choice"))
          await shot(picked ? "hover-selected" : "hover-preview");
        await mouse("#modes", false);
        await wait(
          "!$('.time-hint') && !$('.time-marker') && !$('.time-axis')",
        );
      }
      await checkPreview(".grid .slot");
      await checkPreview("#editor .bidrow");
      await click("#modes [data-act=duo]");
      await wait("$('.twins')&&all('.bidlist').length===2");
      assert.ok(
        Math.abs((await modeX()) - singleX) < 1,
        [singleX, await modeX()].join(","),
      );
      await wait("!$('.moving-editor') && !$('.moving-view')");
      await sleep(400);
      assert.ok(await js(`return all('.bid-viewport').every(view =>
        Math.abs(view.getBoundingClientRect().bottom - view.nextElementSibling.getBoundingClientRect().top) < 1 &&
        parseFloat(getComputedStyle(view, '::after').height) <= 22)`));
      await checkPreview(".grid .pair-card");
      await checkPreview("#peer-editor .bidrow");
      const syncClick = key => click(`[data-sync="${key}"]`);
      const chosenClass = (rail,id) => wait(`$('#${rail} .choice.picked [data-id="${id}"]')`);
      await click("[data-act=courseSync]");
      await syncClick("all");
      await syncClick("必修/学科必修");
      await syncClick("back");
      await shot("course-copy");
      await syncClick("apply");
      await chosenClass("editor",1);
      await click("[data-act=courseSync]");
      await syncClick("live");
      await syncClick("apply");
      await wait("$('.course-sync.linked')");
      await click('#editor .choice [data-id="0"]');
      await chosenClass("peer-editor",0);
      await click("#editor .bidgroup .course-toggle");
      await wait("!$('#peer-editor .bidgroup').classList.contains('selected')");
      await click('#editor .choice [data-id="0"]');
      await chosenClass("peer-editor",0);
      await click("[data-act=courseSync]");
      await syncClick("stop");
      await wait("!$('.course-sync.linked')");
      await click('#peer-editor .choice [data-id="1"]');
      await chosenClass("peer-editor",1);
      await chosenClass("editor",0);
      await checkPreview("#editor .choice.picked");
      await checkPreview("#editor .choice:not(.picked)", false);
      await click("#editor .bidgroup .course-toggle");
      await wait("!$('#editor .bidgroup').classList.contains('selected')");
      await checkPreview("#editor .bidrow", false, 3);
      await click("#editor .bidgroup [data-act=choose]");
      await wait("$('#editor .bidgroup').classList.contains('selected')");
      await checkPreview("#editor .bidrow");
      await check();
      await click("#modes [data-act=toggleBid]");
      await wait("!$('.moving-editor')&&!$('.twins')");
      await wait("all('.edge-bid').length===2");
      await shot("duo-floating");
      assert.ok(
        await js(
          "return !$('.timetable.dock-space') && !$('#statusline')",
        ),
      );
      await hoverEdge(0);
      await hoverEdge(1);
      await menu("[data-duo-side]", "duo-picker");
      await click('.picker-menu:popover-open [aria-selected="true"]');
      await mouse('.edge-bid[data-id="1"]');
      await wait("!$('.moving-editor')&&$('.twins')");
      await wait('all(".bidgroup.expanded").length===2');
      await shot("parallel-open");
      assert.equal(
        await js("return document.documentElement.dataset.railLayout"),
        "standard",
      );
      assert.ok(
        await js(
          "return all('.bidhead').every(el=>el.offsetHeight<32&&el.scrollWidth<=el.clientWidth+1)",
        ),
      );
      await click('.top [data-act="settings"]');
      await click('#rail-layout [data-id="mirror"]');
      await wait(
        'document.documentElement.dataset.railLayout==="mirror"&&localStorage.getItem("rail-layout")==="mirror"',
      );
      assert.equal(await js("return $('#material-default').value"), "自行购买");
      await menu("#material-default", "default-books");
      await click(
        '.picker-menu:popover-open [data-value="从其他渠道获取教材"]',
      );
      await wait(
        "!$('#material-default').disabled && $('#peer-editor .uses-default')?.value==='从其他渠道获取教材'",
      );
      assert.equal(
        await js("return $('#editor [data-material]').value"),
        "自行购买",
      );
      await menu("#material-default");
      await click('.picker-menu:popover-open [data-value=""]');
      await wait(
        "!$('#material-default').disabled && $('#peer-editor .issue').textContent.includes('教材')",
      );
      await menu("#material-default");
      await click('.picker-menu:popover-open [data-value="自行购买"]');
      await wait(
        "!$('#material-default').disabled && $('#peer-editor .uses-default')?.value==='自行购买'",
      );
      await click('#theme [data-id="light"]');
      await wait('document.documentElement.dataset.theme==="light"');
      await shot("theme-choices");
      await click('#theme [data-id="system"]');
      await wait("localStorage.getItem('theme')==='system'");
      await click('#theme [data-id="dark"]');
      await click('#modal [data-act="close"]');
      await wait('document.documentElement.dataset.theme==="dark"');
      await shot("mirror-open");
      for (const root of ["editor", "peer-editor"]) {
        await click(`#${root} .fold[data-id="0"]`);
        await wait(`!$('#${root} .bidgroup[data-g="0"] .choices')`);
      }
      await check();
      await shot("mirror-cards");
      await menu("#editor [data-material]");
      await click('.picker-menu:popover-open [data-value="@default"]');
      await wait("$('#editor .uses-default')?.value==='自行购买'");
      await menu("#editor [data-material]");
      await click('.picker-menu:popover-open [data-value="自行购买"]');
      await wait(
        "!$('#editor .uses-default') && $('#editor [data-material]').value==='自行购买'",
      );

      await menu("#peer-editor [data-material]", "right-books");
      await click(
        '.picker-menu:popover-open [data-value="从其他渠道获取教材"]',
      );
      assert.equal(
        await js("return $('#editor [data-material]').value"),
        "自行购买",
      );

      await click("[data-act=duoSwap]");
      await wait("$('.twins.on-right')");
      assert.equal(
        await js("return $('#peer-editor [data-material]').value"),
        "从其他渠道获取教材",
      );
      await check();
      await click('#peer-editor .fold[data-id="3"]');
      const motion = await js(
        "return matchMedia('(prefers-reduced-motion: reduce)').matches || $('#peer-editor .bidgroup[data-g=\"3\"] .class-options').getAnimations().length>0",
      );
      assert.equal(motion, true);
      await sleep(500);
      await check();
      await click('#editor .fold[data-id="8"]');
      await sleep(610);
      assert.ok(
        await js(
          `const el=$('#editor .bidgroup[data-g="8"]'),box=$('#editor .bidlist');return el.getBoundingClientRect().bottom<=box.getBoundingClientRect().bottom+1;`,
        ),
      );
      for (const [width, height] of [
        [1000, 660],
        [1280, 800],
        [1650, 1010],
      ]) {
        win.setContentSize(width, height);
        await sleep(180);
        await check();
        if (width === 1000) await shot("mirror-small");
      }
      win.setContentSize(1426, 903);
      await click('.top [data-act="settings"]');
      await click('#rail-layout [data-id="standard"]');
      await click('#modal [data-act="close"]');
      await check();
      await click("[data-act=duoSwap]");
      await wait("$('.twins:not(.on-right)')");
      await mouse('[data-duo-side="1"]');
      await wait("$('.picker-menu:popover-open')");
      await mouse(`.picker-menu:popover-open [data-value="${empty}"]`);
      await wait("$('#peer-editor .welcome')");
      await js("$('#editor .bidlist').scrollTop=0");
      await shot("mirror-empty");
      await click('.top [data-act="settings"]');
      await click('#rail-layout [data-id="mirror"]');
      await click('#modal [data-act="close"]');
      wc.reload();
      await wait(
        "$('.planning .grid') && document.documentElement.dataset.railLayout==='mirror'",
      );
      await click("#modes [data-act=duo]");
      await wait("$('.twins')");
      await check();
      console.log(
        "Bid panels: standard/mirrored controls, in-app menus, hovering handles, floating status, round toggles, title/score alignment, 17 weeks, expanding long teachers, empty account and 4 viewport widths passed.",
      );
    } catch (e) {
      await shot("mirror-failed");
      throw e;
    } finally {
      win.destroy();
    }
  })
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
