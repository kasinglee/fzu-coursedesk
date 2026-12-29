// Adapted from Context Manager (MIT). See third-party/Context-Manager-LICENSE.txt.
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { verifyLzma2Decoder, decoderSHA256 } from "./windows-lzma2.mjs";

export function compileWindowsInstaller({
  output,
  icon,
  archive,
  checksum,
  version,
  format = "zip",
  decoder,
}) {
  if (!["zip", "lzma2"].includes(format))
    throw Error("Unsupported installer archive format");
  if (format === "lzma2") {
    if (!archive || !decoder)
      throw Error("LZMA2 installer requires an archive and decoder");
    verifyLzma2Decoder(decoder);
  }
  const repo = fileURLToPath(new URL("../", import.meta.url));
  version ??= JSON.parse(
    fs.readFileSync(path.join(repo, "package.json"), "utf8"),
  ).version;
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw Error("Invalid installer product version");
  const compiler = path.join(
    process.env.SystemRoot,
    "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
  );
  const args = [
    "/nologo",
    "/optimize+",
    "/target:winexe",
    "/platform:anycpu",
    "/win32manifest:" + path.join(repo, "windows/setup.manifest"),
    ...(icon ? ["/win32icon:" + icon] : []),
    ...[
      "System.Windows.Forms.dll",
      "System.Drawing.dll",
      "System.IO.Compression.dll",
      "System.Web.Extensions.dll",
      "Microsoft.CSharp.dll",
    ].map((name) => "/reference:" + name),
    "/out:" + output,
  ];
  if (archive) {
    if (!checksum)
      throw Error("Embedded installer archive requires a checksum");
    args.push(
      "/resource:" +
        archive +
        ",CourseDesk.Payload." +
        (format === "lzma2" ? "7z" : "zip"),
      "/resource:" + checksum + ",CourseDesk.Payload.sha256",
    );
    if (format === "lzma2")
      args.push("/resource:" + decoder + ",CourseDesk.Decoder.exe");
  }
  args.push(
    "/codepage:65001",
    ...["Installer.cs", "InstallApp.cs", "SetupUI.cs"].map((name) =>
      path.join(repo, "windows", name),
    ),
  );
  const metadataDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), "coursedesk-installer-version-"),
    ),
    metadata = path.join(metadataDirectory, "Version.cs");
  try {
    fs.writeFileSync(
      metadata,
      `[assembly:System.Reflection.AssemblyTitle("FZU CourseDesk Setup")]\n[assembly:System.Reflection.AssemblyProduct("FZU CourseDesk")]\n[assembly:System.Reflection.AssemblyVersion("${version}.0")]\n[assembly:System.Reflection.AssemblyFileVersion("${version}.0")]\n[assembly:System.Reflection.AssemblyInformationalVersion("${version}")]\n`,
    );
    fs.appendFileSync(
      metadata,
      `\ninternal static class DecoderIdentity { internal const string SHA256 = "${decoderSHA256}"; }\n`,
    );
    args.push(metadata);
    const result = spawnSync(compiler, args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 120000,
    });
    if (result.error || result.status !== 0)
      throw Error(result.error?.message || result.stdout + result.stderr);
  } finally {
    fs.rmSync(metadata, { force: true });
    fs.rmdirSync(metadataDirectory);
  }
}
