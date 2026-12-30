import { esc, icon } from "./common.mjs";

let sequence = 0;

// Keep the field's value + change event contract. The list lives in the
// browser's top layer, even inside a scrolling course card or a modal.
export function picker({
  label,
  items,
  value,
  id,
  data = "",
  className = "",
  prefix = "",
}) {
  const uid = "options-" + ++sequence;
  const [selected, caption] = items.find(([v]) => v === value) || items[0];
  return `<button type="button" class="picker ${className}" role="combobox"
      ${id ? `id="${id}"` : ""} ${data} value="${esc(selected)}"
      aria-label="${esc(label)}" aria-controls="${uid}" aria-expanded="false"
      aria-haspopup="listbox" popovertarget="${uid}" style="anchor-name:--${uid}">
      ${prefix}<span class="cut picker-value" title="${esc(caption)}">${esc(caption)}</span>${icon("down", 14)}
    </button>
    <div class="picker-menu" role="listbox" popover="auto" id="${uid}" style="position-anchor:--${uid}" aria-label="${esc(label)}">
      ${items.map(([v, text], i) => `<div role="option" id="${uid}-${i}" data-value="${esc(v)}" aria-selected="${v === selected}"><span>${esc(text)}</span>${icon("check", 15)}</div>`).join("")}
    </div>`;
}

function highlight(menu, option) {
  const field = menu.previousElementSibling;
  menu.querySelector(".highlight")?.classList.remove("highlight");
  option.classList.add("highlight");
  field.setAttribute("aria-activedescendant", option.id);
  const top = option.offsetTop;
  if (top < menu.scrollTop + 5) menu.scrollTop = top - 5;
  else if (top + option.offsetHeight > menu.scrollTop + menu.clientHeight - 5)
    menu.scrollTop = top + option.offsetHeight - menu.clientHeight + 5;
}

function commit(option) {
  const menu = option.parentElement;
  const field = menu.previousElementSibling;
  menu.hidePopover();
  field.focus({ preventScroll: true });
  if (
    field.value === option.dataset.value &&
    !field.classList.contains("uses-default")
  )
    return;
  menu
    .querySelector('[aria-selected="true"]')
    .setAttribute("aria-selected", "false");
  option.setAttribute("aria-selected", "true");
  field.value = option.dataset.value;
  const caption = field.querySelector(".picker-value");
  caption.title = caption.textContent = option.firstElementChild.textContent;
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

export function bindPickers() {
  document.addEventListener(
    "beforetoggle",
    ({ target: menu, newState }) => {
      if (!menu.matches(".picker-menu")) return;
      const field = menu.previousElementSibling;
      const open = newState === "open";
      field.setAttribute("aria-expanded", String(open));
      if (!open) {
        field.removeAttribute("aria-activedescendant");
        return;
      }
      requestAnimationFrame(() => {
        if (menu.matches(":popover-open"))
          highlight(menu, menu.querySelector('[aria-selected="true"]'));
      });
    },
    true,
  );
  document.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".picker-menu")) e.preventDefault();
  });
  document.addEventListener("click", (e) => {
    const option = e.target.closest(".picker-menu [role=option]");
    if (option) commit(option);
  });
  document.addEventListener("keydown", (e) => {
    const field = e.target.closest(".picker");
    if (!field || e.isComposing || e.ctrlKey || e.metaKey) return;
    const menu = field.popoverTargetElement;
    const open = menu.matches(":popover-open");
    const key = e.key;
    if (key === "Tab") {
      if (open) menu.hidePopover();
      return;
    }
    if (open && ["Escape", "Enter", " "].includes(key)) {
      e.preventDefault();
      if (key === "Escape") menu.hidePopover();
      else
        commit(
          menu.querySelector(".highlight") ||
            menu.querySelector('[aria-selected="true"]'),
        );
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
    e.preventDefault();
    if (!open) {
      menu.showPopover({ source: field });
      return;
    }
    const items = [...menu.children];
    const index = items.findIndex((el) => el.classList.contains("highlight"));
    const next =
      key === "Home"
        ? 0
        : key === "End"
          ? items.length - 1
          : index + (key === "ArrowUp" ? -1 : 1);
    highlight(menu, items[Math.max(0, Math.min(next, items.length - 1))]);
  });
}
