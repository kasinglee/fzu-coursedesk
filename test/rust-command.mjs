// Run the existing pure-function assertions verbatim against the shipped engine.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
export function run(method, args) {
  const req = JSON.stringify({ id: 1, op: "domain", method, args });
  const msg = JSON.parse(
    execFileSync(join(import.meta.dirname, "../native/course-engine.exe"), [], {
      windowsHide: true,
      encoding: "utf8",
      input: req + "\n",
    }),
  );
  if (msg.error) throw Error(msg.error);
  return msg.result;
}
export const mapForm = (snapshot, records) =>
  run("map_form", { snapshot, records });
export const totals = (info) => run("totals", { info });
export const intent = (rules, picks) => run("intent", { rules, picks });
export const readBack = (order, snapshot) =>
  run("read_back", { order, snapshot });
export const reconcileReceipt = (sync, rules) =>
  run("check_receipt", { sync, rules });
export const normalizeTerm = (data) =>
  Object.assign(data, run("normalize_term", { data }));
export const compatible = (old, data, rules) =>
  run("compatible", { old, data, rules });
export const reconcile = (old, data, edit) =>
  run("reconcile", { old, data, edit });
