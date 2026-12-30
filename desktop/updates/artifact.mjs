// Compile-time clients use one-shot mode. The app passes its persistent
// engine to the async policy call, so the main event loop never blocks.
import { domain } from "../engine.mjs";
export const repository = "https://github.com/kasinglee/fzu-coursedesk/";
export const MAX_UPDATE_BYTES = 256 * 1024 * 1024;
export function policy(args, engine) {
  return domain(engine, "update", args);
}
export const artifactFilename = (version, target) =>
  policy({ action: "filename", version, target });
export const artifactForTarget = (candidate, target) =>
  !!candidate &&
  candidate.filename === artifactFilename(candidate.version, target);
export const manifestCandidate = (doc, target) =>
  policy({ action: "manifest", doc, target });
export const newerVersion = (version, current) =>
  policy({ action: "newer", version, current });
export const releaseUpdate = (doc, current, target) =>
  policy({ action: "release", doc, current, target });
