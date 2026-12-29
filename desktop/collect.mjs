export const loginUrl = "https://jwcjwxt2.fzu.edu.cn:82/login.htm";
export function allowed(url) {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      (u.hostname === "fzu.edu.cn" || u.hostname.endsWith(".fzu.edu.cn"))
    );
  } catch {
    return false;
  }
}
export function isPortal(url) {
  return (
    allowed(url) && /^jwcjwxt\d*\.fzu\.edu\.cn$/.test(new URL(url).hostname)
  );
}
const pages = {
  textbook: "/student/jscp/jc_view.aspx",
  syllabus: "/pyfa/jxdg/teachingprogram_view.aspx",
  plan: "/pyfa/skjh/teachingplan_view.aspx",
};
export function detailUrl(base, link, field) {
  if (!isPortal(base) || !link) return null;
  try {
    const url = new URL(link, base);
    if (
      url.origin !== new URL(base).origin ||
      !allowed(url) ||
      (url.pathname.toLowerCase() !== pages[field] &&
        !(
          field === "textbook" &&
          url.pathname.toLowerCase() === "/student/glxk/xqxk/jc_view.aspx"
        ))
    )
      return null;
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}
async function readHtml(session, url, signal) {
  const res = await session.fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    credentials: "include",
    redirect: "error",
    cache: "no-store",
  });
  if (!res.ok || !res.body) throw Error("详情读取失败");
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw Error("页面过大");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const header = res.headers.get("content-type") || "";
  const charset = /charset\s*=\s*['"]?([\w-]+)/i.exec(
    header + " " + bytes.subarray(0, 2048).toString("latin1"),
  )?.[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
// Only links on the displayed table are used. Session values stay in the isolated window.
export async function collect({
  engine,
  session,
  html,
  base,
  signal,
  progress,
  withDetails,
}) {
  const records = await engine.run("table", { html });
  const work = new Map();
  let failed = 0,
    done = 0;
  for (const row of records) {
    if (withDetails)
      for (const [field, href] of Object.entries(row.links)) {
        if (!href) continue;
        const url = detailUrl(base, href, field);
        if (!url) {
          failed++;
          continue;
        }
        if (!work.has(url)) work.set(url, []);
        work.get(url).push({ row, field });
      }
    delete row.links;
  }
  const report = () =>
    progress({ rows: records.length, done, total: work.size, failed });
  report();
  const queue = work.entries();
  async function worker() {
    for (const [url, targets] of queue) {
      signal.throwIfAborted();
      try {
        const html = await readHtml(session, url, signal);
        const value = await engine.run("parseDetail", { html });
        for (const { row, field } of targets) row[field] = value;
      } catch (e) {
        signal.throwIfAborted();
        if (e.message.includes("登录已过期")) throw e;
        failed++;
      }
      done++;
      report();
    }
  }
  await Promise.all([worker(), worker()]);
  signal.throwIfAborted();
  return {
    data: { scrape_time: new Date().toLocaleString("sv-SE"), courses: records },
    failed,
  };
}
