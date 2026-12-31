// Windows release layout and OTA schema adapted from Context Manager (MIT).
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import pkg from "../package.json" with { type: "json" };
import { createWindowsZip } from "./windows-zip.mjs";
import { createWindowsLzma2 } from "./windows-lzma2.mjs";
import { compileWindowsInstaller } from "./windows-installer.mjs";
import {
  artifactFilename,
  manifestCandidate,
} from "../desktop/updates/artifact.mjs";
const local = process.argv.includes("--tauri-local");
const tauri = local || process.argv.includes("--tauri");
const root = path.join(import.meta.dirname, ".."),
  version = local
    ? JSON.parse(
        fs.readFileSync(
          path.join(root, "src-tauri/tauri.local.conf.json"),
          "utf8",
        ),
      ).version
    : pkg.version;
if (process.platform !== "win32" || process.arch !== "x64")
  throw Error("Build with x64 Node.js on Windows");
const sandbox = process.argv.includes("--preview-check");
if (sandbox && !process.argv.includes("--update-only"))
  throw Error("A preview must never produce a setup installer");
const release = path.join(
    root,
    local
      ? "artifacts/tauri-local-install"
      : sandbox
        ? "artifacts/installer-250"
        : "release",
  ),
  build = path.join(root, "build");
const id = randomUUID(),
  payload = path.join(build, "payload-" + version + "-" + id);
const filename = artifactFilename(version),
  zip = path.join(release, filename);
const setup = zip.replace(/\.zip$/, "-Setup.exe");
const icon = path.join(root, "ui/app.ico");
const digest = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function checksum(file) {
  const sha256 = digest(file);
  fs.writeFileSync(
    file + ".sha256",
    sha256 + "  " + path.basename(file) + "\n",
  );
  return {
    filename: path.basename(file),
    size: fs.statSync(file).size,
    sha256,
  };
}
fs.mkdirSync(release, { recursive: true });
const packed = path.join(build, id + ".7z");
try {
  if (tauri) {
    if (sandbox) throw Error("Pick only one package type");
    const source = path.join(root, "artifacts/tauri-local-bin");
    fs.mkdirSync(payload, { recursive: true });
    for (const file of [
      "福大课表.exe",
      "WebView2Loader.dll",
      "Rust-Licenses.txt",
      "Context-Manager-LICENSE.txt",
    ])
      fs.copyFileSync(path.join(source, file), path.join(payload, file));
  } else if (sandbox) {
    const source = path.join(root, "artifacts/CourseDesk-2.5-preview");
    fs.mkdirSync(payload, { recursive: true });
    for (const file of [
      "福大课表预览.exe",
      "WebView2Loader.dll",
      "Rust-Licenses.txt",
      "Context-Manager-LICENSE.txt",
      "预览说明.txt",
    ]) {
      fs.copyFileSync(
        path.join(source, file),
        path.join(payload, file === "福大课表预览.exe" ? "福大课表.exe" : file),
      );
    }
  } else
    execFileSync(
      process.execPath,
      [path.join(root, "scripts/build.mjs"), "--for-setup", id],
      { stdio: "inherit", windowsHide: true },
    );
  compileWindowsInstaller({
    output: path.join(payload, "CourseDesk-Maintenance.exe"),
    icon,
    version,
  });
  const files = {};
  for (const name of fs.readdirSync(payload, { recursive: true }).sort()) {
    const file = path.join(payload, name),
      entry = fs.lstatSync(file);
    if (entry.isDirectory()) continue;
    if (
      !entry.isFile() ||
      /\.(har|pcap|log|lnk|pem|key|pfx|sqlite|env)$/i.test(name) ||
      /^(courses_|accounts|updates|index).*\.json$/i.test(path.basename(name))
    )
      throw Error("Unexpected file in release: " + name);
    files[name.split(path.sep).join("/")] = digest(file);
  }
  fs.writeFileSync(
    path.join(payload, "payload-manifest.json"),
    JSON.stringify(
      {
        product: pkg.name,
        version,
        arch: "x64",
        ...(sandbox || tauri ? { runtime: "webview2" } : {}),
        files,
      },
      null,
      2,
    ),
  );
  if (!process.argv.includes("--update-only")) {
    const decoder = await createWindowsLzma2(payload, packed);
    fs.writeFileSync(packed + ".sha256", digest(packed) + "\n");
    compileWindowsInstaller({
      output: setup,
      icon,
      archive: packed,
      checksum: packed + ".sha256",
      format: "lzma2",
      decoder,
      version,
    });
    console.log("Setup", checksum(setup));
  }
  createWindowsZip(payload, zip);
  const entry = checksum(zip);
  const doc = {
    schemaVersion: 2,
    version,
    tag: "v" + version,
    assets: { "win32-x64": entry },
  };
  if (!manifestCandidate(doc)) throw Error("Invalid release manifest");
  fs.writeFileSync(
    path.join(release, "update-v2.json"),
    JSON.stringify(doc, null, 2) + "\n",
  );
  console.log("OTA", entry);
} finally {
  for (const file of [packed, packed + ".sha256"])
    fs.rmSync(file, { force: true });
  if (
    fs.existsSync(payload) &&
    path.dirname(fs.realpathSync(payload)) === fs.realpathSync(build) &&
    path.basename(payload) === "payload-" + version + "-" + id
  )
    fs.rmSync(payload, { recursive: true, force: true, maxRetries: 4 });
}
