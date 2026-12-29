// A draft is indexed by the order of the classes in its own snapshot.
// Match by course and visible section identity before copying a single field.
const clean = (v) =>
  String(v ?? "")
    .replace(/\s/g, "")
    .replaceAll("（", "(")
    .replaceAll("）", ")");
const code = (r) =>
  r.kcdm && r.kcdm !== "unknown" ? r.kcdm : "name:" + clean(r.course_name);
const identity = (r) =>
  [
    code(r),
    r.course_name,
    r.teacher || r.notes?.match(/任课教师[:：]\s*([^\s,，;；。]+)/)?.[1],
    r.time_info,
    r.hours,
    r.credit,
  ]
    .map(clean)
    .join("|");
const rowKey = (r) => [identity(r), clean(r.notes)].join("|");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const term = (t) =>
  clean(t)
    .replace(/[-–—－·第]/g, "")
    .replace(/学年0/, "学年")
    .replace("一", "1")
    .replace("二", "2")
    .replace("三", "3");
export function normalizeTerm(data) {
  const value = [data.term, ...data.courses.map((c) => c.plan)].find((s) =>
    /\d{4}\s*[-–—－]\s*\d{4}\s*学年/.test(s || ""),
  );
  const m = clean(value).match(
    /(\d{4})[-–—－](\d{4})学年·?第?0?([一二三123])学期/,
  );
  if (m)
    data.term = `${m[1]}–${m[2]} 学年 · 第${["", "一", "二", "三"][+m[3]] || m[3]}学期`;
}
function groups(rows) {
  const result = new Map();
  rows.forEach((r, i) => {
    const key = code(r);
    if (!result.has(key))
      result.set(key, { group: result.size, name: r.course_name, ids: [] });
    result.get(key).ids.push(i);
  });
  return result;
}
function matchRow(before, after, index, ids) {
  const key = identity(before[index]);
  const valid = ids.filter((j) => identity(after[j]) === key);
  if (valid.length === 1) return valid[0];
  const exact = valid.filter((j) => rowKey(after[j]) === rowKey(before[index]));
  return exact.length === 1 ? exact[0] : null;
}
export function compatible(old, data, rules) {
  const prior = old.selection.rules || {};
  if (prior.round && rules.round && prior.round !== rules.round) return false;
  const a = term(old.data.term || prior.term),
    b = term(data.term || rules.term);
  if (a && b) return a === b;
  return same(
    old.data.courses.map(rowKey).sort(),
    data.courses.map(rowKey).sort(),
  );
}
function savedState(rows, group, selection, original = false) {
  const ids = group.ids.filter((i) =>
    original
      ? selection.rules?.original?.[i]?.[1]
      : selection.selected_orders?.includes(i),
  );
  return ids.map((i) => [
    rowKey(rows[i]),
    original
      ? selection.rules.original[i][2] || ""
      : selection.draft?.scores?.[group.group] || "",
    original
      ? selection.rules.original[i][3] || ""
      : selection.draft?.materials?.[group.group] || "",
  ]);
}
export function reconcile(old, data, edit) {
  const { rules } = edit;
  const draft = structuredClone(edit.draft);
  const chosen = new Set(edit.selected);
  const tips = [];
  let restored = 0;
  if (!old) return { draft, selected: [...chosen], tips, restored, week: 1 };
  const before = old.data.courses,
    after = data.courses,
    previous = old.selection;
  const nextGroups = groups(after);
  const base = { selected_orders: edit.selected, draft: edit.draft };
  for (const [key, g] of groups(before)) {
    const local = savedState(before, g, previous),
      original = savedState(before, g, previous, true);
    const oldIds = g.ids.filter((i) => previous.selected_orders?.includes(i));
    const next = nextGroups.get(key);
    const score = previous.draft?.scores?.[g.group] || "";
    const material = previous.draft?.materials?.[g.group] || "";
    const previousChoice = oldIds
      .map((i) => before[i].teacher || "教师待定")
      .join("、");
    const note = (reason) =>
      tips.push(
        `${g.name}${previousChoice ? " · " + previousChoice : ""}${score ? " · " + score + " 分" : ""}，${reason}`,
      );
    if (!next || clean(next.name) !== clean(g.name)) {
      if (oldIds.length && !same(local, original))
        note("本轮未找到这门课，原预选仍保留。");
      continue;
    }
    const current = savedState(after, next, base);
    const locked = next.ids.some((i) => rules.locked?.includes(i));
    if (locked) {
      if (local.length && !same(local, original) && !same(local, current))
        note("教务已锁定班级，已保留学校的安排。");
      continue;
    }
    if (rules.live && same(local, original) && previous.rules?.live) {
      // A local edit was not made here. A more recent server choice wins.
      if (!same(original, current))
        note("官网记录已更新，已采用本次读取的记录。");
      if (!local.length && !current.length && score)
        draft.scores[next.group] = score;
      continue;
    }
    if (!previous.rules?.live && !local.length) continue;
    if (same(current, local)) {
      if (local.length) restored++;
      continue;
    }
    if (
      (rules.live && current.length && !previous.rules?.live) ||
      (rules.live && previous.rules?.live && !same(original, current))
    ) {
      note("官网和本机记录均有变化，已采用官网记录，请核对。");
      continue;
    }
    if (oldIds.length > 1) {
      note("原方案有多个教学班，请重新选择。");
      continue;
    }
    const to = oldIds.length
      ? matchRow(before, after, oldIds[0], next.ids)
      : null;
    if (oldIds.length && (to == null || rules.disabled?.includes(to))) {
      note("教师、时间或班级状态变化，请重新选班。");
      continue;
    }
    next.ids.forEach((i) => chosen.delete(i));
    delete draft.scores[next.group];
    delete draft.materials[next.group];
    if (to != null) chosen.add(to);
    if (score) draft.scores[next.group] = score;
    if (
      material &&
      (!rules.live || to == null || rules.materials?.[to]?.includes(material))
    )
      draft.materials[next.group] = material;
    else if (material && rules.materials?.[to])
      note("教材获取方式变化，请重新选择。");
    restored++;
  }
  return {
    draft,
    selected: [...chosen].sort((a, b) => a - b),
    tips,
    restored,
    week: previous.current_week || 1,
  };
}
export async function syncLatest(lib, result) {
  const { data, edit } = result;
  normalizeTerm(data);
  const current = edit ?? {
    rules: { preview: true },
    draft: { scores: {}, materials: {} },
    selected: [],
  };
  const { rules } = current;
  rules.term = data.term || rules.term || "";
  const candidates = lib.index.entries.filter((e) =>
    ["教务投分", "教务预览"].includes(e.source),
  );
  // Resume the newest matching draft. A deliberate "continue" from history
  // may specify its own snapshot; never restore data from another account.
  const preferred =
    result.resumeId && candidates.find((e) => e.id === result.resumeId);
  if (preferred) candidates.unshift(preferred);
  let old, entry;
  for (const e of candidates) {
    if (e.term && data.term && term(e.term) !== term(data.term)) continue;
    const snapshot = await lib.snapshot(e.id);
    if (compatible(snapshot, data, rules)) {
      old = snapshot;
      entry = e;
      break;
    }
  }
  const source = edit ? "教务投分" : "教务预览";
  if (old) {
    const prev = old.data.courses;
    // Keep downloaded material if this was a fast refresh of the same section.
    const byKey = new Map();
    for (const r of prev) byKey.set(rowKey(r), byKey.has(rowKey(r)) ? null : r);
    for (const row of data.courses) {
      const prior = byKey.get(rowKey(row));
      for (const field of ["textbook", "syllabus", "plan"])
        if (!row[field] && prior?.[field]) row[field] = prior[field];
    }
    const unchanged =
      entry.source === source &&
      same(old.selection.rules, rules) &&
      prev.length === data.courses.length &&
      prev.every((r, i) => {
        const n = data.courses[i];
        return (
          rowKey(r) === rowKey(n) &&
          [
            "max_students",
            "course_type",
            "status",
            "textbook",
            "syllabus",
            "plan",
          ].every((k) => (r[k] || "") === (n[k] || ""))
        );
      });
    if (unchanged) {
      await lib.open(entry.id);
      const sync = {
        ...lib.current.sync,
        refreshed: Date.now(),
        restored: lib.current.plan.selected.filter(
          (i) => !rules.locked?.includes(i),
        ).length,
      };
      await lib.setSync(sync);
      return { reused: true, sync };
    }
  }
  const migrated = reconcile(old, data, current);
  const sync = {
    refreshed: Date.now(),
    tips: migrated.tips,
    restored: migrated.restored,
    previous: entry?.id || null,
  };
  if (
    old?.selection.sync?.attempt &&
    migrated.tips.length === 0 &&
    migrated.restored > 0 &&
    edit
  ) {
    sync.tips.push("之前发起过提交，请核对本轮教务记录，避免重复提交。");
  }
  await lib.create(
    data,
    { selected_orders: migrated.selected, current_week: migrated.week },
    source,
    rules,
    migrated.draft,
    sync,
  );
  return { reused: false, sync };
}
