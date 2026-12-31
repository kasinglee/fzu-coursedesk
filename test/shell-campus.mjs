// Two loopback origins emulate the main page and its cross-origin course iframe.
// The fixture binary rejects real school URLs at the navigation and message layers.
import { fixture, launch, dispose } from "./shell-driver.mjs";
import { enableBridge, callBridge } from "../desktop/mcp-pipe.mjs";
import { formBody } from "./enroll-page.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import { PNG } from "pngjs";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
const s = await fixture();
const auth = await enableBridge(s.profile);
const logs = [],
  markers = [];
const match = process.argv.includes("--matched");
let loginCount = 0,
  submits = 0,
  reads = 0;
const server = async (handler) => {
  const srv = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    const path = new URL(req.url, "http://localhost").pathname;
    logs.push([req.method, path]);
    const body = handler(path, req, res);
    res.end(body ?? "");
  }).listen(0, "127.0.0.1");
  await once(srv, "listening");
  return srv;
};
const edit = "/student/glxk/xqxk/xqxk_kclist.aspx";
const frame = await server((path, req, res) => {
  if (path.endsWith("TeaList.aspx"))
    return (
      '<h2>2026-2027学年第二学期</h2><input type=button id=ContentPlaceHolder1_Button_xk value="开始选课" onclick="location.href=\'' +
      edit +
      "'\">"
    );
  if (path === edit) {
    assert.equal(req.method, "GET");
    reads++;
    markers.push(req.headers.cookie || "");
    const checked =
      match && reads === 2
        ? "<script>for(const [n,score] of [[2,80],[3,320]]){document.querySelector('[name=r'+n+']').checked=true;document.querySelector('[name=f'+n+']').value=score}document.querySelectorAll('select')[1].selectedIndex=2</script>"
        : "";
    return (formBody + checked)
      .replaceAll(
        "<td>教学大纲</td>",
        `<td><a href="javascript:pop1('/pyfa/jxdg/teachingprogram_view.aspx?sample')">教学大纲</a><a href="javascript:pop1('/pyfa/skjh/teachingplan_view.aspx?sample')">授课计划</a></td>`,
      )
      .replace(
        "e.preventDefault()",
        "e.preventDefault();navigator.sendBeacon('/sample-result','1')",
      );
  }
  if (path === "/sample-result") {
    submits++;
    return;
  }
  if (path.endsWith("jc_view.aspx"))
    return "<article>离线教材 ISBN 9787040619867</article>";
  if (path.endsWith("teachingprogram_view.aspx"))
    return "<article>示例大纲</article>";
  if (path.endsWith("teachingplan_view.aspx"))
    return "<article>示例授课计划</article>";
});
const home = await server((path, req, res) => {
  if (path === "/login.htm") {
    const n = ++loginCount;
    res.setHeader(
      "Set-Cookie",
      "mockSession=" + n + "; Path=/; HttpOnly; SameSite=Lax",
    );
    const id = "00000" + String(n).padStart(4, "0");
    return `<meta charset="utf-8"><form method="post" action="/logincheck.asp" id=loginForm><input type=text id=UserName><input id=passWord type=password required><input id=Verifycode><img id=yzm_pic src="/plus/verifycode.asp"><button type=submit id=login_btn>登录</button></form>
    <script>setInterval(()=>{const b=document.getElementById("login_btn")
    if(b.disabled||!document.querySelector('#loginForm label'))return
    if(!UserName.readOnly)UserName.value="${id}";passWord.value="only-a-fixture";Verifycode.value="1";b.click()},200)</script>`;
  }
  if (path === "/plus/verifycode.asp") {
    res.setHeader("content-type", "image/png");
    return PNG.sync.write(new PNG({ width: 5, height: 5 }));
  }
  if (path === "/logincheck.asp")
    return '<script>location.replace("/Home/index")</script>';
  if (path === "/Home/index")
    return `<a>各类选课</a><a onclick="document.querySelector('iframe').src='http://127.0.0.1:${frame.address().port}/student/jscp/TeaList.aspx'">学期选课</a><iframe width=800 height=500></iframe>`;
});
const env = {
  DESK_FAKE_SCHOOL: String(home.address().port),
  DESK_FAKE_FRAME: String(frame.address().port),
};
let app;
try {
  app = await launch("tauri", s.profile, env);
  const { js, until } = app;
  const call = (name, args = {}) => callBridge(auth, name, args);
  await js(
    "window.notice=[];courses.onPortal((t,d,id,r)=>notice.push([t,t==='error'?d:null,id,r]));true",
  );
  const b = await call("sync_courses", {
    accountId: "self",
    includeDetails: true,
  });
  assert.equal(b.status, "awaiting_login");
  await until("!!document.querySelector('[data-remember]:enabled')", 6500);
  await js("document.querySelector('[data-remember]').click()");
  await until(
    "!!document.querySelector('.online') || document.querySelector('#quick-retry')?.hidden===false",
    15000,
  );
  await until("!!document.querySelector('#modal.sync-notes[open]')");
  await js("document.querySelector('#modal footer [data-act=close]').click()");
  await wait(180);
  console.log("offline sync");
  const initial = await call("get_selection");
  const scope = { accountId: "self", sheetId: initial.sheetId };
  assert.equal(initial.connected, true);
  const { section } = await call("get_class_details", { ...scope, classId: 1 });
  assert.match(section.textbook, /9787040619867/);
  assert.match(section.syllabus, /示例大纲/);
  assert.match(section.plan, /示例授课计划/);
  const vault = await readFile(
    join(s.profile, "remembered-logins.json"),
    "utf8",
  );
  assert.ok(!vault.includes("only-a-fixture") && vault.includes("desk-dpapi:"));
  const changes = [
    { classId: 2, selected: true, score: 80, material: "自行购买" },
    { classId: 3, selected: true, score: 320 },
  ];
  const batch = { ...scope, revision: initial.revision, changes };
  const saved = await call("save_selection", batch);
  assert.ok(saved.validDraft);
  const target = { ...scope, revision: saved.revision };
  const first = await call("prepare_submission", target);
  const offer = { ...target, reviewId: first.reviewId };
  await assert.rejects(
    call("submit_selection", { ...offer, reviewId: s.scope.sheetId }),
  );
  assert.equal(
    (await call("submit_selection", offer)).status,
    "awaiting_confirmation",
  );
  await until("!!document.querySelector('#send-bid')");
  assert.equal(
    (await call("get_results", scope)).confirmation,
    "awaiting_confirmation",
  );
  assert.equal(submits, 0);
  await js("document.querySelector('#modal footer [data-act=close]').click()");
  await wait(150);
  await assert.rejects(call("submit_selection", offer));
  assert.equal(submits, 0);
  const current = await call("prepare_submission", target);
  const final = { ...target, reviewId: current.reviewId };
  await call("submit_selection", final);
  await until("!!document.querySelector('#send-bid')");
  assert.equal(submits, 0);
  await js("document.querySelector('#send-bid').click()");
  await until("!!document.querySelector('#modal.receipt')", 20000);
  const results = await call("get_results", scope);
  assert.equal(submits, 1);
  assert.equal(reads, 2);
  assert.equal(results.confirmation, "attempted");
  assert.equal(results.receipt.state, match ? "matched" : "different");
  assert.ok(markers[0].includes("mockSession=1"));
  assert.equal(
    markers[0],
    markers[1],
    "readback must be in the same mock session",
  );
  await js("document.querySelector('#modal footer [data-act=close]').click()");
  await wait(120);
  await assert.rejects(call("submit_selection", final));
  assert.equal(submits, 1);
  await call("disconnect_account", { accountId: "self" });
  await js("document.querySelector('#modes [data-act=duo]').click()");
  await until(
    "!!document.querySelector('.twins .pair-card') && !!document.querySelector('#peer-editor .bidgroup')",
  );
  const two = [
    { account: "self", request: "left" },
    { account: s.other.accountId, request: "right" },
  ];
  await js(
    `window.two=${JSON.stringify(two)}; Promise.all(two.map((route,i)=>courses.quick({...route,parallel:true,bounds:{x:100+420*i,y:150,width:390,height:350}})))`,
  );
  await until(
    `two.every(k=>notice.some(([t,,id,r])=>t==='latest'&&r===k.request&&id===k.account))`,
    12000,
  );
  const pair = await js(
    "Promise.all(two.map(k=>courses.latest({...k,details:false}))).then(a=>a.map(r=>[r.account,r.sheet]))",
  );
  const connections = await js("courses.start().then(r=>r.connections)");
  assert.deepEqual(Object.fromEntries(pair), connections);
  assert.notEqual(pair[0][1], pair[1][1]);
  await js("courses.cancel({account:'self',request:'left'})");
  assert.deepEqual(
    await js("courses.start().then(r=>r.connections)"),
    connections,
  );
  assert.equal(submits, 1);
  assert.deepEqual(app.errors, []);
  assert.equal(new Set(markers.slice(2)).size, 2);
  assert.equal(
    markers.some((x) => !x),
    false,
  );
  assert.equal(await js("courses.forgetPassword('self').then(r=>r.length)"), 0);
  const result = {
    isolated: true,
    origins: 2,
    logins: loginCount,
    submits,
    reads,
    simultaneous: pair.length,
    receipt: results.receipt.state,
  };
  console.log(result);
  await writeFile(
    match ? "artifacts/school-matched-250.json" : "artifacts/school-250.json",
    JSON.stringify(result, null, 2),
  );
} catch (e) {
  console.error(
    "requests",
    logs.slice(-18),
    "events",
    await app?.js("notice.slice(-15)").catch(() => []),
  );
  throw e;
} finally {
  await app?.close();
  home.close();
  frame.close();
  await dispose(s.profile);
}
