import { esc, icon } from "./common.mjs";

export function showResults(s, show, reply) {
  const receipt = s.sync?.receipt;
  const verified = receipt?.state === "matched";
  const mismatch = receipt?.state === "different";
  const waiting = receipt && !receipt.checked;
  let title, message;
  if (!receipt) {
    title = "上次同步的教务记录";
    message =
      "这里显示学校页面当时的勾选和中选状态。本地尚未提交的预选可在投分栏查看。";
  } else if (verified) {
    title = "本次提交与学校记录一致";
    message =
      "已重新读取教务记录。投分结果仍需等待学校公布，已中选的课程会单独标明。";
  } else {
    title = mismatch ? `${receipt.count} 项与学校记录不同` : "本次提交待核对";
    message = waiting
      ? "暂时没有读到可核对的学校记录。请先查看学校原页或重新同步，避免重复提交。"
      : "请核对差异，必要时重新同步。系统不会自动补交或重复提交。";
  }
  const entries = receipt
    ? receipt.results || receipt.desired.map((wanted) => ({ wanted }))
    : (s.rules.original || []).flatMap(([key, checked, score, material], i) => {
        if (!checked) return [];
        const [name, , teacher, , time] = key.split("|");
        return [
          {
            found: {
              name,
              teacher,
              time,
              status: s.rules.locked?.includes(i) ? "won" : "selected",
              score,
              material,
            },
          },
        ];
      });
  const format = (r) =>
    r
      ? r.status === "absent"
        ? "未选"
        : [
            r.status === "won"
              ? "已中选"
              : r.score
                ? r.score + " 分"
                : "已勾选",
            r.material,
          ]
            .filter(Boolean)
            .join(" · ")
      : "未确认";
  const rows = entries
    .map(({ wanted, found, issue }) => {
      const r = found || wanted;
      return `<article class="receipt-line">
      <div class="grow"><b>${esc(r.name)}</b><p>${esc([r.teacher, r.time].filter(Boolean).join(" · "))}</p></div>
      <div class="receipt-values">${receipt ? `<small>提交方案　${esc(wanted ? format(wanted) : "未选")}</small>` : ""}
      <b>学校记录　${esc(format(found))}</b>
      ${issue ? `<p class="danger">${esc(issue)}</p>` : ""}</div>
    </article>`;
    })
    .join("");
  const time = receipt?.checked || receipt?.attempt || s.sync?.refreshed;
  const sub = [
    s.account.name,
    s.account.number ? "尾号 " + s.account.number.slice(-4) : "",
    s.catalog.term,
    time
      ? (waiting ? "提交于 " : "读取于 ") +
        new Date(time).toLocaleString("zh-CN")
      : "",
  ]
    .filter(Boolean)
    .map(esc)
    .join("　");
  const enrolled = entries.filter((e) => e.found?.status === "won").length;
  const selected = entries.filter((e) => e.found?.status === "selected").length;
  show(
    `receipt${reply ? " after-submit" : ""}`,
    "已选课结果",
    `<section class="receipt-status ${verified ? "matched" : receipt ? "pending" : ""}">
      <b class="row">${icon(verified ? "good" : receipt ? "warn" : "list")}${esc(title)}</b>
      <p>${esc(message)}</p></section>
      ${waiting ? "" : `<div class="receipt-totals">学校已勾选 ${selected} 门　已中选 ${enrolled} 门</div>`}
      ${rows || '<p class="muted">学校页面暂无已选记录。</p>'}`,
    `${reply?.embedded ? '<button data-act="schoolOriginal">查看学校原页</button>' : ""}
    ${receipt && !verified ? '<button class="link" data-act="checkAgain">重新同步核对</button>' : ""}
    <button class="primary right" data-act="close">完成</button>`,
    sub,
  );
}
