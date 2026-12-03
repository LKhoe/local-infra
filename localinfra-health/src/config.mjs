// Container Health: umbrelOS widgets + a status page for the containers you run
// yourself (local-infra, your projects), skipping the ones umbrelOS manages.
//
// Read-only by design (the one thing it does besides reading is the speed test, which only makes
// outbound requests when someone presses its button): the only Docker API calls are GET /containers/json and, for
// the status page only, GET /containers/<id>/stats (one-shot memory reading) and, once
// per container, GET /containers/<id>/json + /archive to read its app version and manifest.
// The status page also shows each app's icon, fetched from its public address.
// No dependencies; runs on a stock node:alpine image.
//
// Written as the modules in localinfra-health/src and joined into the single shipped file
// server.mjs.template by scripts/build-health.mjs. That file is a ".template" because umbrelOS app
// updates only copy whitelisted files (docker-compose.yml, *.template, ...). Templates are rendered
// with envsubst, so no source file may contain the dollar sign at all: no template literals, no
// regex end anchors. The build refuses one.

// Everything the environment can change. Defaults are the Pi's.
export function configFromEnv(env) {
  const host = env.DOCKER_HOST || "";
  let docker;
  if (!host) {
    // Without DOCKER_HOST (local runs) it reads the unix socket directly
    docker = { socketPath: env.DOCKER_SOCKET || "/var/run/docker.sock" };
  } else {
    // On the Pi the app talks to a read-only socket proxy (DOCKER_HOST=tcp://socket-proxy:2375)
    const url = new URL(host.replace(/^tcp:/, "http:"));
    if (url.protocol !== "http:") throw new Error("DOCKER_HOST must be tcp://host:port");
    docker = { host: url.hostname, port: Number(url.port || 2375) };
  }
  return {
    port: Number(env.PORT || 3000),
    docker,
    // Containers umbrelOS starts carry this compose working dir; yours carry the
    // folder you deployed from (e.g. /Users/you/Code/project), so they stay visible.
    excludeWorkdirPrefixes: (env.EXCLUDE_WORKDIR_PREFIXES || "/opt/umbreld/")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    refresh: env.WIDGET_REFRESH || "30s",
    // The nightly backup container; its scripts write their results as JSON (backup/status.sh)
    backupContainer: env.BACKUP_CONTAINER || "localinfra-backup",
    metricsContainer: env.METRICS_CONTAINER || "localinfra-metrics",
    speed: {
      seconds: Math.min(20, Math.max(3, Number(env.SPEEDTEST_SECONDS) || 8)),
      // Most data one run moves in each direction
      maxBytes: Math.min(1000, Math.max(20, Number(env.SPEEDTEST_MAX_MB) || 300)) * 1000000,
    },
  };
}
