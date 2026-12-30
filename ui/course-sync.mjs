import { $, esc, toast, teacher, when } from "./common.mjs";

const kind = (model, row) => {
  const pool = model.bid.groups[row.group].pool;
  return (pool === 0 ? "必修" : "选修") + "/" + (row.type || "其他");
};

function models(s) {
  const d = s.duo;
  if (s.view !== "duo" || !d?.peer || d.differentTerms) return;
  const pair = d.profiles.map((p) =>
    p?.account === s.account.id ? s : d.peer,
  );
  if (
    pair.some(
      (m, i) =>
        !m?.catalog ||
        !m.bid ||
        !m.current ||
        m.account.id !== d.profiles[i]?.account ||
        m.current !== d.profiles[i]?.sheet,
    )
  )
    return;
  return pair;
}
const identity = (pair) =>
  JSON.stringify(pair.map((m) => [m.account.id, m.current]));
export function checkLink(s) {
  if (!s.courseLink) return;
  const pair = models(s);
  if (!pair || identity(pair) !== s.courseLink.identity) s.courseLink = null;
}

// The engine resolves classes against the live, isolated account slots.
const copyPlan = (source, target, types, before) =>
  window.courses.copyPlan({
    from: source.current,
    to: target.current,
    types: [...types],
    before: before ? [...before] : null,
  });

export async function followChange(s, owner, before) {
  checkLink(s);
  const link = s.courseLink;
  if (!link) return;
  const pair = models(s);
  const source = pair[link.from],
    target = pair[1 - link.from];
  if (
    owner.account.id !== source.account.id ||
    owner.current !== source.current
  )
    return;
  return { target, ...(await copyPlan(source, target, link.types, before)) };
}

export function syncDialog(s, show, close, save, draw) {
  const pair = models(s);
  if (!pair)
    return show(
      "confirm",
      "同步课程",
      "请先选择同一学期的两份当前课表，并进入其中一个账号的编辑界面。",
      '<button class="right" data-act="close">知道了</button>',
    );
  const id = identity(pair);
  const categories = [
    ...new Set(pair.flatMap((m) => m.catalog.rows.map((r) => kind(m, r)))),
  ].sort();
  let from = s.courseLink?.from ?? 0,
    live = !!s.courseLink;
  const types = new Set(s.courseLink?.types || categories);
  const button = (name, label, active = false) =>
    `<button type="button" data-sync="${esc(name)}" aria-pressed="${active}">${label}</button>`;
  const modal = $("#modal");
  show(
    "course-copy",
    "同步课程",
    '<div class="copy-options"></div><div class="copy-preview"></div>',
    `${s.courseLink ? '<button class="danger flat" data-sync="stop">停止实时同步</button>' : ""}<button class="right" data-act="close">取消</button><button data-sync="apply" class="primary"></button>`,
    "仅更新目标账号的本地预选，保留投分和教材设置。不会提交到教务系统。",
  );
  let serial = 0;
  const render = async () => {
    const source = pair[from],
      target = pair[1 - from];
    const ticket = ++serial;
    const submit = modal.querySelector('[data-sync="apply"]');
    submit.disabled = true;
    let result;
    try {
      result = await copyPlan(source, target, types);
    } catch (e) {
      if (ticket === serial && modal.classList.contains("course-copy")) {
        close();
        toast(e.message, true);
      }
      return;
    }
    if (ticket !== serial || !modal.open || !modal.contains(submit)) return;
    const name = (i) => esc(pair[i].account.name);
    const group = (pool) => {
      const groupTypes = categories.filter((t) => t.startsWith(pool + "/"));
      if (!groupTypes.length) return "";
      return `<div class="copy-group">${button(
        pool,
        pool,
        groupTypes.every((t) => types.has(t)),
      )}<div>${groupTypes.map((t) => button(t, esc(t.split("/").slice(1).join("/")), types.has(t))).join("")}</div></div>`;
    };
    modal.querySelector(".copy-options").innerHTML =
      `<div class="row copy-head"><b>课程类别</b>${button("all", "全部", types.size === categories.length)}<div class="right row">${button("once", "单次同步", !live)}${button("live", "实时同步", live)}</div></div>
      ${group("必修")}${group("选修")}
      <div class="copy-direction">
      <b class="blue cut">左　${name(0)}</b>
      <div class="row">${button("forward", '<span aria-label="从左到右">→</span>', from === 0)}${button("back", '<span aria-label="从右到左">←</span>', from === 1)}</div>
      <b class="mint cut">${name(1)}　右</b></div>
      <p class="muted">${live ? "立即同步，之后跟随来源的选班、换班和取消预选。离开双人课表或切换账号、课表后停止。" : "只新增或替换匹配的班次，保留目标账号的其他课程。"}</p>
      <div class="row"><b>${name(from)} → ${name(1 - from)}</b><span class="right muted">将修改 ${result.count} 门</span></div>`;
    modal.querySelector(".copy-preview").innerHTML =
      result.details
        .map(
          ({ row, status, apply, old }) =>
            `<div class="row"><div class="grow"><b>${esc(row.name)}</b><div class="muted">${old ? esc(teacher(old)) + " → " : ""}${esc(teacher(row))}　${esc([...new Set(row.meetings.map(when))].join("、"))}</div></div><span class="${apply ? "link" : "muted"}">${status}</span></div>`,
        )
        .join("") || '<p class="muted">所选类别暂无预选课程</p>';
    const apply = modal.querySelector('[data-sync="apply"]');
    apply.disabled = !types.size || (!live && !result.count);
    apply.textContent = live
      ? s.courseLink
        ? "更新实时同步"
        : "开启实时同步"
      : `同步 ${result.count} 门`;
    modal.querySelectorAll("[data-sync]").forEach(
      (el) =>
        (el.onclick = async () => {
          const action = el.dataset.sync;
          if (action === "stop") {
            s.courseLink = null;
            close();
            draw(s);
            toast("已停止实时同步");
            return;
          }
          if (action === "apply") {
            const current = models(s);
            if (
              !current ||
              identity(current) !== id ||
              current.some((m, i) => m.plan !== snapshots[i])
            ) {
              close();
              toast("课表已变化，请重新核对", true);
              return;
            }
            apply.disabled = true;
            close();
            s.courseLink = null;
            if (result.count && !(await save(target, result.selected))) return;
            if (live) s.courseLink = { identity: id, from, types };
            checkLink(s);
            draw(s);
            toast(
              (s.courseLink ? "实时同步已开启 · " : "") +
                "已同步 " +
                result.count +
                " 门" +
                (target.plan.conflicts.length ? "，请检查课表冲突" : ""),
            );
            return;
          }
          if (action === "once" || action === "live") live = action === "live";
          else if (action === "forward" || action === "back")
            from = Number(action === "back");
          else {
            const list = categories.filter(
              (t) =>
                action === "all" || t === action || t.startsWith(action + "/"),
            );
            const remove = list.every((t) => types.has(t));
            for (const t of list) remove ? types.delete(t) : types.add(t);
          }
          render();
        }),
    );
  };
  const snapshots = pair.map((m) => m.plan);
  render();
}
