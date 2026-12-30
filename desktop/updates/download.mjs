// Adapted from Context Manager (MIT). See third-party/Context-Manager-LICENSE.txt.

import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { repository, policy } from "./artifact.mjs";
export function expectedChecksum(text, filename) {
  const match = text.trim().match(/^([a-f0-9]{64})\s+\*?([^\r\n]+)$/i);
  if (!match || match[2] !== filename) throw Error("更新校验文件无效");
  return match[1].toLowerCase();
}
export function checkCancellation(control) {
  if (control() === "cancel")
    throw Object.assign(Error("更新已取消"), { code: "UPDATE_CANCELLED" });
}
export async function downloadVerified(
  update,
  directory,
  { engine, fetcher = fetch, onProgress = () => {}, control = () => null } = {},
) {
  const prefix = repository + "releases/download/";
  if (
    update.filename !==
      (await policy({ action: "filename", version: update.version }, engine)) ||
    update.url !== prefix + "v" + update.version + "/" + update.filename ||
    update.checksumURL !== update.url + ".sha256"
  )
    throw Error("更新来源无效");
  const target = path.join(directory, update.filename),
    stage = target + ".partial";
  let bytes = 0,
    lastReport = -Infinity,
    hash = crypto.createHash("sha256"),
    expected;
  const handle = await fsp.open(stage, "wx", 0o600);
  try {
    for (;;) {
      checkCancellation(control);
      if (control() === "pause") {
        onProgress({ stage: "paused", downloaded: bytes });
        while (control() === "pause")
          await new Promise((resolve) => setTimeout(resolve, 150));
        checkCancellation(control);
        onProgress({ stage: "download", downloaded: bytes });
      }
      const request = new AbortController();
      const timer = setInterval(() => {
        if (["cancel", "pause"].includes(control())) request.abort();
      }, 120);
      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(180000),
      ]);
      try {
        if (!expected) {
          const checksum = await fetcher(update.checksumURL, { signal });
          if (!checksum.ok) throw Error("无法下载更新校验文件");
          expected = expectedChecksum(await checksum.text(), update.filename);
          if (update.sha256 && update.sha256 !== expected)
            throw Error("版本文件与下载校验值不一致");
        }
        if (bytes === update.size) break;
        const response = await fetcher(update.url, {
          signal,
          headers: bytes ? { Range: "bytes=" + bytes + "-" } : {},
        });
        if (!response.ok || !response.body) throw Error("无法下载更新");
        if (bytes && response.status === 200) {
          await handle.truncate(0);
          bytes = 0;
          hash = crypto.createHash("sha256");
        } else if (
          bytes &&
          response.headers.get("content-range") !==
            "bytes " + bytes + "-" + (update.size - 1) + "/" + update.size
        )
          throw Error("更新文件大小异常");
        for await (const chunk of response.body) {
          if (request.signal.aborted) break;
          if (
            bytes + chunk.length > update.size ||
            bytes + chunk.length > 256 * 1024 * 1024
          )
            throw Error("更新文件大小异常");
          let offset = 0;
          while (offset < chunk.length)
            offset += (
              await handle.write(
                chunk,
                offset,
                chunk.length - offset,
                bytes + offset,
              )
            ).bytesWritten;
          hash.update(chunk);
          bytes += chunk.length;
          const now = performance.now();
          if (bytes === update.size || now - lastReport >= 250) {
            onProgress({ stage: "download", downloaded: bytes });
            lastReport = now;
          }
          if (["pause", "cancel"].includes(control())) {
            request.abort();
            break;
          }
        }
        if (!request.signal.aborted) break;
      } catch (error) {
        if (!request.signal.aborted) throw error;
      } finally {
        clearInterval(timer);
      }
    }
    checkCancellation(control);
    onProgress({ stage: "verify" });
    if (bytes !== update.size || hash.digest("hex") !== expected)
      throw Error("更新文件校验失败");
  } catch (error) {
    await handle.close();
    await fsp.rm(stage, { force: true });
    throw error;
  }
  await handle.close();
  await fsp.rename(stage, target);
  return { path: target, digest: expected };
}
