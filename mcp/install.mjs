import {
  mkdir,
  readFile,
  writeFile,
  stat,
  realpath,
  symlink,
} from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { enableBridge } from "../desktop/mcp-pipe.mjs";

if (process.platform !== "win32" || !process.env.APPDATA)
  throw Error("需要 Windows 版福大课表。");
const root = dirname(import.meta.dirname);
const project = await realpath(resolve(process.argv[2] || root));
if (!(await stat(project)).isDirectory()) throw Error("请选择现有项目目录");
const skill = ".agents/skills/fzu-coursedesk";
const config = join(project, ".codex", "config.toml");

const start = "# BEGIN fzu_coursedesk";
const end = "# END fzu_coursedesk";
const quote = (p) => JSON.stringify(p.replaceAll("\\", "/"));
const block = `${start}
[mcp_servers.fzu_coursedesk]
command = ${quote(process.execPath)}
args = [${quote(join(import.meta.dirname, "server.mjs"))}]
env_vars = ["APPDATA","LOCALAPPDATA"]
startup_timeout_sec = 20
tool_timeout_sec = 60
${end}`;
async function read(path) {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return "";
    throw e;
  }
}
const original = await read(config);
let updated;
if (original.includes(start)) {
  const a = original.indexOf(start),
    b = original.indexOf(end);
  if (
    b < a ||
    a !== original.lastIndexOf(start) ||
    b !== original.lastIndexOf(end)
  )
    throw Error("项目中的 MCP 配置标记不完整。");
  updated = original.slice(0, a) + block + original.slice(b + end.length);
} else {
  if (/^\s*\[mcp_servers\.fzu_coursedesk\b/m.test(original))
    throw Error("项目里已有同名 MCP，请先检查原有配置。");
  updated = original + (original ? "\n" : "") + block + "\n";
}

// Keep a single source of truth when the Codex workspace and project live
// on different drives. Don't grant trust or replace an unrelated skill.
const source = await realpath(join(root, skill));
const destination = join(project, skill);
const actual = await realpath(destination).catch((e) => {
  if (e.code !== "ENOENT") throw e;
  return null;
});
if (actual && actual !== source)
  throw Error("已有同名 Skill，已保留现有文件。");
if (!actual) {
  await mkdir(dirname(destination), { recursive: true });
  await symlink(source, destination, "junction");
}
await mkdir(dirname(config), { recursive: true });
if (updated !== original) await writeFile(config, updated, "utf8");
await enableBridge(join(process.env.APPDATA, "FZU-CourseDesk-2"));
console.log(
  `已为 ${project} 安装 fzu_coursedesk 和 $fzu-coursedesk。首次启用后请重新打开福大课表。`,
);
