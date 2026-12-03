// The Docker API, read-only: GETs through the socket proxy (or the unix socket when run locally).
import http from "node:http";

// The first regular file in a tar stream (GET /archive answers with a tar)
export function firstTarFile(buf) {
  for (let off = 0; off + 512 <= buf.length; ) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) return null;
    const size = parseInt(header.subarray(124, 136).toString("latin1").replace(/[^0-7]/g, "") || "0", 8);
    const type = String.fromCharCode(header[156]);
    if (type === "0" || type === "\0") return buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return null;
}

// target: { socketPath } or { host, port }
// get(path) -> parsed JSON; file(id, path, maxBytes) -> text, or null when the file doesn't exist.
// Both reject on a timeout (5 s), a non-200 answer or a body over the cap.
export function createDocker(target) {
  // Raw body of a GET; the error carries the HTTP status (404 = no such file, for /archive)
  function raw(path, maxBytes = Infinity) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        { ...target, path, method: "GET", timeout: 5000 },
        (res) => {
          const chunks = [];
          let size = 0;
          // Without this an aborted response raises an error nothing catches, and the app exits
          res.on("error", reject);
          res.on("data", (chunk) => {
            size += chunk.length;
            if (size > maxBytes) {
              reject(new Error("Docker API response too large"));
              return req.destroy();
            }
            chunks.push(chunk);
          });
          res.on("end", () => {
            if (res.statusCode !== 200) return reject(Object.assign(new Error("Docker API " + res.statusCode), { status: res.statusCode }));
            resolve(Buffer.concat(chunks));
          });
        },
      );
      req.on("timeout", () => req.destroy(new Error("Docker API timeout")));
      req.on("error", reject);
      req.end();
    });
  }

  const get = async (path) => JSON.parse((await raw(path)).toString("utf8"));

  // One file of a container (running or not) through the read-only archive endpoint, like
  // docker cp; null when it doesn't exist
  async function file(id, path, maxBytes) {
    let tar;
    try {
      tar = await raw("/containers/" + id + "/archive?path=" + encodeURIComponent(path), maxBytes + 1024);
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
    const body = firstTarFile(tar);
    return body ? body.toString("utf8") : null;
  }

  return { get, file };
}

// A file in the container's working dir (where package.json and localinfra.json sit); null when
// the container has no working dir or the file isn't there
export async function workdirFile(docker, id, name, maxBytes) {
  const info = await docker.get("/containers/" + id + "/json");
  const dir = info.Config?.WorkingDir;
  if (!dir) return null;
  return docker.file(id, (dir.endsWith("/") ? dir : dir + "/") + name, maxBytes);
}
