// What the nightly backup holds and how its last run went, from the JSON that backup/status.sh
// writes inside localinfra-backup (read with docker.file, cached BACKUP_TTL_MS):
//   /run/backup-status/<job>.json      the last run, good or not (gone after a restart)
//   /backups/<job>/last_success.json   the last good run, with the files of its set
//   /backups/<job>/last_success        the healthcheck's timestamp (older backup images only write this)
// Never the container's environment: it holds the Postgres password.
// backup/fixtures/ holds examples of these files; test.mjs reads them.

export const BACKUP_JOBS = [
  { key: "postgres", label: "Postgres", c: "postgres", what: "Roles and passwords (globals.sql) and one pg_dump per database, restored with pg_restore." },
  { key: "homeassistant", label: "Home Assistant", c: "homeassistant", what: "A copy of Home Assistant's own newest backup (encrypted .tar, made daily at 03:30)." },
  { key: "garage", label: "S3 (Garage)", c: "s3", what: "A snapshot of Garage's metadata (buckets, keys, object index) and its node identity; the files themselves stay on the RAID drive." },
];
const BACKUP_FILE_MAX_BYTES = 64 * 1024;
const BACKUP_TTL_MS = 60 * 1000;
// Same window as the backup container's healthcheck
export const BACKUP_STALE_MS = 26 * 3600 * 1000;

// A status.sh JSON, or null when it is missing or not one
export const parseStatus = (text) => {
  try {
    const value = text ? JSON.parse(text) : null;
    return value && typeof value === "object" && typeof value.finished === "number" ? value : null;
  } catch {
    return null;
  }
};

// "2026-10-26T04:00:12-0300" (date +%Y-%m-%dT%H:%M:%S%z) -> ms
export function stampMs(text) {
  const m = (text || "").trim().match(/^([0-9-]+T[0-9:]+)([+-][0-9]{2}):?([0-9]{2})/);
  const ms = m ? Date.parse(m[1] + m[2] + ":" + m[3]) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

// The three files of one job (text or null each) -> its card's data and state:
// "unhealthy" when the last run failed or the last success is older than BACKUP_STALE_MS
export function jobState(job, { run, good, stamp }, now) {
  const lastGood = parseStatus(good);
  const lastRun = [parseStatus(run), lastGood].filter(Boolean).sort((a, b) => b.finished - a.finished)[0] || null;
  const successAt = Math.max(lastGood ? lastGood.finished * 1000 : 0, stampMs(stamp) || 0) || null;
  let state = "unknown";
  if (lastRun && !lastRun.ok) state = "unhealthy";
  else if (successAt) state = now - successAt < BACKUP_STALE_MS ? "ok" : "unhealthy";
  return { ...job, lastRun, lastGood, successAt, state };
}

// docker: createDocker(); name: the backup container's name.
// backups(snap) -> { name, container (null = not running here), jobs }
export function createBackups(docker, name) {
  let cache = { at: 0, value: null, pending: null };

  async function readJob(id, job) {
    const read = (file) => docker.file(id, file, BACKUP_FILE_MAX_BYTES);
    const [run, good, stamp] = await Promise.all([
      read("/run/backup-status/" + job.key + ".json"),
      read("/backups/" + job.key + "/last_success.json"),
      read("/backups/" + job.key + "/last_success"),
    ]);
    return jobState(job, { run, good, stamp }, Date.now());
  }

  return async function backups(snap) {
    const c = snap.containers.find((x) => x.name === name);
    if (!c) return { name, container: null, jobs: [] };
    if (cache.value && cache.value.container.id === c.id && Date.now() - cache.at < BACKUP_TTL_MS) return cache.value;
    if (!cache.pending) {
      cache.pending = Promise.all(BACKUP_JOBS.map((job) => readJob(c.id, job).catch(() => ({ ...job, state: "unknown", error: true }))))
        .then((jobs) => {
          cache = { at: Date.now(), value: { name, container: c, jobs }, pending: null };
          return cache.value;
        })
        .finally(() => (cache.pending = null));
    }
    return cache.pending;
  };
}
