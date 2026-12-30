import fs from "node:fs";
const read = (file) =>
  JSON.parse(fs.readFileSync("artifacts/" + file + ".json", "utf8"));
const series = {};
for (const run of [1, 2, 3])
  for (const t of read("perf-" + run).tests) {
    const a = (series[t.name] ??= [[], []]);
    a[0].push(...t.raw[0]);
    a[1].push(...t.raw[1]);
  }
const channels = read("channels-240");
for (const [k, s] of Object.entries(channels))
  series[k] = [s.previous, s.current];
const desktop = read("desktop-240");
for (const k of ["readyMs", "privateMiB", "rustMiB", "engines", "processes"])
  series[k] = ["previous", "current"].map((variant) =>
    desktop.filter((r) => r.variant === variant).map((r) => r[k]),
  );
const stat = (v) => {
  const x = v.toSorted((a, b) => a - b);
  return [
    (x[Math.ceil(x.length / 2) - 1] + x[Math.floor(x.length / 2)]) / 2,
    x[Math.ceil(x.length * 0.95) - 1],
  ];
};
let report = {};
for (const [k, pair] of Object.entries(series)) {
  const [[a, p], [b, q]] = pair.map(stat);
  report[k] = { n: pair[0].length, a, b, p, q, gain: 100 * (1 - b / a) };
}

fs.writeFileSync("artifacts/summary-240.json", JSON.stringify(report, null, 2));
const names = {
  readyMs: "启动至课表和编辑器就绪",
  privateMiB: "双人总私有工作集（MiB）",
  rustMiB: "其中 Rust 私有工作集（MiB）",
  engines: "Rust 进程数",
  processes: "总进程数",
  uiScore: "界面改分至积分余额 DOM 刷新",
  editScore: "保存改分",
  switchClass: "换班并保存",
  switchWeek: "切换周次并保存",
  compare: "完整双人对照",
  reopen: "重新打开当前课表",
  otherProfile: "未打开的另一个账号的预选",
  plan: "单周排课",
  listFiltered: "轮换关键词筛选",
  "sdk.listFiltered": "轮换关键词筛选",
};
const fmt = (n) => n.toFixed(3);
const rows = (keys) =>
  keys
    .map((k) => {
      const { a, b, p, q, n, gain } = report[k];
      const change =
        Math.abs(gain) < 0.05
          ? "持平"
          : (gain > 0 ? "下降 " : "上升 ") + Math.abs(gain).toFixed(1) + "%";
      return [
        "|",
        names[k] || k.replace("sdk.", ""),
        "|",
        n,
        "|",
        fmt(a),
        "→",
        fmt(b),
        "|",
        change,
        "|",
        n > 10 ? fmt(p) + " → " + fmt(q) : "—",
        "|",
      ].join(" ");
    })
    .join("\n");
const head =
  "| 项目 | 每版次数 | 中位数 2.3.10 → 2.4.0 | 中位数变化 | P95 2.3.10 → 2.4.0 |\n|---|---:|---:|---:|---:|\n";
const keys = Object.keys(report);
fs.writeFileSync(
  "artifacts/tables-240.md",
  [
    "### 界面与 MCP 客户端",
    head + rows(keys.filter((k) => k === "uiScore" || k.startsWith("sdk."))),
    "### 启动和进程资源",
    head + rows(["readyMs", "privateMiB", "rustMiB", "engines", "processes"]),
    "### 本机命令层",
    head +
      rows(
        keys.filter(
          (k) =>
            !k.startsWith("sdk.") &&
            ![
              "readyMs",
              "privateMiB",
              "rustMiB",
              "engines",
              "processes",
              "uiScore",
            ].includes(k),
        ),
      ),
  ].join("\n\n") + "\n",
);
