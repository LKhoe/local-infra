// The resource map shows each app's own icon. Apps declare it in different places
// (<link rel="icon"> with an .svg, a .png, a 1024px .ico...), so the server reads the
// app's page once, picks the best one, and keeps it in memory until the app's container is
// replaced (a deploy may bring a new icon) or the time below is up. Only addresses from the
// localinfra.url label are ever fetched.

// App icons (fetched from each app's public address) are kept this long
const SITE_ICON_TTL_MS = 12 * 3600 * 1000;
const SITE_ICON_RETRY_MS = 10 * 60 * 1000;
const SITE_ICON_MAX_BYTES = 256 * 1024;

export const GLOBE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#22d3ee" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.6 3.5 5.4 3.5 8.5s-1.1 5.9-3.5 8.5c-2.4-2.6-3.5-5.4-3.5-8.5S9.6 6.1 12 3.5z"/></svg>';

const attr = (tag, name) => {
  const m = tag.match(new RegExp("\\s" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"));
  return m ? (m[1] ?? m[2] ?? m[3]).replace(/&amp;/g, "&") : null;
};

// Best first: SVG, then a 32-256px bitmap, any other bitmap, apple-touch-icon, .ico
export function iconCandidates(html, page) {
  const found = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    const rel = (attr(tag, "rel") || "").toLowerCase().split(/\s+/);
    const href = attr(tag, "href");
    if (!href || !(rel.includes("icon") || rel.includes("apple-touch-icon"))) continue;
    let url;
    try {
      url = new URL(href, page);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const type = (attr(tag, "type") || "").toLowerCase();
    const path = url.pathname.toLowerCase();
    const size = Number(((attr(tag, "sizes") || "").match(/\d+/) || [])[0]) || 0;
    let rank;
    if (type.includes("svg") || path.endsWith(".svg")) rank = 0;
    else if (type.includes("icon") || path.endsWith(".ico")) rank = 4;
    else if (rel.includes("apple-touch-icon")) rank = 3;
    else rank = size >= 32 && size <= 256 ? 1 : 2;
    found.push({ url: url.href, rank, size });
  }
  found.sort((a, b) => a.rank - b.rank || Math.abs(a.size - 64) - Math.abs(b.size - 64));
  const urls = found.map((f) => f.url);
  urls.push(new URL("/favicon.ico", page).href);
  return [...new Set(urls)];
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { accept: "image/*" } });
  const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!res.ok || !type.startsWith("image/") || Number(res.headers.get("content-length")) > SITE_ICON_MAX_BYTES) {
    res.body?.cancel().catch(() => {});
    return null;
  }
  const body = Buffer.from(await res.arrayBuffer());
  return body.length && body.length <= SITE_ICON_MAX_BYTES ? { type, body } : null;
}

// The version goes in the icon's address, so a cache on the way (Cloudflare) can't answer with the
// icon from before the deploy
async function resolveIcon(page, version) {
  let html = "";
  let base = page;
  try {
    const res = await fetch(page, { signal: AbortSignal.timeout(5000), headers: { accept: "text/html" } });
    base = res.url || page;
    if (res.ok) html = (await res.text()).slice(0, 500000);
  } catch {
    // app down or unreachable: only /favicon.ico is tried
  }
  for (const url of iconCandidates(html, base)) {
    try {
      const fresh = new URL(url);
      if (version) fresh.searchParams.set("v", version);
      const icon = await download(fresh.href);
      if (icon) return icon;
    } catch {
      // next candidate
    }
  }
  return null;
}

// siteIcon(page address, version) -> Promise of { until, version, type, body, old } (no body = no
// usable icon). version: anything that changes when the app is deployed. old: the app didn't answer
// (it may still be starting), so this is the icon it had before.
export function createSiteIcons() {
  // page address -> what siteIcon resolves to, or { version, pending }
  const siteIcons = new Map();

  return function siteIcon(page, version = "") {
    const hit = siteIcons.get(page);
    if (hit?.version === version) {
      if (hit.pending) return hit.pending;
      if (Date.now() < hit.until) return Promise.resolve(hit);
    }
    const before = hit?.pending ? hit.before : hit;
    const pending = resolveIcon(page, version).then((icon) => {
      const entry = icon
        ? { until: Date.now() + SITE_ICON_TTL_MS, version, ...icon }
        : { until: Date.now() + SITE_ICON_RETRY_MS, version, ...(before?.body && { type: before.type, body: before.body, old: true }) };
      if (siteIcons.get(page)?.pending === pending) siteIcons.set(page, entry);
      return entry;
    });
    siteIcons.set(page, { version, pending, before });
    return pending;
  };
}
