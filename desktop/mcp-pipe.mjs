import { createServer, createConnection } from "node:net";
import { randomBytes } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const filename = "mcp-access.json";
const token = () => randomBytes(32).toString("hex");

// Only the project installer provisions this opt-in. No school credentials or
// session cookies are stored in this file, the repo, or Codex configuration.
export async function enableBridge(profile) {
  await mkdir(profile, { recursive: true });
  try {
    await writeFile(
      join(profile, filename),
      JSON.stringify({ id: token(), key: token() }),
      { flag: "wx", mode: 0o600 },
    );
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  return readAccess(profile);
}

export async function readAccess(profile) {
  const record = JSON.parse(await readFile(join(profile, filename), "utf8"));
  if (!/^[0-9a-f]{64}$/.test(record.id) || !/^[0-9a-f]{64}$/.test(record.key))
    throw Error("本地 MCP 配置无效。");
  return { pipe: `\\\\.\\pipe\\fzu-coursedesk-${record.id}`, key: record.key };
}

function receive(socket, maximum, callback) {
  let bytes = 0;
  const parts = [];
  function chunk(data) {
    bytes += data.length;
    if (bytes > maximum) return socket.destroy();
    const end = data.indexOf(10);
    if (end < 0) {
      parts.push(data);
      return;
    }
    socket.off("data", chunk);
    parts.push(data.subarray(0, end));
    let message;
    try {
      message = JSON.parse(Buffer.concat(parts).toString("utf8"));
    } catch {
      socket.destroy();
      return;
    }
    callback(message);
  }
  socket.on("data", chunk);
}

// One bounded request per local pipe. No sockets on a TCP port, HTTP routes,
// generic Electron methods, file operations, or script-evaluation endpoint.
export function serveBridge({ pipe, key }, call) {
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(35000, () => socket.destroy());
    receive(socket, 65536, async (message) => {
      if (
        !message ||
        message.key !== key ||
        typeof message.name !== "string" ||
        !message.args ||
        typeof message.args !== "object" ||
        Array.isArray(message.args)
      )
        return socket.destroy();
      let response;
      try {
        response = JSON.stringify({
          ok: true,
          result: await call(message.name, message.args),
        });
        if (Buffer.byteLength(response) > 3800000)
          throw Error("结果太大，请缩小查询范围。");
      } catch (error) {
        const reason = error?.message || "";
        // Native file/URL exceptions should not expose local paths or school links.
        const safe =
          /[\u4e00-\u9fff]/.test(reason) &&
          !/(?:https?:|[A-Za-z]:[\\/])/.test(reason);
        response = JSON.stringify({
          ok: false,
          error: safe ? reason.slice(0, 300) : "课表操作失败，请检查应用状态。",
        });
      }
      if (!socket.destroyed) socket.end(response + "\n");
    });
  });
  server.maxConnections = 12;
  server.listen(pipe);
  return {
    ready: new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    }),
    close() {
      server.close();
      for (const s of sockets) s.destroy();
    },
  };
}

export function callBridge({ pipe, key }, name, args = {}) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(pipe);
    let sent = false;
    const end = (error, result) => {
      socket.destroy();
      if (error) reject(error);
      else resolve(result);
    };
    const unknown = () =>
      Error("课表应用未返回完整结果。请先查询当前状态，不要重复提交。");
    socket.setTimeout(30000, () => end(unknown()));
    socket.once("error", (e) => end(sent ? unknown() : e));
    socket.once("close", () => reject(unknown()));
    receive(socket, 4000000, (reply) => {
      if (!reply?.ok) return end(Error(reply?.error || "课表请求失败。"));
      end(null, reply.result);
    });
    socket.once("connect", () => {
      sent = true;
      socket.write(JSON.stringify({ key, name, args }) + "\n");
    });
  });
}
