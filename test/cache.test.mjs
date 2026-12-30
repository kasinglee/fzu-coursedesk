import assert from "node:assert/strict";
import test from "node:test";
import { session, current, fixtures } from "./versions.mjs";

test("UI and MCP share a revision; invalidated views cannot resurrect selections", async (t) => {
  const x = await session(current);
  t.after(x.close);
  const { lib, api, scope, other } = x;
  const pick = () => api("get_selection", scope);
  const courses = () =>
    api("list_courses", { ...scope, selectedOnly: true, limit: 50 });
  const teachers = () => api("list_teachers", { ...scope, limit: 50 });
  const orig = await pick();
  const peer = await api("get_selection", other);
  const stale = {
    ...scope,
    revision: orig.revision,
    changes: [{ classId: 1, score: 23 }],
  };
  await Promise.all([pick(), courses(), teachers()]);
  // The editor changes one class, while MCP is still holding its old draft.
  await lib.change({
    id: scope.sheetId,
    week: 5,
    revision: orig.revision,
    gesture: { op: "choose", classId: 23 },
  });
  assert.ok((await pick()).selected.some((c) => c.classId === 23));
  assert.ok(!(await courses()).items.some((c) => c.classId === 0));
  const classes = (await teachers()).items.flatMap((t) => t.classes);
  assert.ok(classes.some((c) => c.classId === 23 && c.selected));
  assert.ok(classes.every((c) => c.classId !== 0 || !c.selected));
  await assert.rejects(api("save_selection", stale), /变化/);
  const currentRev = lib.revision;
  const newBatch = { ...stale, revision: currentRev };
  const preview = await api("preview_changes", newBatch);
  assert.equal(preview.selected.find((c) => c.classId === 1).score, "23");
  assert.equal(
    (await pick()).selected.find((c) => c.classId === 1).score,
    "10",
  );
  const commit = await api("save_selection", newBatch);
  assert.equal(commit.revision, lib.revision);
  assert.equal(lib.current.bid.draft.scores[1], "23");
  await assert.rejects(
    lib.change({
      id: scope.sheetId,
      revision: currentRev,
      week: 5,
      selected: [1],
    }),
    /变化/,
  );
  assert.deepEqual(await api("get_selection", other), peer);
  await lib.setSync({ attempt: 1234 });
  assert.equal((await pick()).unresolvedAttempt, 1234);
  const { selection, data } = fixtures();
  const replacement = await lib.create(
    data,
    { ...selection, selected_orders: [5] },
    "示例",
  );
  assert.equal((await api("get_selection", { accountId: "self" })).courses, 1);
  await lib.open(scope.sheetId);
  assert.equal((await pick()).revision, commit.revision);
  assert.ok(replacement.current !== lib.index.current);
});
