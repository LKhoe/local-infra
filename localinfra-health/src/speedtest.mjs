// The Pi's connection to the internet, measured only when someone presses the button on the
// status page (POST /speedtest): ping, download and upload against Cloudflare's public speed-test
// endpoints. One run at a time, a pause between runs, a capped amount of data, nothing stored
// (the last result lives in memory until the app restarts).
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";

const SPEED_HOST = "https://speed.cloudflare.com";
const SPEED_STREAMS = 4;
const SPEED_PINGS = 10;
// Fixed address for the ICMP ping (never taken from a request or the environment)
const SPEED_ICMP_ADDRESS = "1.1.1.1";
const SPEED_ICMP_PINGS = 5;
const SPEED_COOLDOWN_MS = 15 * 1000;
const SPEED_PHASES = { ping: "ping", download: "download", upload: "upload" };

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

const pingStats = (times, via) => ({
  ping: median(times),
  jitter: times.slice(1).reduce((sum, t, i) => sum + Math.abs(t - times[i]), 0) / (times.length - 1),
  via,
});

// Real ICMP echo with the image's own busybox ping. It needs no capability here: the kernel lets
// the container's group open an ICMP datagram socket (net.ipv4.ping_group_range), so the app keeps
// cap_drop ALL and no root. execFile, no shell, fixed arguments.
function icmpPing() {
  return new Promise((resolve, reject) => {
    execFile(
      "ping",
      ["-c", String(SPEED_ICMP_PINGS), "-W", "2", SPEED_ICMP_ADDRESS],
      { timeout: 15000, maxBuffer: 64 * 1024 },
      (error, stdout) => {
        const times = [...String(stdout || "").matchAll(/time=([0-9.]+) ms/g)].map((m) => Number(m[1]));
        if (times.length < 2) reject(new Error("ICMP ping got no replies" + (error && error.code ? " (" + error.code + ")" : "")));
        else resolve(pingStats(times, "icmp"));
      },
    );
  });
}

// Fallback: round trip of an empty HTTPS response, once the connection is open (the first
// request, which resolves DNS and does the TLS handshake, is thrown away)
async function httpsPing() {
  const times = [];
  for (let i = 0; i <= SPEED_PINGS; i++) {
    const started = performance.now();
    const res = await fetch(SPEED_HOST + "/__down?bytes=0", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error("Cloudflare answered " + res.status);
    await res.arrayBuffer();
    if (i > 0) times.push(performance.now() - started);
  }
  return pingStats(times, "https");
}

const pingTest = () => icmpPing().catch(() => httpsPing());

// Megabits per second: several parallel downloads for settings.seconds (or until settings.maxBytes)
async function downloadTest(settings) {
  const stop = new AbortController();
  const each = Math.floor(settings.maxBytes / SPEED_STREAMS);
  let received = 0;
  const started = performance.now();
  const timer = setTimeout(() => stop.abort(), settings.seconds * 1000);
  try {
    await Promise.all(
      Array.from({ length: SPEED_STREAMS }, async () => {
        try {
          const res = await fetch(SPEED_HOST + "/__down?bytes=" + each, { signal: stop.signal });
          if (!res.ok) throw new Error("Cloudflare answered " + res.status);
          for await (const chunk of res.body) received += chunk.length;
        } catch (error) {
          if (!stop.signal.aborted) throw error;
        }
      }),
    );
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
  if (!received) throw new Error("no data received");
  return (received * 8) / ((performance.now() - started) / 1000) / 1e6;
}

// Megabits per second: parallel POSTs that start small and grow while they finish in under a
// second, counted only when they complete (a slow link doesn't wait for a huge request)
async function uploadTest(settings) {
  const payload = randomBytes(8 * 1024 * 1024);
  const stop = new AbortController();
  let sent = 0;
  const started = performance.now();
  let last = started;
  // Slow links finish the request in flight a few seconds after the deadline
  const timer = setTimeout(() => stop.abort(), (settings.seconds + 5) * 1000);
  try {
    await Promise.all(
      Array.from({ length: SPEED_STREAMS }, async () => {
        let size = 256 * 1024;
        try {
          while (performance.now() - started < settings.seconds * 1000 && sent < settings.maxBytes) {
            const t = performance.now();
            const res = await fetch(SPEED_HOST + "/__up", {
              method: "POST",
              headers: { "content-type": "application/octet-stream" },
              body: payload.subarray(0, size),
              signal: stop.signal,
            });
            if (!res.ok) throw new Error("Cloudflare answered " + res.status);
            await res.arrayBuffer();
            sent += size;
            last = performance.now();
            if (last - t < 1000 && size < payload.length) size *= 2;
          }
        } catch (error) {
          if (!stop.signal.aborted) throw error;
        }
      }),
    );
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
  if (!sent) throw new Error("nothing could be uploaded");
  return (sent * 8) / ((last - started) / 1000) / 1e6;
}

// settings: { seconds, maxBytes } of one run (configFromEnv's speed).
// state: { running, phase, current (numbers measured so far), last (how the last run ended), finishedAt }
// start() -> { status, error? } for POST /speedtest: starts a run unless one is going or the last one just ended
export function createSpeedTest(settings) {
  const state = { running: false, phase: null, current: {}, last: null, finishedAt: 0 };

  async function run() {
    state.phase = SPEED_PHASES.ping;
    Object.assign(state.current, await pingTest());
    state.phase = SPEED_PHASES.download;
    state.current.download = await downloadTest(settings);
    state.phase = SPEED_PHASES.upload;
    state.current.upload = await uploadTest(settings);
  }

  function start() {
    if (state.running) return { status: 409, error: "A test is already running." };
    const wait = state.finishedAt + SPEED_COOLDOWN_MS - Date.now();
    if (wait > 0) return { status: 429, error: "Wait " + Math.ceil(wait / 1000) + " s before running it again." };
    state.running = true;
    state.current = {};
    run()
      .then(
        () => (state.last = { at: Date.now(), ok: true, ...state.current }),
        (error) => (state.last = { at: Date.now(), ok: false, error: String((error.cause && error.cause.code) || error.message || error), ...state.current }),
      )
      .finally(() => {
        state.running = false;
        state.phase = null;
        state.finishedAt = Date.now();
      });
    return { status: 202 };
  }

  return { state, start };
}
