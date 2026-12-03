// The whole status page.
import { icon, brand } from "./html.mjs";
import { STYLE } from "./style.mjs";
import { SCRIPT } from "./script.mjs";
import { speedSection } from "./speed.mjs";
import { integrations } from "./integrations.mjs";
import { guides } from "./guides.mjs";

// live: { snap, html } (snap null when Docker is down); manifests: app name -> its localinfra.json
export function statusPage({ live, speed, speedSettings, manifests }) {
  const { snap, html } = live;
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="theme-color" content="#06060b">',
    '<link rel="icon" type="image/svg+xml" href="favicon.svg">',
    "<title>Container Health</title>",
    "<style>" + STYLE + "</style>",
    "</head>",
    "<body><main>",
    '<header class="top"><div class="brand"><span class="logo">' + icon("pulse") + "</span>",
    '<div><h1>Container Health</h1><div class="sub"><span class="beat" id="beat"></span><span id="stamp"></span>' +
      '<span class="extra">· your containers, umbrelOS apps hidden</span></div></div></div>',
    '<nav class="links">' +
      '<a class="btn" style="--c: var(--tunnel)" href="https://one.dash.cloudflare.com/" target="_blank" rel="noopener noreferrer">' + brand("cloudflare") + "Cloudflare</a>" +
      '<a class="btn" style="--c: var(--google)" href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">' + brand("googlecloud") + "Google Cloud</a>" +
      '<a class="btn" style="--c: var(--alexa)" href="https://developer.amazon.com/alexa/console/ask" target="_blank" rel="noopener noreferrer">' + brand("alexa") + "Alexa</a>" +
      "</nav></header>",
    '<div id="live">' + html + "</div>",
    speedSection(speed, speedSettings),
    integrations(snap, manifests),
    guides(snap, manifests),
    "<footer>Read-only: this page only lists containers and reads their memory, version, backup status and the apps' metrics summary. The speed test only sends traffic when you press its button.</footer>",
    "</main>",
    "<script>" + SCRIPT + "</script>",
    "</body>",
    "</html>",
  ].join("\n");
}
