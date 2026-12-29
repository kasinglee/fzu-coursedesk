import { execFileSync } from "node:child_process";
import { join } from "node:path";

export function powershell(script, env, options) {
  execFileSync(
    join(
      process.env.SystemRoot,
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$ErrorActionPreference='Stop';" + script,
    ],
    { windowsHide: true, env: { ...process.env, ...env }, ...options },
  );
}
