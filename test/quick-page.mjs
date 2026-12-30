import { fixture } from "./enroll-page.mjs";
import { table } from "./fixtures.mjs";
import { webContents, nativeImage } from "electron";
export function campus(req, options = {}) {
  const u = new URL(req.url);
  const page = (s) =>
    new Response(s, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  if (u.pathname === "/login.htm")
    return page(
      `<form method="post" action="/logincheck.asp" id=loginForm><input type=text id=UserName name=muser><input id=passWord type=password name=passwd required><input id=Verifycode><img id=yzm_pic src="/plus/verifycode.asp"><button type=submit id=login_btn>登录</button></form>`,
    );
  if (u.pathname === "/plus/verifycode.asp") {
    options.images = (options.images || 0) + 1;
    if (options.offline) return new Response("", { status: 503 });
    const b = Buffer.alloc(72 * 10 * 4, 255);
    for (let x of [2, 12, 32, 42])
      [8, 56, 8, 8, 8, 8, 8, 8, 8, 62].forEach((row, y) => {
        for (let i = 0; i < 6; i++)
          if (row & (32 >> i)) b[(y * 72 + x + i) * 4] = 0;
      });
    for (let i = 1; i < 9; i++)
      for (let [x, y] of [
        [24, i],
        [20 + i, 4],
        [50 + i, 3],
        [50 + i, 6],
      ])
        b[(y * 72 + x) * 4] = 0;
    if (options.unreadable > 0) {
      options.unreadable--;
      b.fill(255);
    }
    return new Response(
      nativeImage.createFromBitmap(b, { width: 72, height: 10 }).toPNG(),
      { headers: { "content-type": "image/png" } },
    );
  }
  if (u.pathname === "/logincheck.asp") {
    if (req.method !== "POST") throw Error("school login method");
    options.logins = (options.logins || 0) + 1;
    if (options.failed) return page("<p>登录密码错误</p>");
    if (options.badImage) return page("<p>验证码错误</p>");
    return page('<script>location.replace("/Home/index")</script>');
  }
  if (u.pathname.endsWith("xqxk_cszt.aspx")) {
    options.sawCurrentOverview = true;
    return page(
      "<h2>2026-2027学年第二学期</h2>" +
        fixture(new URL("/student/jscp/TeaList.aspx", u).href),
    );
  }
  if (u.pathname.endsWith("TeaList.aspx"))
    return page(
      "<h2>2026-2027学年第二学期</h2>" +
        (options.preview ? table : fixture(req.url)),
    );
  let html = fixture(req.url);
  if (options.currentOverview && u.pathname === "/Home/index")
    html = html.replace(
      "/student/jscp/TeaList.aspx",
      "/student/glxk/xqxk/xqxk_cszt.aspx",
    );
  if (options.changed && u.pathname.endsWith("xqxk_kclist.aspx"))
    html = html.replace("郑老师", "汤老师");
  return page(html);
}
export const loginContents = () =>
  webContents
    .getAllWebContents()
    .find((w) => w.getURL().endsWith("/login.htm"));
export async function signIn(w) {
  return w.executeJavaScript(`(()=>{
  let f=document.querySelector('#loginForm')
  if(!f?.querySelector('label'))return false
  const id=f.querySelector('#UserName')
  if(!id.readOnly&&!id.value)id.value='000000001'
  f.querySelector('#passWord').value='local-test-only'
  f.querySelector('#login_btn').click()
  return true
 })()`);
}
