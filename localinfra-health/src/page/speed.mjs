// The speed test section (outside #live: it has its own polling while a test runs).
import { escape, icon, when } from "./html.mjs";

export const mbps = (n) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + " Mbps";

export function speedTile(label, value, note) {
  return (
    '<div class="vt" style="--rc: var(--speed)"><span>' + label + "</span><b>" + (value == null ? "–" : value) + "</b><small>" + (note || "&nbsp;") + "</small></div>"
  );
}

// What GET /speedtest sends and the page shows: the tiles, then the button's status line
// speed: the speed test's state ({ running, phase, current, last })
export function speedBody(speed) {
  const src = speed.running ? speed.current : speed.last || {};
  const num2 = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
  const ping = num2(src.ping), down = num2(src.download), up = num2(src.upload);
  const tiles =
    '<div class="vts">' +
    speedTile("PING", ping == null ? null : ping.toFixed(ping >= 100 ? 0 : 1) + " ms", num2(src.jitter) == null ? "" : "jitter " + src.jitter.toFixed(1) + " ms" + (src.via ? " · " + (src.via === "icmp" ? "ICMP" : "HTTPS") : "")) +
    speedTile("DOWNLOAD", down == null ? null : mbps(down), "") +
    speedTile("UPLOAD", up == null ? null : mbps(up), "") +
    "</div>";
  let status;
  if (speed.running) status = "Measuring " + escape(speed.phase || "ping") + "…";
  else if (!speed.last) status = "No test since this app started.";
  else if (speed.last.ok) status = "Measured " + when(speed.last.at) + ".";
  else status = '<span class="bad">The last test failed (' + escape(speed.last.error) + ")</span>, " + when(speed.last.at) + ".";
  return tiles + '<div class="sp-a"><button type="button" class="btn" id="sp-run" style="--c: var(--speed)"' + (speed.running ? " disabled" : "") + ">" +
    icon("speed") + (speed.running ? "Testing…" : "Run speed test") + '</button><span id="sp-msg" role="status" aria-live="polite">' + status + "</span></div>";
}

// settings: { seconds, maxBytes } of one run
export function speedSection(speed, settings) {
  return (
    "<h2>Internet speed</h2>" +
    '<section class="glass sp"><div class="bk-h"><span class="gi" style="--c: var(--speed)">' + icon("speed") + "</span><b>Raspberry Pi to the internet</b>" +
    '<span class="n">on demand</span></div><div id="sp-body">' + speedBody(speed) + "</div>" +
    '<p class="intg-note" style="margin-left: 0">Runs only when you press the button (about ' + settings.seconds + " s each for download and upload, at most " +
    Math.round(settings.maxBytes / 1e6) + " MB per direction) against Cloudflare's speed-test servers. Ping is ICMP to 1.1.1.1 (the HTTPS round trip to Cloudflare if ICMP is blocked). " +
    "Apps on the Pi share the line, so it may read lower while they are busy.</p></section>"
  );
}
