import { $, searchText } from "./common.mjs";
import { bindBidPanel, renderBidPanel } from "./bid-panel.mjs";
import { accountBadge } from "./accounts.mjs";

const drawList = (p, keep = true) => renderBidPanel($("#peer-editor"), p, keep);
export function drawPeer(s, index, keep) {
  const peerIndex = 1 - index;
  const profile =
    index >= 0 && s.bidding && s.view === "duo" && s.duo?.profiles[peerIndex];
  const panel = $("#peer-panel");
  const shell = $(".shell");
  shell.classList.toggle("twins", !!profile);
  shell.classList.toggle("on-right", !!profile && index === 1);
  panel.hidden = !profile;
  if (!profile) {
    $("#peer-editor").replaceChildren();
    return;
  }
  const isRight = peerIndex === 1;
  panel.dataset.side = isRight ? "right" : "left";
  $("#editor").closest("aside").dataset.side = isRight ? "left" : "right";
  const account = s.accounts.find((a) => a.id === profile.account);
  $("#peer-account").dataset.id = String(peerIndex);
  $("#peer-account").innerHTML =
    `<span class="edit-label ${isRight ? "mint" : "blue"}">${isRight ? "编辑右侧" : "编辑左侧"}</span>${accountBadge({ account })}`;
  const data = s.duo.peer;
  const search = $("#peer-search");
  if (
    !data ||
    data.account.id !== account.id ||
    data.current !== profile.sheet
  ) {
    search.value = "";
    search.disabled = true;
    $("#peer-editor").innerHTML =
      `<div class="center"><p>正在对照历史课表</p><button data-act="editFor" data-id="${peerIndex}">切换并编辑</button></div>`;
    s.peerState = null;
    return;
  }
  const prior = s.peerState;
  const p = (s.peerState =
    prior?.account.id === account.id && prior.current === data.current
      ? prior
      : {
          peer: true,
          scope: "all",
          filter: "all",
          query: "",
          expanded: new Set(),
        });
  if (p.source !== data) {
    Object.assign(p, data, { source: data });
    p.terms = p.catalog?.rows.map(searchText);
    p.chosen = new Set(p.plan?.selected);
    p.clash = new Set(p.plan?.conflicts.flatMap((c) => [c.a, c.b]));
    const first = p.bid?.groups.findIndex((g) => !g.locked && g.pool === 0);
    if (p !== prior && first >= 0) p.expanded.add(first);
  }
  p.account = account;
  p.index = peerIndex;
  p.connected = !!p.current && s.connections[account.id] === p.current;
  search.disabled = !p.catalog;
  search.value = p.query;
  drawList(p, keep && p === prior);
}

// A direct edit is scoped to the corresponding account and sheet. Dialogs
// that can submit a change first bring that account into focus for review.
export function peerControls(s, actions, update) {
  const panel = $("#peer-panel");
  const controls = bindBidPanel(
    $("#peer-editor"),
    () => s.peerState,
    update,
    drawList,
  );
  const handle = async (name, id) => {
    const p = s.peerState;
    if (!p || panel.hidden) return;
    if (Object.hasOwn(controls, name)) return controls[name](id);
    switch (name) {
      case "disconnect":
        await window.courses.disconnect({ account: p.account.id });
        return;
      default:
        await actions.editFor(p.index);
        if (s.account.id !== p.account.id || s.current !== p.current)
          throw Error("请核对当前账号和课表后重试。");
        await actions[name]?.(id);
    }
  };
  $("#peer-search").addEventListener("input", (e) => {
    if (!s.peerState) return;
    s.peerState.query = e.target.value.toLowerCase();
    drawList(s.peerState, false);
  });
  return handle;
}
