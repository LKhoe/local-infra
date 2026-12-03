// What each container runs, for the project list. In order: the image's version label,
// the image tag (postgres:18-alpine, localinfra-s3:v2.4.1), and for ":latest" images (the
// apps deployed with deploy.sh) the "version" of package.json in the container's working
// dir, read once per container through Docker's read-only archive endpoint.
import { VERSION_LABEL } from "./containers.mjs";
import { workdirFile } from "./docker.mjs";

const PACKAGE_JSON_MAX_BYTES = 256 * 1024;

// "repo/name:tag@sha256:..." -> "tag"; none for ":latest", bare names and image ids
export function imageTag(image) {
  const ref = (image || "").split("@")[0];
  if (ref.startsWith("sha256:")) return null;
  const colon = ref.lastIndexOf(":");
  if (colon < 0 || colon < ref.lastIndexOf("/")) return null;
  const tag = ref.slice(colon + 1);
  return tag && tag !== "latest" ? tag : null;
}

// docker: createDocker(); versionsFor(containers) -> Map id -> { version, source } (version null = none found)
export function createVersions(docker) {
  const cache = new Map();
  let pending = null;

  async function packageVersion(id) {
    const body = await workdirFile(docker, id, "package.json", PACKAGE_JSON_MAX_BYTES);
    if (!body) return null;
    const version = JSON.parse(body).version;
    return typeof version === "string" && version ? version : null;
  }

  async function resolveVersion(c) {
    if (c.imageVersion) return { version: c.imageVersion, source: "label " + VERSION_LABEL };
    const tag = imageTag(c.image);
    if (tag) return { version: tag, source: "image tag " + c.image.split("@")[0] };
    const version = await packageVersion(c.id);
    return { version, source: "package.json" };
  }

  return async function versionsFor(containers) {
    const ids = new Set(containers.map((c) => c.id));
    for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
    const queue = containers.filter((c) => !cache.has(c.id));
    if (queue.length && !pending) {
      const worker = async () => {
        while (queue.length) {
          const c = queue.shift();
          try {
            cache.set(c.id, await resolveVersion(c));
          } catch {
            // Docker busy or unreadable package.json: tried again on the next refresh
          }
        }
      };
      pending = Promise.all([worker(), worker(), worker(), worker()]).finally(() => (pending = null));
    }
    if (pending) await pending;
    return cache;
  };
}
