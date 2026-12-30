import { bidPage, toggleGroup } from "./bid.mjs";

// Both sides use this panel. Account ownership decides where to save.
// The physical side is only a layout hint and may change during a swap.
export function renderBidPanel(
  root,
  model,
  keep = true,
  { before = "", notice = "" } = {},
) {
  const same = root.dataset.owner === model.account.id;
  const top = keep && same ? root.querySelector(".bidlist")?.scrollTop || 0 : 0;
  const focused =
    same && root.contains(document.activeElement)
      ? document.activeElement
      : null;
  root.dataset.owner = model.account.id;
  root.innerHTML = before + (notice || bidPage(model));
  const list = root.querySelector(".bidlist");
  if (list) list.scrollTop = top;
  if (focused?.matches("[data-score]")) {
    const input = root.querySelector(`[data-score="${focused.dataset.score}"]`);
    input?.focus({ preventScroll: true });
    input?.setSelectionRange(focused.selectionStart, focused.selectionEnd);
  }
}

export function bindBidPanel(root, owner, update, redraw) {
  function draftInput(e) {
    const p = owner();
    const score = e.target.matches("[data-score]");
    if (
      !p ||
      (score
        ? e.type !== "input"
        : e.type !== "change" || !e.target.matches("[data-material]"))
    )
      return;
    const group = score ? e.target.dataset.score : e.target.dataset.material;
    const key = score ? "scores" : "materials";
    const value = e.target.value;
    update(() => ({ field: { key, group: +group, value } }), score, p);
  }
  // Let the user replace the entire number while typing. Restore the engine's
  // default when an empty required field loses focus.
  root.addEventListener("focusout", ({ target }) => {
    if (!target.matches("[data-score]:enabled") || target.value !== "") return;
    const entry = owner()?.bid?.groups[target.dataset.score];
    if (entry?.pool === 0 && !entry.free) target.value = "1";
  });
  root.addEventListener("input", draftInput);
  root.addEventListener("change", draftInput);
  return {
    choose(id) {
      const p = owner(),
        group = p.catalog.rows[+id].group;
      if (p.chosen.has(+id) && p.bid.groups[group].chosen.length === 1) return;
      return update(
        () => ({ gesture: { op: "choose", classId: +id } }),
        false,
        p,
      );
    },
    unpick(group) {
      return update(
        () => ({ gesture: { op: "unpick", group: +group } }),
        false,
        owner(),
      );
    },
    expand: (g) => toggleGroup(owner(), +g, root),
    unfold() {
      const p = owner();
      const groups = [...root.querySelectorAll(".bidgroup")].map(
        (el) => +el.dataset.g,
      );
      const collapse = groups.every((g) => p.expanded.has(g));
      for (const g of groups)
        collapse ? p.expanded.delete(g) : p.expanded.add(g);
      redraw(p, false);
    },
    scope(key) {
      const p = owner();
      p.scope = key;
      redraw(p, false);
    },
  };
}
