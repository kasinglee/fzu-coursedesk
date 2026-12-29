import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
const cargo = join(homedir(), ".cargo", "bin", "cargo.exe");
const env = { ...process.env };
if (process.platform === "win32") {
  if (existsSync("C:/msys64/mingw64/bin/gcc.exe")) {
    env.Path = "C:/msys64/mingw64/bin;" + process.env.PATH;
    env.RUSTFLAGS =
      "-C linker=rust-lld -C link-self-contained=yes -C target-feature=+crt-static";
    // Do not embed a developer's home directory in public binaries.
    if (!/\s/.test(homedir()))
      env.RUSTFLAGS += " --remap-path-prefix=" + homedir() + "=user";
  }
}
// The GNU dlltool build step fails on some non-ASCII Windows paths.
if (process.platform === "win32" && /[^\x00-\x7f]/.test(process.cwd())) {
  env.CARGO_TARGET_DIR = join(tmpdir(), "course-desk-cargo");
}
const result = spawnSync(
  existsSync(cargo) ? cargo : "cargo",
  [
    process.argv[2],
    "--release",
    "--locked",
    "--manifest-path",
    "engine/Cargo.toml",
  ],
  { env, windowsHide: true, stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

if (result.status === 0 && process.argv[2] === "build") {
  mkdirSync("native", { recursive: true });
  copyFileSync(
    join(
      env.CARGO_TARGET_DIR || "engine/target",
      "release",
      "course-engine.exe",
    ),
    "native/course-engine.exe",
  );
}
