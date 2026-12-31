// Relative image URLs keep every fixture and difference map on this computer.
import { readFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import assert from "node:assert/strict";
const read = async (name) =>
  JSON.parse(await readFile("artifacts/" + name + ".json", "utf8"));
const modes = await Promise.all(
  ["visual-250", "software-250"].map(async (folder) => {
    const { reports: rows, motions } = await read(folder + "/report");
    assert.equal(rows.length, 28);
    return {
      folder,
      rows,
      matchingMotion: isDeepStrictEqual(motions.tauri, motions.electron),
    };
  }),
);
const labels = {
  single: "单人投分",
  duo: "双人投分",
  table: "双人收起侧栏",
  "mirror-light": "浅色镜像",
  menu: "账号选择",
  settings: "深色设置",
  "light-settings": "浅色设置",
  courses: "课程库",
  books: "教材",
  detail: "课程详情",
  "solo-table": "单人收起侧栏",
  accounts: "账号管理",
};
const output = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>福大课表 · 2.5 界面对照</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
*{box-sizing:border-box}body{margin:0;background:#101216;color:#f5f6fa;font:15px/1.6 "Microsoft YaHei UI",sans-serif}
main{max-width:1500px;margin:auto;padding:26px 4vw 60px}header,section,nav,footer{display:flex;gap:12px;align-items:center;flex-wrap:wrap}h1{font-size:24px;letter-spacing:1px;margin:0}small,p,footer{color:#aeb7c6}small{font-size:14px}p{margin:8px 0 18px}header small{margin-left:auto;color:#f9c77a}
button,select,a{font:inherit;font-size:14px;background:#21252d;border:1px solid #343b47;border-radius:10px;padding:8px 13px;color:inherit;text-decoration:none;cursor:pointer}button:hover,a:hover,select:hover{background:#323945}button[aria-pressed=true]{background:#2f5fc1;border-color:#578ffd}
section{margin:18px 0 6px;align-items:flex-start}section div{padding:13px 18px;background:#1a1d23;border-radius:14px;min-width:175px;flex:1}section b{display:block;font-size:21px;font-weight:600;font-variant-numeric:tabular-nums}section b.ok{color:#67d4b4}
figure{margin:14px 0 6px;position:relative;overflow:hidden;border-radius:14px;outline:1px solid #353a44;background:#000;--split:50%}img{width:100%;display:block}#right,#diff{position:absolute;inset:0}#right{clip-path:inset(0 0 0 var(--split))}#seam{position:absolute;top:0;bottom:0;width:2px;background:white;left:var(--split);box-shadow:0 0 6px #000}input{flex:1;accent-color:#6899ff;min-width:125px}footer{font-size:14px;margin:12px 0}footer a:first-of-type{margin-left:auto}[hidden]{display:none!important}strong{color:#9cc0ff}nav{margin-top:15px}#entry{flex:1}span.badge{color:#eab877}
</style>
<main>
<header><h1>福大课表　2.5 界面对照</h1><small>2.4.0 与 2.5.0 · 离线样本</small></header>
<p id="intro"></p>
<nav><select aria-label="渲染方式" id="render"><option>默认渲染</option><option>软件渲染</option></select><button id="prev" aria-label="上一张">←</button><select aria-label="测试画面" id="entry"></select><button id="next" aria-label="下一张">→</button><button id="switcher" aria-pressed="false">差异图</button></nav>
<section><div><small>位置、样式有差异的元素</small><b id="nodes"></b></div><div><small>文字与输入</small><b id="content"></b></div><div><small>所有不同像素</small><b id="raw"></b></div><div><small>通道差值大于 12</small><b id="strong"></b></div></section>
<nav id="slide"><strong>2.4.0 · Electron</strong><input type="range" aria-label="左右对照分界线" value="50" min="0" max="100" id="cut"><strong>Tauri · 2.5.0</strong></nav>
<figure><img id="left" alt="Electron 原图"><img id="right" alt="WebView2 原图"><div id="seam"></div><img id="diff" hidden alt="差异图"></figure>
<footer><span id="size"></span><a target="_blank" id="original">查看原版大图</a><a target="_blank" id="candidate">查看候选版大图</a></footer>
<p>拖动滑块可比较同一位置。差异图用红色显示每个像素最大的通道差值，亮度放大 4 倍。全黑表示像素完全一致。原图包含模拟数据，两个版本的版本号统一为 2.4.0。缩放由浏览器模拟。</p>
</main>
<script>
const modes=${JSON.stringify(modes)},labels=${JSON.stringify(labels)},q=id=>document.getElementById(id)
let i=modes[0].rows.findIndex(r=>r.key==='1426-904-1.5-duo')
for(const r of modes[0].rows){
 const [w,h,s,...parts]=r.key.split('-')
 q('entry').add(new Option(labels[parts.join('-')]+'　'+w+' × '+h+'　'+s*100+'%'))
}
function draw(){
 const m=modes[q('render').selectedIndex], r=m.rows[i], prefix=m.folder+'/', suffix='-'+r.key+'.png'
 q('entry').selectedIndex=i
 q('intro').textContent=m.rows.filter(x=>x.text&&x.inputs&&!x.layoutDiff).length+' / '+m.rows.length+' 组布局和内容一致，'+m.rows.filter(x=>!x.diff).length+' 组逐像素相同。'+(m.matchingMotion?'两版侧栏动画关键帧和时长一致。':'侧栏动画存在差异。')
 q('left').src=q('original').href=prefix+'electron'+suffix
 q('right').src=q('candidate').href=prefix+'tauri'+suffix
 q('diff').src=r.diff?prefix+'diff'+suffix:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+r.width+'" height="'+r.height+'"><rect width="100%" height="100%"/></svg>')
 q('size').textContent=(i+1)+' / '+m.rows.length+'　　 '+r.width+' × '+r.height+' 像素'
 q('nodes').textContent=r.layoutDiff+' / '+r.nodes
 q('nodes').className=!r.layoutDiff?'ok':''
 q('content').textContent=r.text&&r.inputs?'一致':'有差异'
 q('content').className=r.text&&r.inputs?'ok':''
 q('raw').textContent=r.diff.toLocaleString()+'  ·  '+(100*r.diff/r.width/r.height).toFixed(3)+'%'
 q('strong').textContent=r.large.toLocaleString()+'  ·  '+r.percent.toFixed(4)+'%'
}
q('prev').onclick=()=>{i=(i+modes[0].rows.length-1)%modes[0].rows.length;draw()}
q('next').onclick=()=>{i=(i+1)%modes[0].rows.length;draw()}
q('entry').onchange=e=>{i=e.target.selectedIndex;draw()}
q('render').onchange=draw
q('cut').oninput=e=>document.querySelector('figure').style.setProperty('--split',e.target.value+'%')
q('switcher').onclick=e=>{const active=q('diff').hidden;q('diff').hidden=!active;q('slide').hidden=active;e.target.setAttribute('aria-pressed',active)}
draw()
</script></html>`;
await writeFile("artifacts/compare-250.html", output);
