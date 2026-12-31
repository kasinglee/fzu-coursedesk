// Compare the two packaged interfaces against isolated copies of the same data.
// No successful request to sync or submit is sent in this test.
import { fixture, launch, clone, dispose } from "./shell-driver.mjs";
import { enableBridge, callBridge } from "../desktop/mcp-pipe.mjs";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import pkg from "../package.json" with { type: "json" };
const s = await fixture();
const { scope: a, other: b } = s;
async function trace(kind) {
  const p = await clone(s.profile);
  const auth = await enableBridge(p);
  const trace = [];
  let app;
  try {
    app = await launch(kind, p);
    const { js, until } = app;
    const ids = new Map();
    const record = (op, v) => {
      const data = JSON.parse(
        JSON.stringify(v, (k, x) => {
          if (op === "ui.start" && k === "release") {
            assert.equal(x, kind === "electron" ? "2.4.0" : pkg.version);
            return "<checked release>";
          }
          if (
            typeof x === "string" &&
            (/^[0-9a-f-]{36}$/.test(x) || k === "revision")
          ) {
            if (!ids.has(x)) ids.set(x, "id" + ids.size);
            return ids.get(x);
          }
          return x;
        }),
      );
      trace.push({ op, data });
      return v;
    };
    const invoke = async (m, args) =>
      record(
        "ui." + m,
        await js(`courses.${m}(${JSON.stringify(args) ?? ""})`),
      );
    const remote = async (m, args = {}, error = false) => {
      const v = await callBridge(auth, m, args).then(
        (value) => ({ value }),
        (e) => ({ error: e.message }),
      );
      assert.equal(!!v.error, error, kind + " " + m + " " + (v.error || ""));
      record("mcp." + m, v);
      await until("!document.body.inert");
      return v.value;
    };
    await assert.rejects(
      callBridge({ ...auth, key: "not-a-key" }, "list_accounts"),
    );
    await remote("confirm_on_device", {}, true);
    await remote("list_accounts");
    await remote("list_sheets", b);
    await remote("list_sheets", a);
    const init = await remote("get_selection", a);
    for (const scope of [a, b]) {
      for (let week = 1; week <= 16; week++)
        await remote("get_timetable", { ...scope, week });
      for (const query of ["", "示例课程", "教师2", "示例楼", "没有结果"]) {
        await remote("list_courses", { ...scope, query, limit: 21 });
        await remote("list_teachers", { ...scope, query });
      }
      for (let classId = 0; classId < 35; classId++)
        await remote("get_class_details", { ...scope, classId });
      await remote("get_results", scope);
      await remote("get_class_details", { ...scope, classId: 999 }, true);
    }
    for (let week = 1; week <= 16; week++)
      await remote("compare_timetables", { left: a, right: b, week });
    for (const score of [1, 40, 140, 141, 299, 300, 319, 320, 321]) {
      await remote("preview_changes", {
        ...a,
        revision: init.revision,
        changes: [{ classId: 7, score }],
      });
    }
    await remote("get_selection", { ...a, sheetId: b.sheetId }, true);
    await remote("switch_sheet", a);
    await remote("sync_courses", { accountId: b.accountId }, true);
    await remote("prepare_submission", { ...a, revision: init.revision }, true);
    await remote(
      "submit_selection",
      { ...a, revision: init.revision, reviewId: a.sheetId },
      true,
    );
    for (let i = 0; i < 35; i++) await invoke("detail", i);
    await invoke("duo", s.sides);
    await invoke("setMaterialDefault", "从其他渠道获取教材");
    await invoke("setMaterialDefault", "自行购买");
    const before = await remote("get_selection", a);
    const batch = {
      ...a,
      revision: before.revision,
      changes: [
        { classId: 1, selected: true, score: 25, material: "自行购买" },
      ],
    };
    const preview = await remote("preview_changes", batch);
    assert.ok(preview.saved === false && !preview.submitted);
    const saved = await remote("save_selection", batch);
    assert.ok(saved.saved && !saved.submitted);
    await remote("save_selection", batch, true);
    await remote("get_selection", b);
    await until(
      "document.querySelector('[data-score=\\\"1\\\"]')?.value==='25'",
    );
    await remote("switch_account", { accountId: b.accountId });
    await remote("get_selection", b);
    await remote("switch_account", { accountId: "self" });
    await remote("disconnect_account", { accountId: b.accountId });
    const added = await remote("add_account", {
      name: "模拟新用户",
      studentNumber: "000000003",
    });
    await remote("edit_account", {
      accountId: added.account.accountId,
      name: "离线试验",
    });
    await remote("list_accounts");
    await remote("add_account", { name: "离线试验" }, true);
    await remote("get_selection", { accountId: added.account.accountId }, true);
    const state = await invoke("start");
    const update = {
      id: state.current,
      account: "self",
      week: 9,
      selected: state.plan.selected,
      revision: state.revision,
      field: { group: 1, key: "scores", value: "33" },
    };
    await invoke("change", update);
    await remote("get_selection", a);
    assert.deepEqual(app.errors, []);
    await app.close();
    app = await launch(kind, p);
    const check = await callBridge(auth, "get_selection", a);
    assert.equal(check.selected.find((r) => r.classId === 1).score, "33");
    record("restart", check);
    console.log(kind, trace.length);
    return trace;
  } finally {
    await app?.close();
    await dispose(p);
  }
}
try {
  const ref = await trace("electron");
  const candidate = await trace("tauri");
  for (let i = 0; i < ref.length; i++)
    assert.deepEqual(candidate[i], ref[i], "Case " + i + " " + ref[i].op);
  const summary = {
    count: ref.length,
    tools: new Set(
      ref
        .map((x) => x.op)
        .filter((x) => x.startsWith("mcp.") && x !== "mcp.confirm_on_device"),
    ).size,
    negative: ref.filter((x) => x.data.error).length,
    unexplainedDifferences: 0,
  };
  console.log(summary);
  await writeFile(
    "artifacts/contract-250.json",
    JSON.stringify(summary, null, 2),
  );
} finally {
  await dispose(s.profile);
}
