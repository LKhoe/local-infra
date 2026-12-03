// local-infra pins these images to a version in its .env. While a status page is open, the
// server looks up the newest release tag on Docker Hub (at most every UPDATE_TTL_MS) and the
// page suggests the update. Nothing is pulled or changed from here.
import os from "node:os";
import { imageTag } from "./versions.mjs";

const UPDATE_TTL_MS = 12 * 3600 * 1000;
const UPDATE_RETRY_MS = 3600 * 1000;

export const UPDATE_CHECKS = [
  { container: "localinfra-tunnel", name: "cloudflared", repo: "cloudflare/cloudflared", env: "CLOUDFLARED_VERSION", service: "tunnel",
    brand: "cloudflare", c: "tunnel", notes: "https://github.com/cloudflare/cloudflared/releases" },
];

// "2026.10.4" -> [2026, 10, 4]; null for "latest", build ids, "-arm64" suffixes...
export function releaseParts(tag) {
  const m = /^[0-9]+(\.[0-9]+){1,3}/.exec(tag || "");
  return m && m[0] === tag ? tag.split(".").map(Number) : null;
}

export function isNewer(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

// Docker's name for this machine's architecture (the Pi: arm64)
const DOCKER_ARCH = { x64: "amd64", arm64: "arm64", arm: "arm" }[os.arch()] || os.arch();

async function latestRelease(repo) {
  const res = await fetch("https://hub.docker.com/v2/repositories/" + repo + "/tags?page_size=50&ordering=last_updated", {
    signal: AbortSignal.timeout(5000),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error("Docker Hub " + res.status);
  let best = null;
  for (const t of (await res.json()).results || []) {
    const parts = releaseParts(t.name);
    // Only tags that have an image for this machine
    if (!parts || (Array.isArray(t.images) && !t.images.some((i) => i.architecture === DOCKER_ARCH))) continue;
    if (!best || isNewer(parts, best.parts)) best = { tag: t.name, parts };
  }
  return best ? best.tag : null;
}

// updatesFor(snap) -> Map container name -> { check, running, latest }, for the pinned images
// with a newer release
export function createUpdates() {
  // repo -> { at, ok, latest } or { pending, latest }
  const updateCache = new Map();

  function latestFor(repo) {
    const hit = updateCache.get(repo);
    if (hit && (hit.pending || Date.now() - hit.at < (hit.ok ? UPDATE_TTL_MS : UPDATE_RETRY_MS))) return hit;
    const latest = hit ? hit.latest : null;
    const pending = latestRelease(repo).then(
      (tag) => updateCache.set(repo, { at: Date.now(), ok: true, latest: tag }),
      () => updateCache.set(repo, { at: Date.now(), ok: false, latest }),
    );
    updateCache.set(repo, { pending, latest });
    return updateCache.get(repo);
  }

  // container name -> { check, running, latest }, for the pinned images with a newer release.
  // Waits a moment for a lookup in flight, else the next refresh shows it.
  return async function updatesFor(snap) {
    const found = new Map();
    for (const check of UPDATE_CHECKS) {
      const c = snap.containers.find((x) => x.name === check.container);
      const running = c && imageTag(c.image);
      if (!running || !releaseParts(running)) continue;
      let hit = latestFor(check.repo);
      if (hit.pending) {
        await Promise.race([hit.pending, new Promise((resolve) => setTimeout(resolve, 1500))]);
        hit = updateCache.get(check.repo);
      }
      const latest = hit.latest && releaseParts(hit.latest);
      if (latest && isNewer(latest, releaseParts(running))) found.set(c.name, { check, running, latest: hit.latest });
    }
    return found;
  };
}
