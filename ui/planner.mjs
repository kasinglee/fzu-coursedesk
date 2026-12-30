import { $, esc, icon } from "./common.mjs";
import { renderBidPanel } from "./bid-panel.mjs";
import { drawPeer } from "./peer.mjs";

export function editSide(s) {
  return (
    s.duo?.profiles.findIndex(
      (p) => p?.account === s.account.id && p.sheet === s.current,
    ) ?? -1
  );
}
export function plannerHeader(s) {
  const pair = s.view === "duo",
    planner = pair || s.view === "board";
  const panel = planner && s.bidding;
  const modes = $("#modes");
  $(".shell").classList.toggle("is-editing", !!panel);
  modes.hidden = !planner;
  modes.innerHTML = planner
    ? `<div class="segments row" role="group" aria-label="课表人数">
    <button data-act="single" aria-pressed="${!pair}" class="${!pair ? "active" : ""}">${icon("user", 14)}单人</button>
    <button data-act="duo" data-id="duo" aria-pressed="${pair}" class="${pair ? "active" : ""}">${icon("people", 15)}双人</button>
    </div><button class="edit-toggle ${panel ? "active" : ""}" aria-pressed="${!!panel}" aria-controls="editor" data-act="toggleBid" data-id="bid" title="${panel ? "收起投分面板" : "选班、填写积分并核对提交"}">${icon("bid", 15)}${panel ? "收起投分" : "投分选课"}</button>`
    : "";
  if (!panel) return;
  const i = pair ? editSide(s) : -1;
  const label = pair
    ? i < 0
      ? "当前账号"
      : i === 0
        ? "编辑左侧"
        : "编辑右侧"
    : "正在编辑";
  $("#account").insertAdjacentHTML(
    "afterbegin",
    `<span class="edit-label ${i === 1 ? "mint" : "blue"}">${label}</span>`,
  );
}
export function drawEditor(s, keep) {
  const target = $("#editor"),
    pair = s.view === "duo";
  drawPeer(s, pair ? editSide(s) : -1, keep);
  target.hidden = !s.bidding || !(pair || s.view === "board");
  if (target.hidden) {
    target.replaceChildren();
    return;
  }

  const index = pair ? editSide(s) : -1;
  const choose =
    pair && s.duo && !(index >= 0 && s.duo.profiles[1])
      ? s.duo.profiles
          .map((p, i) =>
            p
              ? `<button class="edit-person ${i ? "mint" : "blue"}" data-act="editFor" data-id="${i}" aria-pressed="${i === index}" ${i === index ? "disabled" : ""}><i>${i ? "右" : "左"}</i><span class="cut">${esc(p.name)}</span>${i === index ? icon("check", 14) : ""}</button>`
              : "",
          )
          .join("")
      : "";
  renderBidPanel(target, s, keep, {
    before: choose
      ? `<div class="row editor-people" aria-label="投分账号">${choose}</div>`
      : "",
    notice:
      pair && index < 0
        ? `<p class="panel muted">${s.duo ? "请选择上方要编辑的账号和课表。" : "正在载入双人课表…"}</p>`
        : "",
  });
  $("#search").disabled = !s.catalog || (pair && index < 0);
  if (s.catalog) $("#term").textContent = s.catalog.term || "本地课程";
}
