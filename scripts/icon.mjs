import { app, BrowserWindow } from "electron";
import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
app.setPath("userData", await mkdtemp(join(tmpdir(), "course-icons-")));
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app
  .whenReady()
  .then(async () => {
    const w = new BrowserWindow({
      width: 256,
      height: 256,
      show: false,
      frame: false,
      transparent: true,
      webPreferences: { sandbox: true, offscreen: true },
    });
    await w.loadFile(join(import.meta.dirname, "../ui/app.svg"));
    await new Promise((done) => setTimeout(done, 400));
    const image = await w.webContents.capturePage();
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const header = Buffer.alloc(6 + sizes.length * 16);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let pos = header.length;
    const images = sizes.map((width, i) => {
      const png = image
        .resize({ width, height: width, quality: "best" })
        .toPNG();
      const start = 6 + i * 16;
      header[start] = header[start + 1] = width % 256;
      header.writeUInt16LE(1, start + 4);
      header.writeUInt16LE(32, start + 6);
      header.writeUInt32LE(png.length, start + 8);
      header.writeUInt32LE(pos, start + 12);
      pos += png.length;
      return png;
    });
    await writeFile(
      join(import.meta.dirname, "../ui/app.ico"),
      Buffer.concat([header, ...images]),
    );
    await writeFile(
      join(import.meta.dirname, "../artifacts/icon.png"),
      images.at(-1),
    );
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
