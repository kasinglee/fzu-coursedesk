// Run the actual installer logic against disposable directories and a distinct HKCU test key.
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { manifestCandidate } from "../desktop/updates/artifact.mjs";

const project = path.join(import.meta.dirname, "..");
const local = process.argv.includes("--tauri-local");
const tauri = local || process.argv.includes("--tauri");
const preview = process.argv.includes("--preview-check");
const release = path.join(
  project,
  local
    ? "artifacts/tauri-local-install"
    : preview
      ? "artifacts/installer-250"
      : "release",
);
const info = manifestCandidate(
  JSON.parse(fs.readFileSync(path.join(release, "update-v2.json"))),
);
const original = path.join(release, info.filename);
const stage = fs.mkdtempSync(path.join(tmpdir(), "course-install-test-"));
const tmp = (file) => path.join(stage, file);
const hash = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const key = "FZU-CourseDesk-Test-" + randomUUID();
const installed = tmp("Programs/app");
const marker = path.join(installed, "payload-manifest.json");
const output = tmp("InstallerTest.exe");
const quote = (file) => '@"' + file.replaceAll('"', '""') + '"';
const src = (name) =>
  fs.readFileSync(path.join(project, "windows", name), "utf8");
const run = (program, args, ok = true) => {
  const result = spawnSync(program, args, {
    cwd: stage,
    encoding: "utf8",
    windowsHide: true,
    timeout: 100000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status === 0, ok, result.stdout + " " + result.stderr);
  return ok ? result.stdout : result.stdout + result.stderr;
};
try {
  assert.equal(info.sha256, hash(original));
  const service = src("InstallApp.cs")
    .replace(
      /const string Key = .*?;/,
      `const string Key = @"Software\\${key}";`,
    )
    .replace(
      /readonly string Root = .*?;/,
      "readonly string Root = " + quote(tmp("Programs")) + ";",
    )
    .replace(
      /readonly string DesktopLink = .*?;/,
      "readonly string DesktopLink = " + quote(tmp("Desktop.lnk")) + ";",
    )
    .replace(
      /readonly string StartLink = .*?;/,
      "readonly string StartLink = " + quote(tmp("Start.lnk")) + ";",
    )
    .replace("Local\\FZU-CourseDesk-Install", "Local\\" + key);
  assert.ok(
    service.includes(key) &&
      !service.includes("Environment.SpecialFolder") &&
      !service.includes("CurrentVersion\\Uninstall"),
  );
  fs.writeFileSync(tmp("InstallApp.cs"), service);
  fs.writeFileSync(
    tmp("SetupUI.cs"),
    src("SetupUI.cs")
      .replace(/bool dialog=.*?;/, "bool dialog=false;")
      .replace("RunInstall(false,true,false", "RunInstall(false,false,false"),
  );
  fs.writeFileSync(
    tmp("Test.cs"),
    `[assembly:System.Reflection.AssemblyVersion("${info.version}.0")]
 internal static class DecoderIdentity {internal const string SHA256="";}`,
  );
  fs.writeFileSync(tmp("checksum"), info.sha256);
  run(
    path.join(
      process.env.SystemRoot,
      "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
    ),
    [
      "/nologo",
      "/target:exe",
      "/codepage:65001",
      "/out:" + output,
      "/resource:" + original + ",CourseDesk.Payload.zip",
      "/resource:checksum,CourseDesk.Payload.sha256",
      "/reference:System.Windows.Forms.dll",
      "/reference:System.Drawing.dll",
      "/reference:System.IO.Compression.dll",
      "/reference:System.Web.Extensions.dll",
      "/reference:Microsoft.CSharp.dll",
      path.join(project, "windows/Installer.cs"),
      "InstallApp.cs",
      "SetupUI.cs",
      "Test.cs",
    ],
  );
  fs.writeFileSync(tmp("saved.json"), "draft-79");
  run(output, ["--install", "--no-open"]);
  assert.ok(
    fs.existsSync(tmp("Start.lnk")) && fs.existsSync(tmp("Desktop.lnk")),
  );
  const data = JSON.parse(fs.readFileSync(marker));
  assert.equal(data.version, info.version);
  const exe = path.join(installed, "福大课表.exe");
  fs.writeFileSync(
    path.join(
      installed,
      preview || tauri
        ? "WebView2Loader.dll"
        : "resources/app/desktop/main.mjs",
    ),
    "damaged",
  );
  run(output, ["--install", "--no-open"]);
  for (const [name, digest] of Object.entries(data.files))
    assert.equal(hash(path.join(installed, name)), digest, name);
  if (preview || tauri) {
    assert.equal(data.runtime, "webview2");
    assert.equal(
      hash(exe),
      hash(
        path.join(
          project,
          tauri
            ? "artifacts/tauri-local-bin/福大课表.exe"
            : "artifacts/CourseDesk-2.5-preview/福大课表预览.exe",
        ),
      ),
    );
    run(exe, ["--smoke-test"]);
  } else assert.ok(JSON.parse(run(exe, ["--smoke-test"]).trim()).duo);
  fs.writeFileSync(marker, JSON.stringify({ ...data, version: "0.1.0" }));
  fs.copyFileSync(original, tmp(info.filename));
  assert.match(
    run(output, ["--apply", info.version, "0".repeat(64)], false),
    /校验失败/,
  );
  assert.equal(JSON.parse(fs.readFileSync(marker)).version, "0.1.0");
  run(output, ["--apply", info.version, info.sha256]);
  assert.equal(JSON.parse(fs.readFileSync(marker)).version, info.version);
  run(output, ["--uninstall"]);
  assert.ok(
    !fs.existsSync(installed) &&
      !fs.existsSync(tmp("Start.lnk")) &&
      !fs.existsSync(tmp("Desktop.lnk")),
  );
  assert.equal(fs.readFileSync(tmp("saved.json"), "utf8"), "draft-79");
  console.log(
    "Installer passed: shortcuts, overwrite, all hashes, smoke, OTA failure and upgrade, uninstall, external data preserved.",
  );
} finally {
  if (fs.existsSync(output) && fs.existsSync(marker)) {
    try {
      run(output, ["--uninstall"]);
    } catch {}
  }
  if (
    path.dirname(fs.realpathSync(stage)) === fs.realpathSync(tmpdir()) &&
    /^course-install-test-[a-z0-9]{6}$/i.test(path.basename(stage))
  )
    fs.rmSync(stage, { force: true, recursive: true, maxRetries: 4 });
}
