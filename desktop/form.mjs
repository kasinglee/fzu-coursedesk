// Runs in the school's existing editing frame. Read only visible course controls.
// Do not replay POST requests, hidden state or session parameters.
export function courseForm(cmd = { op: "inspect" }) {
  const table = document.querySelector("table#ContentPlaceHolder1_DataList_kc");
  if (!table) return null;
  const clean = (v) => String(v ?? "").replace(/\s+/g, "");
  const visible = (el) =>
    !!el &&
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden";
  const form = table.closest("form");
  const buttons = [
    ...(form?.querySelectorAll("input[type=submit],button") || []),
  ].filter(
    (b) =>
      visible(b) && !b.disabled && clean(b.value || b.innerText) === "确定选课",
  );
  const info = document.body.innerText
    .split("\n")
    .map(clean)
    .filter((s) =>
      /积分[:：]|总分|第[一二三123]轮|20\d\d[-–—]20\d\d学年/.test(s),
    )
    .slice(0, 10)
    .join("\n");
  const controls = [...table.rows]
    .filter(
      (r) =>
        r.cells.length === 10 &&
        r.cells[5].innerText.includes("/") &&
        /\d/.test(r.cells[5].innerText),
    )
    .map((r) => {
      const cells = r.cells;
      const choices = [
        ...cells[1].querySelectorAll("input[type=radio]"),
      ].filter(visible);
      const points = [
        ...cells[1].querySelectorAll("input[type=text],input[type=number]"),
      ].filter(visible);
      const books = [...cells[2].querySelectorAll("select")].filter(visible);
      const [choice] = choices,
        [field] = points;
      const locked =
        !!(choice?.checked && choice.disabled) ||
        /已中选|已选中/.test(clean(cells[1].innerText));
      const disabled =
        !locked && !!(choice?.disabled || field?.disabled || field?.readOnly);
      const ambiguous =
        !locked &&
        (choices.length !== 1 ||
          points.length !== 1 ||
          books.length > 1 ||
          (disabled && !!choice?.checked));
      const key = [0, 6, 3, 5, 7, 9]
        .map((i) => clean(cells[i].textContent))
        .join("|");
      const color = (
        r.getAttribute("bgcolor") ||
        cells[0].getAttribute("bgcolor") ||
        ""
      ).toLowerCase();
      // The official form uses white for electives, blue-gray for required classes.
      const pool = locked
        ? null
        : ["white", "#ffffff", "#fff"].includes(color) ||
            getComputedStyle(cells[0]).backgroundColor === "rgb(255, 255, 255)"
          ? 1
          : getComputedStyle(cells[0]).backgroundColor ===
                "rgb(238, 242, 251)" || /必修/.test(cells[6].textContent)
            ? 0
            : null;
      const material = books[0];
      const options = material
        ? [...material.options]
            .filter((o) => !o.disabled)
            .map((o) => o.text.trim())
            .filter(Boolean)
        : [];
      const selected = material?.selectedOptions[0]?.text.trim() || "";
      return {
        choice,
        field,
        material,
        meta: {
          key,
          pool,
          locked,
          disabled,
          ambiguous,
          checked: !!choice?.checked || locked,
          score: field?.value.trim() || "",
          options,
          selected,
          limit: field?.maxLength ?? -1,
          materialDisabled: !!material?.disabled,
        },
      };
    });
  const paged =
    !!form &&
    [...form.querySelectorAll("a,button")].some(
      (b) =>
        visible(b) &&
        /^(下[一]?页|上[一]?页|尾页|末页)$/.test(clean(b.innerText)),
    );
  const safeAction =
    !!form &&
    form.method === "post" &&
    new URL(form.action).origin === location.origin &&
    /\/student\/glxk\/xqxk\/xqxk_kclist\.aspx$/i.test(
      new URL(form.action).pathname,
    );
  const actionable =
    safeAction &&
    buttons.length === 1 &&
    buttons[0].id === "ContentPlaceHolder1_Button1" &&
    !buttons[0].hasAttribute("formaction") &&
    !paged &&
    controls.length > 0 &&
    controls.every((c) => !c.meta.ambiguous) &&
    !/第[三3]轮/.test(info);
  const snapshot = {
    rows: controls.map((c) => c.meta),
    info,
    actionable,
    paged,
  };
  if (cmd.op === "inspect") return snapshot;
  const reject = (blocked) => ({ blocked });
  const canonical = (value) =>
    JSON.stringify(value, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    );
  if (
    cmd.op !== "submit" ||
    !actionable ||
    canonical(snapshot) !== canonical(JSON.parse(cmd.expected))
  )
    return reject("教务页面或投分状态已变，未提交。请重新同步。");
  const picks = new Map(cmd.picks.map((p) => [p.id, p]));
  if (!picks.size || picks.size !== cmd.picks.length)
    return reject("投分清单无效");
  for (const [id, p] of picks) {
    const c = controls[id];
    if (
      !c ||
      c.meta.disabled ||
      c.meta.locked ||
      !Number.isSafeInteger(p.score) ||
      p.score < 1
    )
      return reject("选中班级或分数已失效。");
    if (c.meta.limit > 0 && String(p.score).length > c.meta.limit)
      return reject("分值超过教务输入限制。");
    if (
      c.material &&
      (!c.meta.options.includes(p.material) ||
        (c.material.disabled && p.material !== c.meta.selected))
    )
      return reject("教材方式已发生变化。");
  }
  const originalAction = form.action;
  const before = controls.map((c) => [
    c.choice?.checked,
    c.field?.value,
    c.material?.selectedIndex,
  ]);
  const rollback = () =>
    controls.forEach(({ choice, field, material }, i) => {
      if (choice) choice.checked = before[i][0];
      if (field) field.value = before[i][1];
      if (material) material.selectedIndex = before[i][2];
    });
  try {
    // Invoke the official radio handlers so their own mutually exclusive state is updated.
    for (const [id, p] of picks)
      if (!controls[id].choice.checked) controls[id].choice.click();
    for (const [id, c] of controls.entries()) {
      if (c.meta.locked || c.meta.disabled) continue;
      const p = picks.get(id);
      c.choice.checked = !!p;
      const value = p ? String(p.score) : "";
      if (c.field.value !== value) {
        c.field.value = value;
        for (const ev of ["input", "change", "blur"])
          c.field.dispatchEvent(new Event(ev, { bubbles: true }));
      }
      if (c.material && !c.material.disabled) {
        const desired = p ? p.material : "";
        if (c.material.selectedOptions[0]?.text.trim() !== desired) {
          const idx = [...c.material.options].findIndex(
            (o) => !o.disabled && o.text.trim() === desired,
          );
          if (idx === -1) throw Error();
          c.material.selectedIndex = idx;
          c.material.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    }
    for (const [id, c] of controls.entries()) {
      const p = picks.get(id);
      if (c.meta.locked || c.meta.disabled) {
        if (
          c.choice?.checked !== before[id][0] ||
          c.field?.value !== before[id][1] ||
          c.material?.selectedIndex !== before[id][2]
        )
          throw Error();
        continue;
      }
      if (
        !c.choice.isConnected ||
        !c.field.isConnected ||
        c.choice.checked !== !!p ||
        (p &&
          (c.field.value !== String(p.score) ||
            !c.field.validity.valid ||
            c.field.disabled ||
            c.choice.disabled)) ||
        (p &&
          c.material &&
          c.material.selectedOptions[0]?.text.trim() !== p.material) ||
        (!p &&
          (Number(c.field.value) > 0 ||
            (c.material &&
              !c.material.disabled &&
              c.material.selectedOptions[0]?.text.trim())))
      )
        throw Error();
    }
    if (
      !buttons[0].isConnected ||
      buttons[0].disabled ||
      buttons[0].form !== form ||
      !table.isConnected ||
      form.action !== originalAction ||
      form.method !== "post"
    )
      throw Error();
  } catch {
    rollback();
    return reject("回填校验未通过，没有点击提交。请重新同步。");
  }
  buttons[0].click();
  return { clicked: true };
}
export function totals(info) {
  const matches = [
    ...String(info)
      .replace(/\s/g, "")
      .matchAll(
        /(必修|选修)课积分[:：]总分(\d{1,5})分[,，]当前可用积分[:：](\d{1,5})分/g,
      ),
  ];
  return ["必修", "选修"].map((name) => {
    const rows = matches.filter((m) => m[1] === name);
    return rows.length === 1
      ? { total: +rows[0][2], available: +rows[0][3] }
      : null;
  });
}
export function mapForm(snapshot, records) {
  if (!snapshot || snapshot.rows.length !== records.length) return null;
  const groups = new Map();
  const funds = totals(snapshot.info);
  const editable = [0, 0];
  const rules = {
    live: true,
    locked: [],
    disabled: [],
    free: [],
    totals: funds.map((f) => f?.total ?? null),
    available: funds.map((f) => f?.available ?? null),
    pools: {},
    materials: {},
    limits: {},
  };
  const scores = {},
    materials = {},
    selected = [];
  for (const [i, row] of snapshot.rows.entries()) {
    const r = records[i];
    const key = [
      r.course_name,
      r.course_type,
      r.teacher,
      r.hours + "/" + r.credit,
      r.time_info,
      r.notes,
    ]
      .map((x) => String(x || "").replace(/\s+/g, ""))
      .join("|");
    if (row.key !== key) return null;
    const code =
      r.kcdm && r.kcdm !== "unknown" ? r.kcdm : "name:" + r.course_name;
    if (!groups.has(code)) groups.set(code, groups.size);
    const g = groups.get(code);
    if (row.locked) rules.locked.push(i);
    if (row.disabled) rules.disabled.push(i);
    if (row.pool != null) {
      if (rules.pools[g] != null && rules.pools[g] !== row.pool) return null;
      rules.pools[g] = row.pool;
    }
    if (row.options.length)
      rules.materials[i] = row.materialDisabled
        ? [row.selected].filter(Boolean)
        : row.options;
    if (row.limit > 0) rules.limits[i] = row.limit;
    if (row.checked && !row.disabled) {
      selected.push(i);
      if (!row.locked && row.score && row.score !== "0") {
        if (!/^\d{1,5}$/.test(row.score) || row.pool == null) return null;
        scores[g] = row.score;
        editable[row.pool] += Number(row.score);
      }
      if (row.selected) materials[g] = row.selected;
    }
  }
  // Existing editable points can be redistributed. Reservations outside this form cannot.
  rules.caps = funds.map((f, i) =>
    f && f.available <= f.total
      ? Math.min(f.total, f.available + editable[i])
      : null,
  );
  return { rules, selected, draft: { scores, materials } };
}
