import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { readFile, cp, mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import electron from "electron";
import { session } from "./versions.mjs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
export const root = resolve(
  process.env.DESK_REFERENCE || "artifacts/baseline-2.4.0",
);
export const exe = join(
  process.env.CARGO_TARGET_DIR || join(tmpdir(), "course-desk-tauri"),
  "isolated-probe",
  "coursedesk.exe",
);
export async function fixture() {
  assert.equal(
    JSON.parse(await readFile(join(root, "package.json"))).version,
    "2.4.0",
  );
  const s = await session(root);
  s.close();
  return s;
}
export async function clone(profile) {
  const fresh = await mkdtemp(join(tmpdir(), "desk-compare-"));
  await cp(profile, fresh, { recursive: true });
  return fresh;
}
export async function dispose(p) {
  if (
    dirname(p) !== tmpdir() ||
    !/^desk-compare-[a-zA-Z0-9]{6}$/.test(basename(p)) ||
    resolve(p) !== p
  )
    throw Error("invalid temporary directory");
  await rm(p, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 280,
  }).catch(() => {});
}
async function connect(wsurl) {
  const w = new WebSocket(wsurl);
  await once(w, "open");
  const calls = new Map(),
    errors = [];
  w.onmessage = ({ data }) => {
    const { id, error, result, method, params } = JSON.parse(data);
    if (method === "Runtime.exceptionThrown")
      errors.push(params.exceptionDetails.exception?.description);
    if (!calls.has(id)) return;
    const { ok, fail } = calls.get(id);
    calls.delete(id);
    error ? fail(Error(error.message)) : ok(result);
  };
  let serial = 0;
  const cdp = (method, params = {}) =>
    new Promise((ok, fail) => {
      const id = ++serial,
        timer = setTimeout(() => {
          calls.delete(id);
          fail(Error("Timeout " + method));
        }, 15000);
      calls.set(id, {
        ok: (x) => {
          clearTimeout(timer);
          ok(x);
        },
        fail: (e) => {
          clearTimeout(timer);
          fail(e);
        },
      });
      w.send(JSON.stringify({ id, method, params }));
    });
  await cdp("Runtime.enable");
  const js = async (expression) => {
    const { result, exceptionDetails } = await cdp("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (exceptionDetails)
      throw Error(
        exceptionDetails.exception?.description || exceptionDetails.text,
      );
    return result.value;
  };
  const until = async (expression, timeout = 7000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await js(expression).catch(() => false)) return;
      await delay(25);
    }
    throw Error(
      "Timeout " +
        expression +
        "\n" +
        JSON.stringify([
          errors,
          await js("document.body?.innerText?.slice(-200)"),
        ]),
    );
  };
  return { w, cdp, js, until, errors };
}
export async function launch(kind, profile, extra = {}) {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  server.close();
  const isTauri = kind === "tauri";
  const now = performance.now();
  const child = spawn(
    isTauri ? exe : electron,
    isTauri ? [] : [resolve("test/electron-ref.mjs")],
    {
      env: {
        ...process.env,
        DESK_REFERENCE: root,
        DESK_PROBE: profile,
        DESK_PORT: String(port),
        ...extra,
      },
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 180000,
    },
  );
  let error = "";
  child.stderr.on("data", (x) => {
    error = (error + x).slice(-800);
  });
  child.on("error", (e) => (error += e.message));
  const stop = async () => {
    if (child.exitCode === null) {
      const end = once(child, "exit").catch(() => {});
      child.kill();
      await end;
    }
  };
  const targets = () =>
    fetch("http://127.0.0.1:" + port + "/json/list", {
      signal: AbortSignal.timeout(500),
    })
      .then((r) => r.json())
      .catch(() => []);
  try {
    let target;
    for (let n = 0; n < 250 && !target && child.exitCode === null; n++) {
      target = (await targets()).find(
        (t) =>
          t.type === "page" &&
          (t.url.includes("index.html") || t.url === "http://tauri.localhost/"),
      );
      if (!target) await delay(35);
    }
    if (!target)
      throw Error(
        "Startup " +
          kind +
          " " +
          child.exitCode +
          error +
          (await readFile(join(profile, "startup-failure.txt"), "utf8").catch(
            () => "",
          )) +
          " " +
          JSON.stringify(
            (await targets()).map((t) => t.type + " " + t.url.slice(0, 80)),
          ),
      );
    const handle = await connect(target.webSocketDebuggerUrl);
    await handle.until("!!document.querySelector('.slot,.welcome')");
    const ready = performance.now() - now;
    return {
      ...handle,
      ready,
      pid: child.pid,
      targets,
      connect,
      close: async () => {
        try {
          await handle
            .js(isTauri ? "window.__deskClose();true" : "window.close();true")
            .catch(() => {});
          handle.w.close();
          for (let i = 0; i < 50 && child.exitCode === null; i++)
            await delay(40);
        } finally {
          await stop();
        }
      },
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
