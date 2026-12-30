import { app, nativeImage } from "electron";
import { readdir, writeFile } from "node:fs/promises";
import { current, previous } from "./versions.mjs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
app.setPath("userData", mkdtempSync(join(tmpdir(), "desk-pixels-")));
app
  .whenReady()
  .then(async () => {
    const record = [];
    for (const file of (await readdir(join(previous, "artifacts"))).filter(
      (x) => x.endsWith(".png"),
    )) {
      const [a, b] = [previous, current].map((r) =>
        nativeImage.createFromPath(join(r, "artifacts", file)),
      );
      const { width, height } = a.getSize();
      if (
        !width ||
        !height ||
        b.getSize().width !== width ||
        b.getSize().height !== height
      )
        throw Error("Size mismatch " + file);
      const one = a.toBitmap(),
        two = b.toBitmap();
      let different = 0,
        noticeable = 0,
        abs = 0;
      for (let i = 0; i < one.length; i += 4)
        if (one.readUInt32LE(i) !== two.readUInt32LE(i)) {
          different++;
          const delta = Math.max(
            ...[0, 1, 2].map((k) => Math.abs(one[i + k] - two[i + k])),
          );
          abs += delta;
          if (delta > 12) noticeable++;
        }
      record.push({
        file,
        width,
        height,
        different,
        noticeable,
        mean: abs / (width * height),
        fraction: noticeable / (width * height),
      });
    }
    record.sort((a, b) => b.fraction - a.fraction);
    const result = {
      total: record.length,
      exact: record.filter((r) => !r.different).length,
      record,
    };
    await writeFile(
      join(current, "artifacts/ui-differential.json"),
      JSON.stringify(result, null, 2),
    );
    console.log(
      JSON.stringify({
        screens: record.length,
        exact: result.exact,
        worst: record
          .slice(0, 6)
          .map((r) => [r.file, +(r.fraction * 100).toFixed(4)]),
      }),
    );
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
