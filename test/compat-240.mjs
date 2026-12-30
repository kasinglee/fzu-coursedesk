import assert from "node:assert/strict";
import { session, load, previous, current } from "./versions.mjs";
const base = await session(previous);
const { profile, scope, other } = base;
const expected = await base.api("get_selection", scope);
base.close();
for (const version of [current, previous]) {
  const { Engine } = await load(version, "desktop/engine.mjs");
  const { Accounts } = await load(version, "desktop/accounts.mjs");
  const engine = new Engine();
  try {
    const accounts = new Accounts(profile, engine, []);
    await accounts.init();
    const lib = accounts.lib;
    assert.equal(lib.index.current, scope.sheetId);
    assert.deepEqual(
      lib.current.plan.selected,
      expected.selected.map((c) => c.classId),
    );
    assert.equal(
      lib.current.bid.draft.scores[1],
      version === current ? "10" : "28",
    );
    if (version === current) {
      const draft = structuredClone(lib.current.bid.draft);
      draft.scores[1] = "28";
      await lib.change({
        id: scope.sheetId,
        selected: lib.current.plan.selected,
        draft,
        week: 10,
      });
    }
    assert.equal(lib.current.plan.week, 10);
    assert.equal(lib.current.bid.groups[1].material, "自行购买");
    await accounts.activate(other.accountId);
    assert.equal(accounts.lib.index.current, other.sheetId);
    assert.equal(accounts.lib.current.bid.draft.scores[1], "10");
    await accounts.activate(scope.accountId);
  } finally {
    engine.close();
  }
}
console.log(
  "2.3.10 -> 2.4.0 -> 2.3.10: both profiles, selected classes, week, scores and materials passed",
);
