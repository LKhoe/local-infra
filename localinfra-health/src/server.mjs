// The HTTP side: routes for the widgets, the status page and the speed test, wired to the readers.
import http from "node:http";
import { pathToFileURL } from "node:url";
import { configFromEnv } from "./config.mjs";
import { createDocker } from "./docker.mjs";
import { snapshotOf, appContainers } from "./containers.mjs";
import { createMemory } from "./memory.mjs";
import { createVersions } from "./versions.mjs";
import { createUpdates } from "./updates.mjs";
import { createBackups } from "./backups.mjs";
import { createMetrics } from "./metrics.mjs";
import { createSpeedTest } from "./speedtest.mjs";
import { GLOBE, createSiteIcons } from "./icons.mjs";
import { createManifests } from "./manifest.mjs";
import { publicUrl, iconVersion, FAVICON } from "./page/html.mjs";
import { liveHtml, dockerDown } from "./page/live.mjs";
import { speedBody } from "./page/speed.mjs";
import { statusPage } from "./page/status.mjs";
import { projectsWidget, summaryWidget, gaugesWidget } from "./widgets.mjs";

// config: configFromEnv(). handle(req, res) answers one request; every cache lives in here, so
// each createHealth starts empty.
export function createHealth(config) {
  const docker = createDocker(config.docker);
  const snapshot = async () => snapshotOf(await docker.get("/containers/json?all=true"), config.excludeWorkdirPrefixes);
  const memoryFor = createMemory(docker);
  const versionsFor = createVersions(docker);
  const updatesFor = createUpdates();
  const backups = createBackups(docker, config.backupContainer);
  const metricsSummary = createMetrics(docker, config.metricsContainer);
  const speed = createSpeedTest(config.speed);
  const siteIcon = createSiteIcons();
  const manifestsFor = createManifests(docker);

  // The part of the page that refreshes itself (GET /live every 15s)
  async function livePart() {
    try {
      const snap = await snapshot();
      const [mem, versions, updates, backed, metrics] = await Promise.all([
        memoryFor(snap.containers),
        versionsFor(snap.containers),
        updatesFor(snap),
        backups(snap),
        metricsSummary(snap),
      ]);
      return { snap, html: liveHtml({ snap, mem, versions, updates, backed, metrics }) };
    } catch (error) {
      return { snap: null, html: dockerDown(error) };
    }
  }

  async function page() {
    const live = await livePart();
    const manifests = live.snap ? await manifestsFor(appContainers(live.snap.containers)) : new Map();
    return statusPage({ live, speed: speed.state, speedSettings: config.speed, manifests });
  }

  async function siteIconFor(name) {
    const c = (await snapshot()).containers.find((x) => x.name === name);
    const pageUrl = c && c.url && publicUrl(c.url);
    const icon = pageUrl ? await siteIcon(pageUrl, iconVersion(c)) : null;
    // The icon comes from the app; never let it act as a page on this origin
    const headers = { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" };
    return icon?.body
      ? { type: icon.type, body: icon.body, cache: icon.old ? "private, max-age=300" : "private, max-age=3600", headers }
      : { type: "image/svg+xml", body: GLOBE, cache: "private, max-age=300", headers };
  }

  const json = (value) => ({ type: "application/json", body: JSON.stringify(value) });
  const routes = {
    "/widgets/projects": async () => json(await projectsWidget(snapshot, config.refresh)),
    "/widgets/summary": async () => json(await summaryWidget(snapshot, config.refresh)),
    "/widgets/gauges": async () => json(await gaugesWidget(snapshot, config.refresh)),
    "/healthz": async () => ({ type: "text/plain", body: "ok" }),
    "/favicon.svg": async () => ({ type: "image/svg+xml", body: FAVICON, cache: "public, max-age=86400" }),
    "/site-icon": async (url) => siteIconFor(url.searchParams.get("app")),
    "/live": async () => ({ type: "text/html; charset=utf-8", body: (await livePart()).html }),
    "/speedtest": async () => json({ running: speed.state.running, phase: speed.state.phase, html: speedBody(speed.state) }),
    "/": async () => ({ type: "text/html; charset=utf-8", body: await page() }),
  };

  // POST routes start something, so they refuse anything a browser could send from another site:
  // the custom header forces a CORS preflight (never answered here) and Sec-Fetch-Site must be ours
  const posts = {
    "/speedtest": async (url, req) => {
      const site = req.headers["sec-fetch-site"];
      if (req.headers["x-speedtest"] !== "1" || (site && site !== "same-origin")) return { status: 403, type: "application/json", body: '{"error":"Not allowed."}' };
      const { status, error } = speed.start();
      return { status, type: "application/json", body: JSON.stringify(error ? { error } : { started: true }) };
    },
  };

  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const route = req.method === "GET" ? routes[url.pathname] : req.method === "POST" ? posts[url.pathname] : undefined;
    if (!route) {
      res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      return;
    }
    try {
      const { type, body, cache, headers, status } = await route(url, req);
      res
        .writeHead(status || 200, { "content-type": type, "cache-control": cache || "no-store", "x-content-type-options": "nosniff", ...headers })
        .end(body);
    } catch (error) {
      res.writeHead(500, { "content-type": "text/plain" }).end(String(error?.message || error));
    }
  }

  return { handle };
}

// Started by node, not imported (the tests import createHealth)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = configFromEnv(process.env);
  const { handle } = createHealth(config);
  http.createServer(handle).listen(config.port, () => console.log("Container Health listening on :" + config.port));
}
