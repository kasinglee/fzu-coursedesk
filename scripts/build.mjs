import {
  cp,
  mkdir,
  readFile,
  writeFile,
  copyFile,
  readdir,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { rcedit } from "rcedit";
import electron from "electron";

const root = join(import.meta.dirname, "..");
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const minor = pkg.version.split(".").slice(0, 2).join(".");
const out = process.argv.includes("--for-setup")
  ? join(root, "build", "payload-" + pkg.version + "-" + process.argv.at(-1))
  : join(root, "release", pkg.productName + " " + minor);
if (
  process.argv.includes("--for-setup") &&
  (!/^[0-9a-f-]{36}$/.test(process.argv.at(-1)) || existsSync(out))
)
  throw Error("Create a new, isolated package directory");
const program = join(out, "resources", "app");
const exe = join(out, pkg.productName + ".exe");
await mkdir(program, { recursive: true });
await cp(join(electron, ".."), out, {
  recursive: true,
  filter: (src) =>
    basename(src) !== "default_app.asar" && basename(src) !== "electron.exe",
});
await copyFile(electron, exe);
await copyFile(join(root, "README.md"), join(out, "使用说明.md"));
await copyFile(
  join(root, "third-party/Context-Manager-LICENSE.txt"),
  join(out, "Context-Manager-LICENSE.txt"),
);
await rcedit(exe, {
  icon: join(root, "ui/app.ico"),
  "file-version": pkg.version,
  "product-version": pkg.version,
  "version-string": {
    FileDescription: pkg.productName,
    ProductName: pkg.productName,
    OriginalFilename: pkg.productName + ".exe",
    InternalName: pkg.name,
    CompanyName: "CourseDesk",
    LegalCopyright: "",
  },
});
for (const dir of ["desktop", "ui"])
  await cp(join(root, dir), join(program, dir), {
    recursive: true,
    filter: (file) =>
      ["desktop", "updates", "ui"].includes(basename(file)) ||
      /\.(mjs|cjs|css|html|ico|svg)$/.test(file),
  });
await mkdir(join(program, "native"), { recursive: true });
await copyFile(
  join(root, "native/course-engine.exe"),
  join(program, "native/course-engine.exe"),
);
const { name, productName, main, version, type } = pkg;
await writeFile(
  join(program, "package.json"),
  JSON.stringify({ name, productName, main, version, type }, null, 2),
);
const localCargo = join(homedir(), ".cargo/bin/cargo.exe");
const metadata = JSON.parse(
  execFileSync(
    existsSync(localCargo) ? localCargo : "cargo",
    [
      "metadata",
      "--locked",
      "--offline",
      "--format-version",
      "1",
      "--manifest-path",
      "engine/Cargo.toml",
      "--filter-platform",
      "x86_64-pc-windows-gnu",
    ],
    { encoding: "utf8", windowsHide: true },
  ),
);
const licenses = [];
for (const dep of metadata.packages.filter((p) => p.source)) {
  const folder = join(dep.manifest_path, "..");
  licenses.push(
    `\n--- ${dep.name} ${dep.version} · ${dep.license} ---\n${dep.repository || ""}`,
  );
  for (const file of await readdir(folder, { withFileTypes: true })) {
    if (file.isFile() && /^(license|copying|notice)/i.test(file.name))
      licenses.push(await readFile(join(folder, file.name), "utf8"));
  }
}
await writeFile(join(out, "Rust-Licenses.txt"), licenses.join("\n"));
console.log("Windows build:", exe);
