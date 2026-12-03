// Memory of each running container: one one-shot stats call per container, only while a status
// page is open, cached for MEMORY_TTL_MS and at most 4 calls at a time.
import os from "node:os";

// Memory readings are shared by every open status page for this long
const MEMORY_TTL_MS = 10000;

// docker: createDocker(); memoryFor(containers) -> Map id -> { used, limit } (limit null = none)
export function createMemory(docker) {
  let cache = { at: 0, byId: new Map(), pending: null };

  async function readMemory(id) {
    const s = await docker.get("/containers/" + id + "/stats?stream=false&one-shot=true");
    const m = s.memory_stats || {};
    const st = m.stats || {};
    // Same number as `docker stats`: usage minus the page cache that can be dropped
    const pageCache = st.inactive_file ?? st.total_inactive_file ?? 0;
    const used = Math.max(0, (m.usage || 0) - pageCache);
    // Without a limit Docker reports the host's memory
    const limit = m.limit && m.limit < os.totalmem() * 0.98 ? m.limit : null;
    return m.usage == null ? null : { used, limit };
  }

  async function memoryFor(targets) {
    if (Date.now() - cache.at < MEMORY_TTL_MS) return cache.byId;
    if (cache.pending) return cache.pending;
    cache.pending = (async () => {
      const byId = new Map();
      const queue = targets.filter((c) => c && c.running);
      const worker = async () => {
        while (queue.length) {
          const c = queue.shift();
          try {
            const reading = await readMemory(c.id);
            if (reading) byId.set(c.id, reading);
          } catch {
            // left blank on the page
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      cache = { at: Date.now(), byId, pending: null };
      return byId;
    })().finally(() => (cache.pending = null));
    return cache.pending;
  }

  return memoryFor;
}
