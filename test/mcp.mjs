import { app, session } from "electron";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { enableBridge, callBridge } from "../desktop/mcp-pipe.mjs";
import { startWindow } from "../desktop/app.mjs";
import { connectTools } from "../mcp/tools-client.mjs";
import { demo } from "./demo.mjs";
import { campus, loginContents, signIn } from "./quick-page.mjs";

const root = await mkdtemp(join(tmpdir(), "course-mcp-test-"));
const profile = join(root, "FZU-CourseDesk-2");
const access = await enableBridge(profile);
app.setPath("userData", profile);

app
  .whenReady()
  .then(async () => {
    const local = session.fromPartition("fake-mcp-campus", { cache: false });
    const options = { currentOverview: true };
    local.protocol.handle("https", (req) => campus(req, options));
    const win = startWindow({
      hidden: true,
      profile,
      projectTools: true,
      legacy: await demo(profile),
      makePortalSession: () => local,
    });
    const js = (source) =>
      win.webContents.executeJavaScript(
        `(()=>{const $=s=>document.querySelector(s);return ${source}})()`,
      );
    const wait = async (fn) => {
      for (let i = 0; i < 140; i++) {
        if (await fn().catch(() => false)) return;
        await delay(50);
      }
      throw Error("Timed out: " + fn);
    };
    const env = { APPDATA: root, COURSEDESK_NO_LAUNCH: "1" };
    let client;
    const called = new Set();
    async function raw(name, args = {}) {
      called.add(name);
      return client.callTool({ name, arguments: args });
    }
    async function call(name, args = {}) {
      const x = await raw(name, args);
      assert.ok(!x.isError, name + " " + (x.isError ? x.content[0].text : ""));
      return x.structuredContent;
    }
    async function reject(name, args) {
      const x = await raw(name, args);
      assert.equal(x.isError, true, name);
      return x.content[0].text;
    }
    try {
      await wait(() => js("!!$('.slot')"));
      await assert.rejects(
        callBridge({ ...access, key: "wrong" }, "list_accounts"),
      );
      await assert.rejects(callBridge(access, "submit"), /未开放/);
      client = await connectTools({ env, command: "node.exe" });
      const { tools } = await client.listTools();
      assert.equal(tools.length, 19);
      assert.ok(
        tools.find((t) => t.name === "get_timetable").annotations.readOnlyHint,
      );
      assert.equal(
        tools.find((t) => t.name === "submit_selection").annotations
          .readOnlyHint,
        false,
      );
      const { activeAccountId: me } = await call("list_accounts");
      const first = await call("get_selection");
      const a = { accountId: me, sheetId: first.sheetId };
      const original = await call("get_timetable", { week: 3 });
      assert.ok(original.lessons.length > 0);
      const course = await call("list_courses", { query: "软件工程" });
      assert.equal(course.total, 2);
      const teachers = await call("list_teachers", { course: "软件工程" });
      assert.equal(teachers.total, 2);
      assert.equal((await call("list_teachers", { query: "示例甲" })).total, 1);
      const detail = await call("get_class_details", { ...a, classId: 17 });
      assert.match(detail.section.syllabus, /教学大纲/);
      await reject("add_account", {
        name: "误填",
        password: "not-a-credential",
      });
      assert.equal((await call("list_accounts")).accounts.length, 1);
      const other = (
        await call("add_account", { name: "乙", studentNumber: "000000001" })
      ).account;
      const b = { accountId: other.accountId };
      assert.equal(other.bound, false);
      assert.equal(other.studentSuffix, "0001");
      await call("edit_account", { ...b, name: "同学乙" });
      await reject("add_account", { name: "丙", studentNumber: "000000001" });
      assert.equal((await call("list_accounts")).activeAccountId, me);
      await call("switch_account", b);
      await wait(() => js("$('#account').innerText.includes('同学乙')"));
      await reject("get_selection", { ...b, sheetId: a.sheetId });
      await reject("sync_courses", { accountId: me });
      const opened = await call("sync_courses", b);
      assert.equal(opened.status, "awaiting_login");
      await wait(async () =>
        loginContents()?.executeJavaScript(
          "!!document.querySelector('#loginForm label')&&!document.querySelector('#login_btn').disabled",
        ),
      );
      const school = loginContents();
      await reject("switch_account", { accountId: me });
      await signIn(school);
      await wait(() => js("!!$('.online')&&!$('#modal').open"));
      await reject("edit_account", { ...b, studentNumber: "000000005" });
      const sheets = await call("list_sheets", b);
      const initial = await call("get_selection", b);
      const scope = { ...b, sheetId: sheets.currentSheetId };
      assert.equal(initial.connected, true);
      assert.ok(
        !JSON.stringify(await call("list_accounts")).includes("000000001"),
      );
      const duo = await call("compare_timetables", {
        left: a,
        right: scope,
        week: 1,
      });
      assert.equal(duo.right.name, "同学乙");
      assert.ok(duo.lessons.length > 0);
      const changes = [
        { classId: 2, selected: true, score: 80, material: "自行购买" },
        { classId: 3, selected: true, score: 220 },
        { classId: 4, selected: true, score: 100 },
      ];
      const batch = { ...scope, revision: initial.revision, changes };
      const automatic = await call("preview_changes", {
        ...batch,
        changes: [{ classId: 2, selected: true }],
      });
      assert.equal(automatic.onePointRequired[0].classId, 2);
      assert.equal(automatic.pools[0].used, 1);
      assert.equal(automatic.materialDefault, "自行购买");
      assert.ok(
        automatic.selected.some(
          (x) =>
            x.classId === 2 && x.material === "自行购买" && x.materialDefaulted,
        ),
      );
      const cleared = await call("preview_changes", {
        ...batch,
        changes: [{ classId: 2, selected: true, material: null }],
      });
      assert.ok(cleared.issues.some((e) => e.message.includes("教材")));
      const before = await call("preview_changes", batch);
      assert.equal(before.validDraft, true);
      assert.deepEqual(
        before.pools.map((p) => p.remaining),
        [20, 0],
      );
      const conflict = await call("preview_changes", {
        ...batch,
        changes: [{ ...changes[0], classId: 1 }, changes[1]],
      });
      assert.equal(conflict.conflicts.length, 1);
      await reject("save_selection", {
        ...batch,
        changes: [changes[0], { classId: 0, selected: false }],
      });
      await reject("save_selection", {
        ...batch,
        changes: [{ classId: 3, score: 2 }],
      });
      await reject("save_selection", {
        ...batch,
        changes: [{ ...changes[0], material: "不存在" }],
      });
      assert.equal((await call("get_selection", b)).revision, initial.revision);
      const saved = await call("save_selection", batch);
      assert.equal(saved.saved, true);
      assert.notEqual(saved.revision, initial.revision);
      await wait(() => js(`$('[data-score="1"]')?.value==="80"`));
      await reject("save_selection", batch);
      assert.equal((await call("get_selection", a)).revision, first.revision);
      await call("switch_sheet", scope);
      const target = { ...scope, revision: saved.revision };
      const prepared = await call("prepare_submission", target);
      assert.equal(prepared.submitted, false);
      await reject("submit_selection", {
        ...target,
        reviewId: "134abbcd-2345-4321-8cdf-000000000000",
      });
      const confirm = { ...target, reviewId: prepared.reviewId };
      assert.equal(
        (await call("submit_selection", confirm)).status,
        "awaiting_confirmation",
      );
      await wait(() => js("!!$('#send-bid')"));
      assert.equal(
        (await call("get_results", scope)).confirmation,
        "awaiting_confirmation",
      );
      const count = async () =>
        school.mainFrame.framesInSubtree
          .find((f) => f.url.includes("xqxk_kclist.aspx"))
          .executeJavaScript("document.querySelector('#feedback').innerText");
      assert.equal(await count(), "");
      await reject("save_selection", {
        ...target,
        changes: [{ classId: 2, score: 81 }],
      });
      await js(`$('#modal footer [data-act="close"]').click()`);
      await delay(110);
      assert.equal(
        (await call("get_results", scope)).confirmation,
        "not_submitted",
      );
      await reject("submit_selection", confirm);
      const stale = await call("prepare_submission", target);
      const revised = await call("save_selection", {
        ...target,
        changes: [{ classId: 2, score: 81 }],
      });
      await reject("submit_selection", { ...target, reviewId: stale.reviewId });
      assert.equal(await count(), "");
      target.revision = revised.revision;
      const current = await call("prepare_submission", target);
      const final = { ...target, reviewId: current.reviewId };
      await call("submit_selection", final);
      await wait(() => js("!!$('#send-bid')"));
      await js("$('#send-bid').click()");
      await wait(() => js("!!$('#modal.receipt')"));
      assert.equal(JSON.parse(await count())[0], 1);
      const result = await call("get_results", scope);
      assert.equal(result.confirmation, "attempted");
      assert.equal(result.receipt.state, "different");
      await js(`$('#modal footer [data-act="close"]').click()`);
      await delay(100);
      await reject("submit_selection", final);
      await call("disconnect_account", b);
      await call("switch_account", { accountId: me });
      assert.equal((await call("get_selection")).revision, first.revision);
      assert.equal(
        (await call("get_selection", scope)).revision,
        target.revision,
      );
      assert.deepEqual([...called].sort(), tools.map((t) => t.name).sort());
      assert.doesNotMatch(
        await readFile(join(profile, "profiles.json"), "utf8"),
        /password|local-test-only/,
      );
      console.log(
        "MCP 19 tools passed. Independent accounts, previews, stale writes, cancellation, one simulated commit and school comparison.",
      );
    } finally {
      await client?.close();
      win.destroy();
    }
  })
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
