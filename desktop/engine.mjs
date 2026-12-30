import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";

// Command-line packaging tools have no persistent app instance.
export function domain(engine, method, args) {
  if (engine) return engine.run("domain", { method, args });
  const response = JSON.parse(
    execFileSync(join(import.meta.dirname, "../native/course-engine.exe"), [], {
      windowsHide: true,
      encoding: "utf8",
      input: JSON.stringify({ op: "domain", method, args }) + "\n",
    }),
  );
  if (response.error) throw Error(response.error);
  return response.result;
}
export class Engine {
  #child;
  #serial = 0;
  #lane = 0;
  slot = 0;
  // Logical catalogues are independent, including temporary MCP reads. Only
  // the application root owns a physical process and the stdout decoder.
  fork() {
    const slot = ++this.#lane;
    let alive = true;
    return {
      slot,
      fork: () => this.fork(),
      run: (op, args = {}) =>
        alive
          ? this.run(op, { ...args, slot })
          : Promise.reject(Error("课表会话已结束")),
      close: () => {
        if (alive) {
          alive = false;
          this.run("close_slot", { slot }).catch(() => {});
        }
      },
    };
  }
  #pending = new Map();
  constructor() {
    const child = (this.#child = spawn(
      join(import.meta.dirname, "../native/course-engine.exe"),
      [],
      { stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
    ));
    const fail = () => {
      this.#child = null;
      for (const job of this.#pending.values())
        job.reject(new Error("课表引擎已退出，请重启应用"));
      this.#pending.clear();
    };
    child.on("error", fail);
    child.on("exit", fail);
    child.stdin.on("error", fail);
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on(
      "line",
      (line) => {
        let reply;
        try {
          reply = JSON.parse(line);
        } catch {
          this.close();
          fail();
          return;
        }
        const job = this.#pending.get(reply.id);
        if (!job) return;
        this.#pending.delete(reply.id);
        if (reply.error) job.reject(new Error(reply.error));
        else job.resolve(reply.result);
      },
    );
  }
  run(op, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!this.#child) throw new Error("课表引擎未启动，请重新打开应用");
      const id = ++this.#serial;
      const msg = JSON.stringify({ ...payload, op, id });
      this.#pending.set(id, { resolve, reject });
      this.#child.stdin.write(msg + "\n");
    });
  }
  close() {
    this.#child?.stdin.end();
  }
}
