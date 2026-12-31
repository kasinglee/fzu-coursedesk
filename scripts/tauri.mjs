// Keep the test build out of portable packages. The default Windows build
// uses its own local profile and does not offer a real campus connection.
import fs from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { resolve, join, basename, dirname } from "node:path";
import { tmpdir, homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createWindowsZip } from "./windows-zip.mjs";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
if (process.platform !== "win32" || process.arch !== "x64")
  throw Error("Windows x64 required");
const cargoPath = join(homedir(), ".cargo/bin/cargo.exe");
const cargo = fs.existsSync(cargoPath) ? cargoPath : "cargo";
const target =
  process.env.CARGO_TARGET_DIR || join(tmpdir(), "course-desk-tauri");
const env = { ...process.env, CARGO_TARGET_DIR: target };
if (
  fs.existsSync("C:/msys64/mingw64/bin/gcc.exe") &&
  execFileSync(cargo, ["-vV"], {
    encoding: "utf8",
    windowsHide: true,
  }).includes("windows-gnu")
) {
  env.Path = "C:/msys64/mingw64/bin;" + process.env.PATH;
  env.RUSTFLAGS =
    "-C linker=rust-lld -C link-self-contained=yes -C target-feature=+crt-static";
  if (!/\s/.test(homedir()))
    env.RUSTFLAGS += " --remap-path-prefix=" + homedir() + "=user";
}
// Keep build-machine paths out of Rust diagnostics in distributed binaries.
const flags =
  env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f") ??
  (env.RUSTFLAGS || "").split(/\s+/).filter(Boolean);
flags.push("--remap-path-prefix=" + resolve(root) + "=coursedesk");
env.CARGO_ENCODED_RUSTFLAGS = flags.join("\x1f");
const mode = process.argv[2] || "preview";
const cmd = (...args) =>
  execFileSync(
    cargo,
    [...args, "--manifest-path", "src-tauri/Cargo.toml", "--locked"],
    { env, windowsHide: true, encoding: "utf8", maxBuffer: 32000000 },
  );
const official = mode === "release";
const local = mode === "local" || official;
if (local) {
  const config = JSON.parse(
    fs.readFileSync("src-tauri/tauri.local.conf.json", "utf8"),
  );
  if (!/^\d+\.\d+\.\d+$/.test(config.version))
    throw Error("Invalid local version");
  if (
    config.version !==
    JSON.parse(fs.readFileSync("package.json", "utf8")).version
  )
    throw Error("Desktop and package versions must agree");
  env.TAURI_CONFIG = JSON.stringify(config);
  env.COURSEDESK_INSTALL_VERSION = config.version;
}
if (mode === "baseline") {
  const dir = resolve("artifacts/baseline-2.4.0");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    const tar = execFileSync("git", ["archive", "refs/tags/v2.4.0"], {
      maxBuffer: 16000000,
      windowsHide: true,
    });
    execFileSync("tar.exe", ["-xf", "-", "-C", dir], {
      input: tar,
      windowsHide: true,
    });
  }
  if (
    JSON.parse(fs.readFileSync(join(dir, "package.json"))).version !== "2.4.0"
  )
    throw Error("Expected 2.4.0");
  if (!fs.existsSync(join(dir, "native/course-engine.exe")))
    execFileSync(process.execPath, ["scripts/rust.mjs", "build"], {
      cwd: dir,
      windowsHide: true,
      stdio: "inherit",
    });
  console.log(dir);
  process.exit(0);
}
if (!["probe", "test", "preview", "local", "release"].includes(mode))
  throw Error("Specify baseline, probe, test, preview, local or release");
const result = spawnSync(
  cargo,
  [
    mode === "test" ? "test" : "build",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--locked",
    "--release",
    ...(mode === "preview"
      ? []
      : ["--features", local ? "installed" : "probe"]),
  ],
  { env, windowsHide: true, stdio: "inherit" },
);
if (result.status !== 0) process.exit(result.status ?? 1);
if (mode === "probe") {
  const dir = join(target, "isolated-probe");
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ["coursedesk.exe", "WebView2Loader.dll"]) {
    const src = join(target, "release", f);
    if (fs.existsSync(src)) fs.copyFileSync(src, join(dir, f));
  }
}
if (mode === "preview" || local) {
  const dest = resolve(
    "artifacts",
    local ? "tauri-local-bin" : "CourseDesk-2.5-preview",
  );
  fs.mkdirSync(dest, { recursive: true });
  const copy = (src, name) => fs.copyFileSync(src, join(dest, name));
  copy(
    join(target, "release/coursedesk.exe"),
    local ? "福大课表.exe" : "福大课表预览.exe",
  );
  const loader = join(target, "release/WebView2Loader.dll");
  if (fs.existsSync(loader)) copy(loader, "WebView2Loader.dll");
  copy(
    "third-party/Context-Manager-LICENSE.txt",
    "Context-Manager-LICENSE.txt",
  );
  if (!local) copy("docs/preview-2.5.txt", "预览说明.txt");
  const metadata = JSON.parse(
    cmd(
      "metadata",
      "--offline",
      "--format-version",
      "1",
      "--filter-platform",
      "x86_64-pc-windows-gnu",
    ),
  );
  const notices = [];
  for (const p of metadata.packages.filter((p) => p.source)) {
    const dir = dirname(p.manifest_path);
    notices.push(
      `\n--- ${p.name} ${p.version} · ${p.license} ---\n${p.repository || ""}`,
    );
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (f.isFile() && /^(license|copying|notice)/i.test(f.name))
        notices.push(fs.readFileSync(join(dir, f.name), "utf8"));
    }
  }
  fs.writeFileSync(join(dest, "Rust-Licenses.txt"), notices.join("\n"));
  if (local) {
    if (!fs.existsSync(loader)) throw Error("Missing WebView2Loader.dll");
    execFileSync(
      process.execPath,
      [
        "scripts/package-win.mjs",
        official ? "--tauri" : "--tauri-local",
        ...(process.argv.includes("--update-only") ? ["--update-only"] : []),
      ],
      { windowsHide: true, stdio: "inherit" },
    );
    process.exit(0);
  }
  const files = fs.readdirSync(dest);
  if (
    files.some(
      (f) =>
        ![
          "福大课表预览.exe",
          "WebView2Loader.dll",
          "Context-Manager-LICENSE.txt",
          "预览说明.txt",
          "Rust-Licenses.txt",
        ].includes(f),
    )
  )
    throw Error("Unexpected preview file");
  const zip = dest + ".zip";
  createWindowsZip(dest, zip);
  const digest = createHash("sha256")
    .update(fs.readFileSync(zip))
    .digest("hex");
  fs.writeFileSync(zip + ".sha256", digest + "  " + basename(zip) + "\n");
  console.log({
    zip,
    bytes: fs.statSync(zip).size,
    unpacked: files.reduce((n, f) => n + fs.statSync(join(dest, f)).size, 0),
    digest,
  });
}
