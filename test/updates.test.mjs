import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
  checkVersion,
  createUpdateManager,
} from "../desktop/updates/manager.mjs";
import { releaseAPI, releaseMatrixURL } from "../desktop/updates/source.mjs";
import {
  artifactFilename,
  manifestCandidate,
  repository,
  newerVersion,
} from "../desktop/updates/artifact.mjs";
import { downloadVerified } from "../desktop/updates/download.mjs";

const version = "2.4.0",
  tag = "v" + version;
const bytes = Buffer.from("test-only release");
const filename = artifactFilename(version);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const entry = { filename, sha256, size: bytes.length };
const matrix = {
  schemaVersion: 2,
  version,
  tag,
  assets: { "win32-x64": entry },
};
const update = manifestCandidate(matrix);
const checksum = () => new Response(sha256 + "  " + filename + "\n");
async function temp(t) {
  const folder = await mkdtemp(join(tmpdir(), "cd-release-"));
  t.after(async () => {
    await rm(folder, { recursive: true, force: true });
  });
  return folder;
}
async function until(f) {
  for (let i = 0; i < 100; i++) {
    if (f()) return;
    await wait(25);
  }
  assert.fail("time out");
}
test("Windows v2 feed pins product, platform, exact version and download host", async () => {
  assert.ok(newerVersion("2.10.0", "2.9.9"));
  assert.ok(!newerVersion(version, version));
  assert.equal(
    artifactFilename("2.3.0", { platform: "darwin", arch: "arm64" }),
    null,
  );
  assert.equal(
    update.url,
    repository + "releases/download/" + tag + "/" + filename,
  );
  assert.throws(() => manifestCandidate({ ...matrix, tag: "v1.0.0" }));
  for (const invalid of [
    { filename: "../../other.exe" },
    { size: 999999999 },
    { sha256: "bad" },
  ])
    assert.throws(() =>
      manifestCandidate({
        ...matrix,
        assets: { "win32-x64": { ...entry, ...invalid } },
      }),
    );
  const check = await checkVersion(version, async () => Response.json(matrix));
  assert.equal(check.update, null);
  const fallback = await checkVersion("2.3.0", async (url) => {
    if (url === releaseMatrixURL) return new Response(null, { status: 404 });
    assert.equal(url, releaseAPI);
    return Response.json({
      tag_name: tag,
      assets: [update.url, update.checksumURL].map((href) => ({
        state: "uploaded",
        name: href.split("/").at(-1),
        size: bytes.length,
        browser_download_url: href,
      })),
    });
  });
  assert.equal(fallback.source, "github-api");
  assert.equal(fallback.update.url, update.url);
});
test("OTA defaults off, persists opt-in, verifies before explicit installer launch", async (t) => {
  const profile = await temp(t);
  const requests = [];
  let launches = 0;
  const options = {
    profile,
    current: "2.3.0",
    installed: true,
    fetcher: async (url) => {
      requests.push(url);
      if (url === releaseMatrixURL) return Response.json(matrix);
      if (url === update.url) return new Response(bytes);
      assert.equal(url, update.checksumURL);
      return checksum();
    },
    launch: async (folder, v, digest) => {
      launches++;
      assert.equal(digest, sha256);
      assert.equal(v, version);
      assert.deepEqual(await readFile(join(folder, filename)), bytes);
    },
  };
  const app = createUpdateManager(options);
  assert.equal((await app.init()).auto, false);
  assert.deepEqual(requests, []);
  await app.action({ op: "auto", enabled: true });
  assert.equal((await app.action({ op: "check" })).version, version);
  await app.action({ op: "download", version });
  await until(() => app.state().phase === "ready");
  assert.equal(launches, 0);
  assert.deepEqual(requests, [
    releaseMatrixURL,
    releaseMatrixURL,
    update.checksumURL,
    update.url,
  ]);
  await app.action({ op: "install", version });
  assert.equal(launches, 1);
  await assert.rejects(app.action({ op: "install", version }));
  app.close();
  const restored = createUpdateManager(options);
  assert.equal((await restored.init()).auto, true);
  assert.equal(requests.length, 4);
  assert.equal(restored.state().version, version);
  await restored.action({ op: "auto", enabled: false });
  assert.equal((await createUpdateManager(options).init()).auto, false);
});
test("checksum, origin and content failures all fail closed", async (t) => {
  const dir = await temp(t);
  for (const other of [
    { url: "https://example.org/file" },
    { checksumURL: "https://example.org/file.sha256" },
    { filename: "../bad" },
  ]) {
    await assert.rejects(
      downloadVerified({ ...update, ...other }, dir, {
        fetcher: () => assert.fail("bad origin"),
      }),
      /来源无效/,
    );
  }
  for (const invalid of [
    new Response("bad"),
    new Response(Buffer.alloc(bytes.length)),
    new Response(Buffer.alloc(bytes.length + 1)),
  ]) {
    await assert.rejects(
      downloadVerified(update, dir, {
        fetcher: async (url) => (url === update.url ? invalid : checksum()),
      }),
      /校验失败|大小异常/,
    );
    assert.deepEqual(await readdir(dir), []);
  }
  await assert.rejects(
    downloadVerified(update, dir, {
      fetcher: async () => new Response("f".repeat(64) + "  " + filename),
    }),
    /不一致/,
  );
  assert.deepEqual(await readdir(dir), []);
});
test("pause / resume uses Range, cancel removes partial data", async (t) => {
  const dir = await temp(t);
  let op = "";
  const offsets = [];
  const result = await downloadVerified(update, dir, {
    control: () => op,
    onProgress: (event) => {
      if (event.downloaded === 4 && event.stage === "download" && !op)
        op = "pause";
      if (event.stage === "paused") op = "resume";
    },
    fetcher: async (url, { headers }) => {
      if (url === update.checksumURL) return checksum();
      offsets.push(headers.Range);
      if (headers.Range)
        return new Response(bytes.subarray(4), {
          status: 206,
          headers: {
            "content-range": `bytes 4-${bytes.length - 1}/${bytes.length}`,
          },
        });
      return new Response(bytes.subarray(0, 4));
    },
  });
  assert.deepEqual(offsets, [undefined, "bytes=4-"]);
  assert.equal(result.digest, sha256);
  await assert.rejects(
    downloadVerified(update, dir, { control: () => "cancel" }),
    { code: "UPDATE_CANCELLED" },
  );
  assert.deepEqual(await readdir(dir), [filename]);
});
test("failed recheck never downloads a stale update", async (t) => {
  const profile = await temp(t);
  let offline = false;
  const app = createUpdateManager({
    profile,
    current: "2.3.0",
    installed: true,
    fetcher: async (url) => {
      assert.ok(url === releaseMatrixURL || url === releaseAPI);
      return offline
        ? new Response(null, { status: 429 })
        : Response.json(matrix);
    },
  });
  await app.init();
  await app.action({ op: "check" });
  offline = true;
  const res = await app.action({ op: "download", version });
  assert.equal(res.phase, "error");
  assert.equal(res.version, undefined);
  assert.match(res.message, /限流/);
});
