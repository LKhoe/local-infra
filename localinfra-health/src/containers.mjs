// Which containers are yours, how healthy each is, and which local-infra resources it uses.
// Pure: takes the list GET /containers/json?all=true returns.

export const STATES = {
  ok: { rank: 0, emoji: "✅", label: "Healthy" },
  starting: { rank: 1, emoji: "⏳", label: "Starting" },
  unhealthy: { rank: 2, emoji: "⚠️", label: "Unhealthy" },
  stopped: { rank: 3, emoji: "❌", label: "Stopped" },
};

// What local-infra provides. A container uses a resource when it joins its network.
export const RESOURCES = [
  { key: "postgres", label: "Postgres", short: "PG", network: "localinfra_postgres", provider: "localinfra-postgres" },
  { key: "redis", label: "Redis", short: "RD", network: "localinfra_redis", provider: "localinfra-redis" },
  { key: "s3", label: "S3", short: "S3", network: "localinfra_s3", provider: "localinfra-s3" },
  { key: "llm", label: "LLM", short: "AI", network: "localinfra_llm", provider: "localinfra-llm" },
  { key: "metrics", label: "Metrics", short: "MX", network: "localinfra_metrics", provider: "localinfra-metrics" },
  // Every app on this network can be reached by the Cloudflare tunnel
  { key: "tunnel", label: "Tunnel", short: "CF", network: "localinfra_tunnel", provider: "localinfra-tunnel" },
];

// local-infra's own compose project: its helpers (the backup joins localinfra_postgres to dump
// it) are infrastructure, not apps, so the resource map leaves them out
export const LOCALINFRA_PROJECT = "localinfra";

// Opt-out for one-off containers: docker run --label localinfra.health.hide=true ...
const HIDE_LABEL = "localinfra.health.hide";
// Optional public URL of an app (the app template sets it from NEXT_PUBLIC_APP_URL)
const URL_LABEL = "localinfra.url";
// Version label an image can set (docker build --label / LABEL in the Dockerfile)
export const VERSION_LABEL = "org.opencontainers.image.version";

export function classify(container) {
  const status = container.Status || "";
  switch (container.State) {
    case "running":
      if (/\(unhealthy\)/.test(status)) return "unhealthy";
      if (/\(health: starting\)/.test(status)) return "starting";
      return "ok";
    case "restarting": // a restart loop is a problem, not progress
      return "unhealthy";
    default: // created, exited, paused, dead, removing
      return "stopped";
  }
}

// excludePrefixes: compose working dirs of the containers umbrelOS manages
export function isMine(container, excludePrefixes) {
  const labels = container.Labels || {};
  if (labels[HIDE_LABEL] === "true") return false;
  const workdir = labels["com.docker.compose.project.working_dir"] || "";
  return !excludePrefixes.some((prefix) => workdir.startsWith(prefix));
}

const worst = (states) =>
  states.reduce((a, b) => (STATES[b].rank > STATES[a].rank ? b : a), "ok");

function describe(c) {
  const name = (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, "");
  const networks = Object.keys(c.NetworkSettings?.Networks || {});
  return {
    id: c.Id,
    name,
    project: c.Labels?.["com.docker.compose.project"] || null,
    state: classify(c),
    running: c.State === "running" || c.State === "restarting",
    status: c.Status || c.State,
    image: c.Image,
    imageVersion: c.Labels?.[VERSION_LABEL] || null,
    url: c.Labels?.[URL_LABEL] || null,
    port: (c.Ports || []).find((p) => p.Type === "tcp")?.PrivatePort || 3000,
    // A provider doesn't "use" its own network
    uses: RESOURCES.filter((r) => networks.includes(r.network) && r.provider !== name).map((r) => r.key),
  };
}

// Docker's container list -> { projects, containers, counts }: your containers, one project per
// compose project (problems first), and how many are in each state
export function snapshotOf(list, excludePrefixes) {
  const containers = list.filter((c) => isMine(c, excludePrefixes)).map(describe);

  // One group per compose project; containers outside compose stand alone
  const groups = new Map();
  for (const c of containers) {
    const key = c.project || c.name;
    if (!groups.has(key)) groups.set(key, { name: key, containers: [] });
    groups.get(key).containers.push(c);
  }
  const projects = [...groups.values()]
    .map((g) => ({
      ...g,
      state: worst(g.containers.map((c) => c.state)),
      ok: g.containers.filter((c) => c.state === "ok").length,
      containers: g.containers.sort((a, b) => STATES[b.state].rank - STATES[a.state].rank || a.name.localeCompare(b.name)),
    }))
    // Problems first, so they stay visible in a small widget
    .sort((a, b) => STATES[b.state].rank - STATES[a.state].rank || a.name.localeCompare(b.name));

  const counts = { ok: 0, starting: 0, unhealthy: 0, stopped: 0 };
  for (const c of containers) counts[c.state]++;

  return { projects, containers, counts };
}

export function totals({ projects, containers, counts }) {
  return {
    containers: containers.length,
    okContainers: counts.ok,
    projects: projects.length,
    okProjects: projects.filter((p) => p.state === "ok").length,
    issues: containers.length - counts.ok,
  };
}

// The apps: your containers outside local-infra itself and that aren't one of its providers
export const appContainers = (containers) =>
  containers.filter((c) => c.project !== LOCALINFRA_PROJECT && !RESOURCES.some((r) => r.provider === c.name));
