// Check ordering, release fallback and cooldowns adapted from Context Manager (MIT).
import { join, dirname, basename } from "node:path";
import { copyFile, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { atomic, optional } from "../library.mjs";
import {
  manifestCandidate,
  newerVersion,
  releaseUpdate,
  repository,
} from "./artifact.mjs";
import { releaseMatrixURL, releaseAPI, updateSourceError } from "./source.mjs";
import { downloadVerified } from "./download.mjs";
const helper = "CourseDesk-Maintenance.exe";
export const releases = repository + "releases/latest";
const options = [
  ["release-file", releaseMatrixURL],
  ["github-api", releaseAPI],
];

export async function checkVersion(current, fetcher, now = Date.now) {
  const failures = [];
  for (const [source, url] of options) {
    try {
      const response = await fetcher(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": "FZU-CourseDesk",
          "Cache-Control": "no-cache",
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw await updateSourceError(response, source, now());
      const doc = await response.json();
      if (source === "release-file") {
        const entry = manifestCandidate(doc);
        if (!entry) throw Error("没有适用于 Windows x64 的版本");
        return {
          source,
          update: newerVersion(entry.version, current) ? entry : null,
        };
      }
      if (!/^v\d+\.\d+\.\d+$/.test(doc.tag_name) || doc.draft || doc.prerelease)
        throw Error("发布信息无效");
      const update = releaseUpdate(doc, current);
      if (!update && newerVersion(doc.tag_name.slice(1), current))
        throw Error("发布文件不完整");
      return { source, update };
    } catch (error) {
      failures.push(error);
    }
  }
  throw (
    failures.find((e) => e.code === "rate_limited") ??
    failures.find((e) => e.retryAt) ??
    Object.assign(Error("未能核对 GitHub 版本，请稍后重试或使用本地安装包。"), {
      retryAt: now() + 60000,
    })
  );
}

async function handoff(folder, version, digest) {
  const file = join(folder, helper);
  await copyFile(join(dirname(process.execPath), helper), file);
  await new Promise((resolve, reject) => {
    const p = spawn(file, ["--apply", version, digest], {
      detached: true,
      cwd: folder,
      windowsHide: true,
      stdio: "ignore",
    });
    p.once("error", reject);
    p.once("spawn", () => {
      p.unref();
      resolve();
    });
  });
}
export function createUpdateManager({
  profile,
  current,
  fetcher = fetch,
  now = Date.now,
  notify = () => {},
  launch = handoff,
  installed = process.platform === "win32" &&
    process.arch === "x64" &&
    existsSync(join(dirname(process.execPath), helper)) &&
    existsSync(join(dirname(process.execPath), "payload-manifest.json")),
}) {
  const file = join(profile, "updates.json"),
    cache = join(profile, "ota");
  let config = { auto: false, checkedAt: 0 },
    phase = "idle",
    message = "",
    retryAt = 0,
    entry = null,
    checking,
    folder,
    ready,
    control = "",
    downloaded = 0,
    closed = false;
  const state = () => ({
    current,
    installed,
    auto: config.auto,
    phase,
    checkedAt: config.checkedAt,
    version: entry?.version,
    total: entry?.size,
    downloaded,
    message,
    source: config.source,
  });
  const emit = () => {
    if (!closed) notify(state());
    return state();
  };
  const persist = async () => {
    await atomic(file, config);
  };
  const busy = () =>
    ["downloading", "paused", "verifying", "installing", "ready"].includes(
      phase,
    );
  const clear = async (dir) => {
    if (
      dir &&
      dirname(dir) === cache &&
      /^update-[a-z0-9]{6}$/i.test(basename(dir))
    )
      await rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 300,
      }).catch(() => {});
  };
  const init = async () => {
    const saved = await optional(file, {}).catch(() => ({}));
    config = {
      auto: saved.auto === true,
      checkedAt:
        saved.checkedVersion === current ? Number(saved.checkedAt) || 0 : 0,
      checkedVersion: current,
      source: saved.checkedVersion === current ? saved.source : null,
    };
    if (
      saved.checkedVersion === current &&
      saved.latest &&
      newerVersion(saved.latest, current)
    ) {
      entry = { version: saved.latest };
      phase = "available";
    }
    for (const part of await readdir(cache, { withFileTypes: true }).catch(
      () => [],
    )) {
      if (part.isDirectory() && !part.isSymbolicLink())
        await clear(join(cache, part.name));
    }
    if (
      config.auto &&
      (!config.checkedAt || now() - config.checkedAt >= 6 * 3600000)
    )
      void check();
    return state();
  };
  async function check() {
    if (checking) return checking;
    if (busy() || now() < retryAt) return state();
    phase = "checking";
    message = "";
    emit();
    checking = (async () => {
      try {
        const { source, update } = await checkVersion(current, fetcher, now);
        entry = update;
        config = {
          ...config,
          checkedAt: now(),
          source,
          checkedVersion: current,
          latest: update?.version,
        };
        await persist();
        phase = entry ? "available" : "current";
      } catch (e) {
        entry = null;
        phase = "error";
        message = e.message;
        retryAt = e.retryAt ?? now() + 60000;
      }
      return emit();
    })().finally(() => {
      checking = null;
    });
    return checking;
  }
  async function download(candidate) {
    try {
      await mkdir(cache, { recursive: true });
      folder = await mkdtemp(join(cache, "update-"));
      ready = await downloadVerified(candidate, folder, {
        fetcher,
        control: () => control,
        onProgress: (event) => {
          if (event.downloaded != null) downloaded = event.downloaded;
          phase =
            event.stage === "verify"
              ? "verifying"
              : event.stage === "paused"
                ? "paused"
                : "downloading";
          emit();
        },
      });
      phase = "ready";
    } catch (e) {
      await clear(folder);
      folder = null;
      ready = null;
      phase = e.code === "UPDATE_CANCELLED" ? "available" : "error";
      message = e.code === "UPDATE_CANCELLED" ? "已取消下载。" : e.message;
    }
    emit();
  }
  async function action({ op, enabled, version } = {}) {
    if (op === "status") return state();
    if (op === "auto") {
      if (typeof enabled !== "boolean") throw Error("请选择自动检查方式。");
      config.auto = enabled;
      await persist();
      return emit();
    }
    if (op === "check") return check();
    if (op === "download") {
      if (!installed || busy() || !entry || entry.version !== version)
        throw Error("请先检查可用版本。");
      // Re-read the trusted feed on every download. Never fetch URLs from cached state.
      await check();
      if (!entry || phase !== "available" || entry.version !== version)
        return state();
      downloaded = 0;
      phase = "downloading";
      control = "";
      message = "";
      void download(entry);
      return emit();
    }
    if (
      ["pause", "resume", "cancel"].includes(op) &&
      ["downloading", "paused"].includes(phase)
    ) {
      if (control !== "cancel") control = op;
      return state();
    }
    if (op === "cancel" && phase === "ready") {
      ready = null;
      phase = "available";
      downloaded = 0;
      const old = folder;
      folder = null;
      await clear(old);
      return emit();
    }
    if (
      op === "install" &&
      phase === "ready" &&
      installed &&
      ready &&
      version === entry.version
    ) {
      phase = "installing";
      emit();
      try {
        await launch(folder, version, ready.digest);
      } catch (e) {
        phase = "ready";
        message = "更新程序未能启动，请重试或运行本地安装包。";
        emit();
        throw e;
      }
      return state();
    }
    throw Error("更新状态已改变，请刷新。");
  }
  return {
    init,
    action,
    state,
    close() {
      closed = true;
      control = "cancel";
    },
  };
}
