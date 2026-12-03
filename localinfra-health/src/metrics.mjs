// Light, anonymous usage metrics of the apps (local-infra/metrics): localinfra-metrics keeps them
// in Postgres and writes a summary every minute to /run/metrics/summary.json, read here with
// docker.file like the backup status (cached METRICS_TTL_MS). This app joins no network and
// holds no key for it. Routes are patterns and error messages are scrubbed by the service.
const METRICS_FILE = "/run/metrics/summary.json";
const METRICS_TTL_MS = 60 * 1000;
const METRICS_MAX_BYTES = 512 * 1024;
export const RANGES = [["24h", "24 h"], ["7d", "7 days"], ["30d", "30 days"]];
// Thresholds for the 75th percentile (good up to, poor above): Google's for the Web Vitals;
// NAV, the time from a click to the new route painted, is ours
export const VITALS = [
  { key: "LCP", what: "Largest Contentful Paint", good: 2500, poor: 4000 },
  { key: "INP", what: "Interaction to Next Paint", good: 200, poor: 500 },
  { key: "CLS", what: "Cumulative Layout Shift", good: 0.1, poor: 0.25 },
  { key: "FCP", what: "First Contentful Paint", good: 1800, poor: 3000 },
  { key: "TTFB", what: "Time to First Byte", good: 800, poor: 1800 },
  { key: "NAV", what: "In-app navigation: click to new route painted", good: 1000, poor: 2500 },
];

// The summary file's text -> the summary, or null when it isn't one
export function parseSummary(text) {
  const summary = text ? JSON.parse(text) : null;
  return summary && typeof summary.apps === "object" && summary.apps ? summary : null;
}

// docker: createDocker(); name: the metrics container's name.
// metricsSummary(snap) -> { name, container (null = not running here), summary (null = none yet) }
export function createMetrics(docker, name) {
  let cache = { at: 0, id: null, value: null, pending: null };

  return async function metricsSummary(snap) {
    const c = snap.containers.find((x) => x.name === name);
    if (!c) return { name, container: null, summary: null };
    if (cache.id === c.id && Date.now() - cache.at < METRICS_TTL_MS) return cache.value;
    if (!cache.pending) {
      cache.pending = docker
        .file(c.id, METRICS_FILE, METRICS_MAX_BYTES)
        .then(parseSummary)
        .catch(() => null)
        .then((summary) => {
          cache = { at: Date.now(), id: c.id, value: { name, container: c, summary }, pending: null };
          return cache.value;
        })
        .finally(() => (cache.pending = null));
    }
    return cache.pending;
  };
}
