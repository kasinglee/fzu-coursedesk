import { app } from "electron";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { Accounts } from "../desktop/accounts.mjs";
import { Engine } from "../desktop/engine.mjs";
import { startWindow } from "../desktop/app.mjs";
const profile = await mkdtemp(join(tmpdir(), "course-duo-ui-"));
app.setPath("userData", profile);

function data(side) {
  const list = [];
  function add(name, teacher, day, start, end, room, from = "01-16") {
    list.push({
      course_name: name,
      teacher,
      time_info: `${from} 星期${day}:${start}-${end}节 ${room}`,
      credit: "2.5",
    });
  }
  add("软件工程", "黄老师", 1, 1, 2, "西3-307");
  add("人工智能", "周老师", 2, 1, 2, "东3-306", "01-12");
  add("数据库系统原理", "吴老师", 4, 1, 2, "东3-406");
  add("大学应用写作", "卓老师", 2, 5, 6, "西3-103", "03-16");
  add("计算机图形学", "张老师", 4, 3, 4, "数计3-407");
  add("网络信息安全", "林老师", 5, 9, 11, "东3-307", "03-12");
  add(
    "计算机图形学综合实验",
    "陈老师",
    6,
    1,
    side ? 2 : 4,
    "数计3-407",
    "06-13",
  );
  add("思政实践", side ? "周老师" : "薛老师", 5, 3, 3, "西3-101", "07-09");
  if (!side) {
    add("操作系统", "陈老师", 1, 3, 4, "东3-307");
    add("体育（四）", "张老师", 3, 3, 4, "田径场");
    add("软件工程", "黄老师", 3, 5, 6, "东3-307", "05-16");
    add("计算机图形学", "张老师", 1, 7, 8, "东3-406", "05-16");
    add("嵌入式系统实践", "尚老师", 7, 1, 4, "数计3-305", "05-16");
    add("医学图像处理技术", "郭老师", 1, 9, 11, "东3-306");
    add("现代检索引擎技术及应用", "廖老师", 3, 9, 11, "东3-307", "06-15");
    add("计算机操作系统", "陈老师", 3, 7, 8, "东3-307");
    add("现代计算机接口技术", "倪老师", 5, 7, 8, "东3-404", "01-10");
  } else {
    add("体育（四）", "林老师", 3, 3, 4, "体育馆");
    add("大学物理", "李老师", 1, 3, 4, "西3-106");
    add("大学英语", "杨老师", 3, 1, 2, "西2-301");
    add("数字逻辑", "刘老师", 2, 3, 4, "西1-203");
    add("计算机网络", "赵老师", 4, 5, 6, "西1-303", "03-16");
    add("算法设计", "沈老师", 2, 7, 8, "东3-306");
    add("概率论", "陈老师", 1, 7, 8, "东1-407", "04-15");
    add("信号与系统", "王老师", 5, 5, 6, "西3-104");
    add("生物信息学", "熊老师", 7, 9, 11, "东3-307", "05-16");
    add("离散数学", "林老师", 4, 9, 11, "西3-104", "01-10");
  }
  return { courses: list, term: "2026–2027 学年 · 第一学期" };
}
app
  .whenReady()
  .then(async () => {
    app.on("window-all-closed", () => {});
    const engine = new Engine();
    const accounts = new Accounts(profile, engine, []);
    await accounts.init();
    await accounts.save({ id: "self", name: "同学甲" });
    const add = (d) =>
      accounts.lib.create(
        d,
        { selected_orders: d.courses.map((_, i) => i), current_week: 6 },
        "演示课表",
      );
    await add({
      courses: data(false).courses.slice(0, 3),
      term: "2025–2026 学年 · 第二学期",
    });
    await add(data(false));
    await accounts.save({ name: "同学乙" });
    await add(data(true));
    const right = accounts.current;
    await accounts.save({ name: "空白账号" });
    const third = accounts.current;
    await accounts.activate("self");
    engine.close();
    const errors = [];
    const win = startWindow({ hidden: true, profile, legacy: [] });
    win.setContentSize(1430, 906);
    const wc = win.webContents;
    wc.on("console-message", (event) => {
      if (event.level === "error") errors.push(event.message);
    });
    const run = (js) =>
      wc.executeJavaScript(
        `(()=>{const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];${js}})()`,
      );
    async function wait(condition) {
      for (let i = 0; i < 80; i++) {
        if (await run("return !!(" + condition + ")").catch(() => false))
          return;
        await sleep(45);
      }
      throw Error(
        "timeout: " +
          condition +
          " " +
          errors.join(" ") +
          " " +
          (await run("return document.body.innerText.slice(-150)")),
      );
    }
    async function click(s) {
      await wait(`$('${s}')&&!$('${s}').disabled`);
      await run(`$('${s}').click()`);
      await sleep(100);
    }
    const act = (name) => click(`[data-act="${name}"]`);
    const choose = (i, id) =>
      run(
        `const el=$('[data-duo-side="${i}"]');el.value='${id}';el.dispatchEvent(new Event('change',{bubbles:true}))`,
      );
    async function shot(key) {
      wc.invalidate();
      await sleep(240);
      const pic = await wc.capturePage();
      const folder = join(import.meta.dirname, "../artifacts");
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(folder, key + ".png"),
        pic.resize({ width: win.getContentSize()[0] }).toPNG(),
      );
    }
    async function layout(name) {
      await shot(name);
      const result =
        await run(`return {top:$('.top').scrollWidth>$('.top').clientWidth+1,
    overflow:document.body.scrollWidth>innerWidth||$('.timetable').scrollWidth>$('.timetable').clientWidth+1,
    cut:all('.pair-card').filter(el=>el.scrollHeight>el.clientHeight+2||el.scrollWidth>el.clientWidth+2).map(e=>e.innerText),
    wide:$('.weekday:not(.corner)').offsetWidth,widths:all('.pair-card').map(el=>[el.classList.contains('half'),el.offsetWidth])}`);
      console.log(name, JSON.stringify({ ...result, widths: undefined }));
      assert.equal(result.overflow || result.top, false);
      for (const [half, width] of result.widths)
        assert.ok(Math.abs(width - result.wide / (half ? 2 : 1)) < 9);
      assert.equal(result.cut.length, 0);
      assert.ok(
        await run(`
        const scroll=$('.timetable .scroll'), box=el=>el.getBoundingClientRect();
        scroll.scrollTop=scroll.scrollHeight;
        const clear=all('.last-period').every(el => box(el).bottom <= box($('.timetable')).bottom+1);
        scroll.scrollTop=0;
        return clear && all('.last-period').length>0 && !$('#statusline');
      `),
        "Night classes must remain readable without a floating dock",
      );
    }
    try {
      await wait("$('.slot')");
      const singleColor = await run(
        "return getComputedStyle(all('.slot').find(card=>card.innerText.includes('软件工程'))).getPropertyValue('--tint')",
      );
      assert.equal(await run("return all('#views button').length"), 3);
      await act("accounts");
      await act("duo");
      await wait("$('.pair-grid')&&$('.week.now').dataset.id==='6'");
      await layout("duo");
      assert.equal(
        await run(
          "return getComputedStyle(all('.pair-card').find(card=>card.innerText.includes('软件工程'))).getPropertyValue('--tint')",
        ),
        singleColor,
      );
      assert.ok(
        await run(
          "return new Set(all('.pair-card').map(c=>getComputedStyle(c).getPropertyValue('--tint'))).size>=5",
        ),
      );
      await act("toggleBid");
      await wait(
        "$('.pair-grid')&&$('.bidlist')&&$('.edit-label').innerText.includes('左')",
      );
      await shot("planner-duo");
      assert.ok(
        await run(
          "return $('.bidlist').offsetWidth>280&&$('#peer-panel .bidlist').offsetWidth>280&&$('.pair-grid').offsetWidth>750",
        ),
      );
      await act("duoSwap");
      await wait(
        "$('.edit-label').innerText.includes('右')&&$('#account').innerText.includes('同学甲')",
      );
      await click('#peer-account[data-id="0"]');
      await wait(
        "$('.pair-grid')&&$('.edit-label').innerText.includes('左')&&$('#account').innerText.includes('同学乙')",
      );
      await click('#peer-account[data-id="1"]');
      await wait(
        "$('.pair-grid')&&$('.edit-label').innerText.includes('右')&&$('#account').innerText.includes('同学甲')",
      );
      await act("duoSwap");
      await wait("$('.edit-label').innerText.includes('左')");
      await act("toggleBid");
      assert.equal(
        await run("return all('.pair-card[data-owner=both]').length"),
        7,
      );
      assert.ok(
        await run(
          "return all('.pair-card[data-owner=both]').every(c=>c.innerText.includes('同课')&&c.title.includes('同学甲')&&c.title.includes('同学乙'))",
        ),
      );
      assert.ok(
        await run(
          "return all('.half').filter(c=>c.innerText.includes('体育')).length===2",
        ),
      );
      assert.ok(
        await run(`return all('.pair-card').every(card => {
          const align = card.classList.contains('half') ? card.dataset.owner : 'center';
          const room = card.querySelector('.slot-room');
          return ['.slot-name', '.slot-teacher'].every(sel =>
            getComputedStyle(card.querySelector(sel)).textAlign === align) &&
            (!room || getComputedStyle(room).justifyContent ===
              ({center:'center',right:'flex-end',left:'normal'})[align]);
        })`),
      );
      for (const side of ["left", "right"]) {
        assert.ok(
          await run(`const owners = all('.pair-card[data-owner="${side}"] .owner').filter(el=>el.querySelector('span').offsetWidth);
            return owners.length > 0 && owners.every(el => {
              const x = sel => el.querySelector(sel).getBoundingClientRect().left;
              return (x('i') < x('span')) === ${side === "left"};
            });`),
        );
      }
      await click('.pair-card[data-owner="both"]');
      await wait("$('.duo-detail[open]')&&all('.duo-subject').length===2");
      await shot("duo-detail");
      await act("close");
      await act("duoSwap");
      await wait(`$('[data-duo-side="0"]').value==='${right}'`);
      await choose(0, "self");
      await wait(`$('[data-duo-side="1"]').value==='${right}'`);
      await choose(1, third);
      await wait(
        "$('.duo-notice')&&!$('.pair-card.half')&&!$('.pair-card[data-owner=both]')",
      );
      await choose(1, right);
      await wait("$('.pair-card.half')&&!$('.duo-notice')");
      await act("duoSources");
      await click('[data-act="duoSheet"][data-id="0,1"]');
      await wait("$('.duo-notice')&&!$('.pair-card[data-owner=both]')");
      await act("duoSources");
      await click('[data-act="duoSheet"][data-id="0,0"]');
      await wait("$('.pair-card[data-owner=both]')");
      await run(
        'document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}))',
      );
      await wait("$('.week.now').dataset.id==='7'");
      await run("document.documentElement.dataset.theme='light'");
      win.setContentSize(1000, 660);
      await layout("duo-small");
      assert.equal(
        await run(
          "return all('.pair-card.short .slot-teacher').filter(e=>e.offsetHeight>0).length",
        ),
        2,
      );
      await click('#modes [data-act="single"]');
      await wait(
        "$('#account').innerText.includes('同学甲')&&$('.week.now').dataset.id==='6'&&!$('.is-duo')",
      );
      assert.equal(
        await run("return $('.top').scrollWidth>$('.top').clientWidth+1"),
        false,
      );
      await click('#modes [data-id="duo"]');
      await wait("$('.pair-grid')");
      assert.deepEqual(errors, []);
      console.log(
        "Dual UI: person choice, swap, class detail, snapshots, calendar widths, overlap warning, week and session isolation passed.",
      );
    } catch (e) {
      await shot("duo-failed");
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
