// node --test localinfra-health/test.mjs — Container Health against a fake Docker API (fake-docker.mjs).
// No network: the only container with an update check (localinfra-tunnel) is left out.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { fakeDocker, container, tarOf } from "./fake-docker.mjs";
import { configFromEnv } from "./src/config.mjs";
import { createDocker, firstTarFile } from "./src/docker.mjs";
import { snapshotOf, classify } from "./src/containers.mjs";
import { imageTag, createVersions } from "./src/versions.mjs";
import { releaseParts, isNewer } from "./src/updates.mjs";
import { BACKUP_JOBS, BACKUP_STALE_MS, jobState, stampMs } from "./src/backups.mjs";
import { iconCandidates, createSiteIcons } from "./src/icons.mjs";
import { parseManifest, createManifests, COLORS, GUIDES } from "./src/manifest.mjs";
import { STYLE } from "./src/page/style.mjs";
import { ICONS, BRANDS } from "./src/page/html.mjs";
import { guides } from "./src/page/guides.mjs";
import { createHealth } from "./src/server.mjs";
import { build, ORDER } from "../scripts/build-health.mjs";

const here = (path) => new URL(path, import.meta.url);
const fixture = (name) => readFileSync(here("../backup/fixtures/" + name), "utf8");
const POSTGRES = BACKUP_JOBS.find((j) => j.key === "postgres");
const HOUR = 3600 * 1000;

// ---------------------------------------------------------------- containers

test("classify: health from Docker's state and status", () => {
  assert.equal(classify({ State: "running", Status: "Up 1 hour" }), "ok");
  assert.equal(classify({ State: "running", Status: "Up 1 hour (healthy)" }), "ok");
  assert.equal(classify({ State: "running", Status: "Up 5 seconds (health: starting)" }), "starting");
  assert.equal(classify({ State: "running", Status: "Up 2 hours (unhealthy)" }), "unhealthy");
  assert.equal(classify({ State: "restarting", Status: "Restarting (1) 3 seconds ago" }), "unhealthy");
  assert.equal(classify({ State: "exited", Status: "Exited (0) 1 hour ago" }), "stopped");
});

test("snapshotOf: your containers only, one project per compose project, problems first", () => {
  const list = [
    container({ id: "a1", name: "app-web", project: "app", networks: ["localinfra_postgres", "localinfra_tunnel"] }),
    container({ id: "a2", name: "app-worker", project: "app", state: "exited", status: "Exited (1)" }),
    container({ id: "b1", name: "zeta", project: "zeta" }),
    container({ id: "c1", name: "localinfra-postgres", project: "localinfra", networks: ["localinfra_postgres"] }),
    container({ id: "d1", name: "umbrel-app", project: "umbrel-app", workdir: "/opt/umbreld/apps/x" }),
    container({ id: "e1", name: "hidden", project: "hidden", labels: { "localinfra.health.hide": "true" } }),
  ];
  const snap = snapshotOf(list, ["/opt/umbreld/"]);
  assert.deepEqual(snap.containers.map((c) => c.name).sort(), ["app-web", "app-worker", "localinfra-postgres", "zeta"]);
  assert.deepEqual(snap.projects.map((p) => [p.name, p.state, p.ok]), [["app", "stopped", 1], ["localinfra", "ok", 1], ["zeta", "ok", 1]]);
  assert.deepEqual(snap.projects[0].containers.map((c) => c.name), ["app-worker", "app-web"]);
  assert.deepEqual(snap.counts, { ok: 3, starting: 0, unhealthy: 0, stopped: 1 });
  const web = snap.containers.find((c) => c.name === "app-web");
  assert.deepEqual(web.uses, ["postgres", "tunnel"]);
  // A provider doesn't use its own network
  assert.deepEqual(snap.containers.find((c) => c.name === "localinfra-postgres").uses, []);
});

// ---------------------------------------------------------------- versions and updates

test("imageTag: the tag, none for latest, digests and image ids", () => {
  assert.equal(imageTag("postgres:18-alpine"), "18-alpine");
  assert.equal(imageTag("ghcr.io/x/y:v2.4.1@sha256:abc"), "v2.4.1");
  assert.equal(imageTag("localhost:5000/app"), null);
  assert.equal(imageTag("app:latest"), null);
  assert.equal(imageTag("sha256:0123"), null);
});

test("releaseParts and isNewer compare release tags", () => {
  assert.deepEqual(releaseParts("2026.11.2"), [2026, 11, 2]);
  assert.equal(releaseParts("latest"), null);
  assert.equal(releaseParts("2026.11.2-arm64"), null);
  assert.equal(isNewer([2026, 12, 0], [2026, 11, 2]), true);
  assert.equal(isNewer([2026, 11], [2026, 11, 0]), false);
});

test("versions: image label, then image tag, then package.json read through /archive (once)", async (t) => {
  const docker = await fakeDocker([
    container({ id: "a1", name: "labelled", image: "x:latest", labels: { "org.opencontainers.image.version": "3.1.0" } }),
    container({ id: "a2", name: "tagged", image: "postgres:18-alpine" }),
    container({ id: "a3", name: "app", files: { "/app/package.json": '{"version":"1.4.2"}' } }),
    container({ id: "a4", name: "bare" }),
  ]);
  t.after(docker.close);
  const versionsFor = createVersions(createDocker(docker.target));
  const snap = snapshotOf(await (await fetch(docker.url.replace("tcp:", "http:") + "/containers/json")).json(), []);
  const byName = async () => {
    const versions = await versionsFor(snap.containers);
    return Object.fromEntries(snap.containers.map((c) => [c.name, versions.get(c.id)]));
  };
  assert.deepEqual(await byName(), {
    labelled: { version: "3.1.0", source: "label org.opencontainers.image.version" },
    tagged: { version: "18-alpine", source: "image tag postgres:18-alpine" },
    app: { version: "1.4.2", source: "package.json" },
    bare: { version: null, source: "package.json" },
  });
  const reads = docker.requests.length;
  await byName();
  assert.equal(docker.requests.length, reads, "cached per container");
});

// ---------------------------------------------------------------- docker adapter

test("docker.file: the file's text, null for a missing one, and a size cap", async (t) => {
  assert.equal(firstTarFile(tarOf("/a/b.txt", "hello")).toString(), "hello");
  const docker = await fakeDocker([container({ id: "a1", name: "x", files: { "/f.txt": "x".repeat(5000) } })]);
  t.after(docker.close);
  const api = createDocker(docker.target);
  const id = "a1".padEnd(64, "0");
  assert.equal(await api.file(id, "/f.txt", 10000), "x".repeat(5000));
  assert.equal(await api.file(id, "/missing", 10000), null);
  await assert.rejects(api.file(id, "/f.txt", 100), /too large/);
  await assert.rejects(api.get("/containers/ffff/json"), (e) => e.status === 404);
});

// ---------------------------------------------------------------- backups (backup/fixtures)

test("backup status: a good run within the window is ok, its files listed", () => {
  const ok = JSON.parse(fixture("postgres-run-ok.json"));
  const j = jobState(POSTGRES, { run: fixture("postgres-run-ok.json"), good: fixture("postgres-run-ok.json"), stamp: null }, ok.finished * 1000 + 2 * HOUR);
  assert.equal(j.state, "ok");
  assert.equal(j.successAt, ok.finished * 1000);
  assert.deepEqual(j.lastGood.files.map((f) => f.name), ["globals.sql", "my_recipes.dump", "sports_cal.dump"]);
});

test("backup status: stale after BACKUP_STALE_MS", () => {
  const ok = JSON.parse(fixture("postgres-run-ok.json"));
  const j = jobState(POSTGRES, { run: null, good: fixture("postgres-run-ok.json"), stamp: null }, ok.finished * 1000 + BACKUP_STALE_MS + 1);
  assert.equal(j.state, "unhealthy");
});

test("backup status: a failed run after the last good one is unhealthy", () => {
  const failed = JSON.parse(fixture("postgres-run-failed.json"));
  const good = JSON.parse(fixture("postgres-run-ok.json"));
  // The failure is the night after the good run
  const run = JSON.stringify({ ...failed, started: failed.started + 86400, finished: failed.finished + 86400 });
  const j = jobState(POSTGRES, { run, good: JSON.stringify(good), stamp: null }, (good.finished + 86400 + 60) * 1000);
  assert.equal(j.state, "unhealthy");
  assert.equal(j.lastRun.error, "failed while dumping my_recipes");
  assert.equal(j.successAt, good.finished * 1000);
});

test("backup status: the old last_success stamp alone still counts; nothing at all is unknown", () => {
  const at = stampMs(fixture("postgres-last-success"));
  assert.equal(at, JSON.parse(fixture("postgres-run-ok.json")).finished * 1000);
  assert.equal(jobState(POSTGRES, { run: null, good: null, stamp: fixture("postgres-last-success") }, at + HOUR).state, "ok");
  assert.equal(jobState(POSTGRES, { run: null, good: "not json", stamp: "garbage" }, at).state, "unknown");
});

// ---------------------------------------------------------------- icons

test("backup jobs: each card has an icon and a colour", () => {
  for (const j of BACKUP_JOBS) {
    assert.ok(Object.hasOwn(ICONS, j.c) || Object.hasOwn(BRANDS, j.c), j.key + " has no icon");
  }
});

test("iconCandidates: SVG first, then a 32-256 px bitmap, apple-touch, .ico; only http(s)", () => {
  const html =
    '<link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/apple.png">' +
    '<link rel="icon" type="image/png" sizes="1024x1024" href="/big.png"><link rel="icon" sizes="64x64" href="/64.png">' +
    '<link rel="icon" href="javascript:alert(1)"><link rel="icon" href="/logo.svg">';
  assert.deepEqual(iconCandidates(html, "https://app.example.com/"), [
    "https://app.example.com/logo.svg",
    "https://app.example.com/64.png",
    "https://app.example.com/big.png",
    "https://app.example.com/apple.png",
    "https://app.example.com/favicon.ico",
  ]);
});

test("siteIcon: kept until the app is deployed again, asking past the caches on the way", async (t) => {
  let icon = "old";
  let up = true;
  const asked = [];
  const app = http.createServer((req, res) => {
    asked.push(req.url);
    if (!up) return res.writeHead(502).end();
    if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end('<link rel="icon" href="/favicon.png">');
    res.writeHead(200, { "content-type": "image/png" }).end(icon);
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const page = "http://127.0.0.1:" + app.address().port + "/";
  const siteIcon = createSiteIcons();
  const text = async (version) => String((await siteIcon(page, version)).body);

  assert.deepEqual(await Promise.all([text("a"), text("a")]), ["old", "old"]);
  icon = "new";
  assert.equal(await text("a"), "old");
  assert.deepEqual(asked, ["/", "/favicon.png?v=a"]);
  assert.equal(await text("b"), "new");
  assert.deepEqual(asked.slice(2), ["/", "/favicon.png?v=b"]);

  // Still starting after a deploy: the icon it had, marked so that nobody keeps it for long
  up = false;
  const starting = await siteIcon(page, "c");
  assert.deepEqual([String(starting.body), starting.old], ["new", true]);
  // Never had one: no body, the page shows the globe
  assert.equal((await createSiteIcons()(page, "a")).body, undefined);
});

// ---------------------------------------------------------------- app manifest

const row = (extra) => ({ name: "Google sign-in", icon: "google", color: "google", ...extra });

test("manifest: rows map to the page's shape", () => {
  const m = parseManifest(JSON.stringify({
    integrations: [
      row({ tags: ["Sign-in"], env: ["GOOGLE_CLIENT_ID"], callback: "/api/auth/callback/google", guide: "google", link: { url: "https://x.example", label: "X" } }),
      row({ name: "Spotify", icon: "spotify", color: "spotify", logos: ["deezer"], link: { url: "https://developer.spotify.com/dashboard", label: "Spotify dashboard" } }),
    ],
  }));
  assert.deepEqual(m.integrations, [
    // A guide wins over a link, as on the page
    { icon: "google", c: "google", name: "Google sign-in", tags: ["Sign-in"], env: ["GOOGLE_CLIENT_ID"], callback: "/api/auth/callback/google", guide: "google" },
    { icon: "spotify", c: "spotify", name: "Spotify", tags: [], logos: ["deezer"], link: ["https://developer.spotify.com/dashboard", "Spotify dashboard"] },
  ]);
  assert.equal(m.alexa, null);
});

test("manifest: rows that break a rule are dropped, the rest kept", () => {
  const bad = [
    row({ icon: "not-an-icon" }),
    row({ color: "red; background: url(x)" }),
    row({ link: { url: "javascript:alert(1)", label: "x" } }),
    row({ link: { url: "http://plain.example", label: "x" } }),
    row({ env: ["lower_case"] }),
    row({ env: ["OK", 'A"B'] }),
    row({ callback: "/cb\"><script>" }),
    row({ callback: "https://elsewhere.example/cb" }),
    row({ guide: "nope" }),
    row({ logos: ["feed"] }), // a stroke icon, not a brand logo
    row({ tags: "Sign-in" }),
    row({ name: "x".repeat(81) }),
    { name: "no icon" },
    "a string",
    null,
  ];
  // The good row first: only the first 12 rows are read
  const m = parseManifest(JSON.stringify({ integrations: [row(), ...bad.slice(0, 11)] }));
  assert.deepEqual(m.integrations, [{ icon: "google", c: "google", name: "Google sign-in", tags: [] }]);
  const rest = parseManifest(JSON.stringify({ integrations: bad.slice(11) }));
  assert.deepEqual(rest.integrations, []);
});

test("manifest: not JSON or not an object is no manifest; at most 12 rows; alexa needs every field", () => {
  assert.equal(parseManifest("{"), null);
  assert.equal(parseManifest("[]"), null);
  assert.equal(parseManifest("null"), null);
  assert.equal(parseManifest(JSON.stringify({ integrations: Array(20).fill(row()) })).integrations.length, 12);
  const alexa = { skill: "S", locales: "pt-BR", path: "/api/alexa", files: "alexa/", permissions: "None.", screen: "s", voice: "v", after: "a" };
  assert.deepEqual(parseManifest(JSON.stringify({ alexa })).alexa, alexa);
  assert.equal(parseManifest(JSON.stringify({ alexa: { ...alexa, voice: undefined } })).alexa, null);
  assert.equal(parseManifest(JSON.stringify({ alexa: { ...alexa, path: "javascript:x" } })).alexa, null);
});

test("manifest: every colour is a variable of the stylesheet, every guide exists", () => {
  for (const c of COLORS) assert.match(STYLE, new RegExp("--" + c + ":"), c);
  const html = guides(null, new Map());
  for (const g of GUIDES) assert.ok(html.includes('id="guide-' + g + '"'), g);
});

test("manifests: read from the working dir once per container, too large or missing = none", async (t) => {
  const good = JSON.stringify({ integrations: [row()] });
  const docker = await fakeDocker([
    container({ id: "a1", name: "with", files: { "/app/localinfra.json": good } }),
    container({ id: "a2", name: "without" }),
    container({ id: "a3", name: "huge", files: { "/app/localinfra.json": JSON.stringify({ integrations: [row({ what: "x".repeat(40000) })] }) } }),
    container({ id: "a4", name: "elsewhere", appDir: "/srv/app", files: { "/srv/app/localinfra.json": good } }),
  ]);
  t.after(docker.close);
  const manifestsFor = createManifests(createDocker(docker.target));
  const apps = snapshotOf(await (await fetch(docker.url.replace("tcp:", "http:") + "/containers/json")).json(), []).containers;
  assert.deepEqual([...(await manifestsFor(apps)).keys()].sort(), ["elsewhere", "with"]);
  const reads = docker.requests.length;
  await manifestsFor(apps);
  // Only the too-large one is tried again (the others are cached, found or not)
  assert.equal(docker.requests.filter((r) => r.includes("archive")).length, docker.requests.slice(0, reads).filter((r) => r.includes("archive")).length + 1);
});

// ---------------------------------------------------------------- the server

async function serve(containers, env = {}) {
  const docker = await fakeDocker(containers);
  const { handle } = createHealth(configFromEnv({ DOCKER_HOST: docker.url, ...env }));
  const server = http.createServer(handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  return {
    docker,
    get: (path, init) => fetch(base + path, init),
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await docker.close();
    },
  };
}

const evil = JSON.stringify({
  integrations: [row({ name: "<img src=x onerror=alert(1)>", what: "</p><script>alert(1)</script>" })],
  alexa: { skill: "<b>S</b>", locales: "pt-BR", path: "/api/alexa", files: "alexa/", permissions: "None.", screen: "s", voice: "v", after: "a" },
});

const world = () => [
  container({ id: "a1", name: "localinfra-postgres", project: "localinfra", image: "postgres:18-alpine", networks: ["localinfra_postgres"] }),
  container({ id: "a5", name: "localinfra-backup", project: "localinfra", image: "localinfra-backup:latest", networks: ["localinfra_postgres"],
    files: { "/backups/postgres/last_success.json": fixture("postgres-run-ok.json") } }),
  container({ id: "b1", name: "sports-cal", project: "sports-cal", networks: ["localinfra_postgres", "localinfra_tunnel"],
    labels: { "localinfra.url": "https://sports.example.com" }, files: { "/app/package.json": '{"version":"2.0.0"}', "/app/localinfra.json": evil } }),
  container({ id: "b2", name: "brain-gym", project: "brain-gym", state: "exited", status: "Exited (1) 1 minute ago" }),
];

test("server: widgets, page, routes, and only the GETs the socket proxy allows", async (t) => {
  const s = await serve(world());
  t.after(s.close);

  assert.equal(await (await s.get("/healthz")).text(), "ok");
  assert.equal((await s.get("/nope")).status, 404);
  assert.equal((await s.get("/healthz", { method: "DELETE" })).status, 404);

  const projects = await (await s.get("/widgets/projects")).json();
  assert.equal(projects.count, "3/4");
  assert.deepEqual(projects.items.map((i) => i.text), ["brain-gym 0/1", "localinfra 2/2", "sports-cal 1/1"]);
  assert.deepEqual((await (await s.get("/widgets/summary")).json()).items.map((i) => i.text), ["3/4", "2/3", "1"]);
  assert.equal((await (await s.get("/widgets/gauges")).json()).items[0].progress, 0.75);

  const res = await s.get("/");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const page = await res.text();
  assert.match(page, /<h2>Resource map<\/h2>/);
  assert.match(page, /v2\.0\.0/);
  assert.match(page, /roles \(globals\.sql\)/);
  // The manifest's text is escaped, never markup
  assert.ok(!page.includes("<img src=x"));
  assert.ok(!page.includes("<script>alert"));
  assert.ok(page.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(page.includes('data-alexa="/api/alexa"'));
  assert.ok(page.includes("&lt;b&gt;S&lt;/b&gt;"));

  // Same rule as -allowGET in docker-compose.yml
  const compose = readFileSync(here("docker-compose.yml"), "utf8");
  const allow = new RegExp(/-allowGET=(.*)/.exec(compose)[1].replace("$$", "$").replace("$", "(\\?|$)"));
  const outside = s.docker.requests.filter((r) => !r.startsWith("GET ") || !allow.test(r.slice(4)));
  assert.deepEqual(outside, []);
});

test("server: POST /speedtest refuses requests a browser could send from another site", async (t) => {
  const s = await serve(world());
  t.after(s.close);
  assert.equal((await s.get("/speedtest", { method: "POST" })).status, 403);
  assert.equal((await s.get("/speedtest", { method: "POST", headers: { "x-speedtest": "1", "sec-fetch-site": "cross-site" } })).status, 403);
  const state = await (await s.get("/speedtest")).json();
  assert.equal(state.running, false);
  assert.match(state.html, /No test since this app started/);
});

test("server: Docker down shows on the widgets and the page instead of failing", async (t) => {
  const { handle } = createHealth(configFromEnv({ DOCKER_HOST: "tcp://127.0.0.1:9" }));
  const server = http.createServer(handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  const projects = await (await fetch(base + "/widgets/projects")).json();
  assert.equal(projects.count, "?");
  assert.match(projects.items[0].text, /Docker unavailable/);
  const page = await fetch(base + "/");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Docker unavailable/);
});

// ---------------------------------------------------------------- the build

test("build: the committed server.mjs.template is a fresh build of src", () => {
  const read = (file) => readFileSync(here("src/" + file), "utf8");
  assert.equal(build(read), readFileSync(here("server.mjs.template"), "utf8"));
});

test("build: refuses a dollar sign, a non-built-in import and a multi-line import", () => {
  const read = (inject) => (file) => (file === "widgets.mjs" ? inject : readFileSync(here("src/" + file), "utf8"));
  assert.throws(() => build(read("const a = 1;\nconst b = `" + String.fromCharCode(36) + "{a}`;\n")), /dollar sign/);
  assert.throws(() => build(read('import express from "express";\n')), /only node: built-ins/);
  assert.throws(() => build(read('import {\n  a,\n} from "./x.mjs";\n')), /one line/);
  assert.ok(ORDER.includes("widgets.mjs"));
});

after(() => {});
