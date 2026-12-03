// App manifest: what an app tells Container Health about itself, in a localinfra.json next to its
// package.json (the container's working dir), read once per container through /archive.
//
//   {
//     "integrations": [                    what the app talks to outside local-infra
//       { "name": "Google sign-in",        required
//         "icon": "google",                required: a stroke icon or brand logo of page/html.mjs
//         "color": "google",               required: one of COLORS
//         "tags": ["Sign-in"],
//         "what": "One or two sentences.",
//         "env": ["GOOGLE_CLIENT_ID"],     names of the .env keys it needs (never values)
//         "callback": "/api/auth/callback/google",  OAuth redirect path, shown with the app's address
//         "guide": "google",               one of GUIDES: links the row to that guide
//         "link": { "url": "https://...", "label": "Google Cloud" },
//         "logos": ["youtubemusic"] }      brand logos of other services the row covers
//     ],
//     "alexa": { "skill", "locales", "path", "files", "permissions", "screen", "voice", "after" }
//   }
//
// The file comes from another container, so it is checked like any input: a size cap, strings
// with length caps, names from fixed lists, https links only. A bad row is dropped, a bad
// "alexa" is ignored, and a file that isn't JSON counts as no manifest.
import { workdirFile } from "./docker.mjs";
import { ICONS, BRANDS } from "./page/html.mjs";

export const MANIFEST_FILE = "localinfra.json";
const MANIFEST_MAX_BYTES = 32 * 1024;
const MAX_ROWS = 12;
// Colour variables of the page's stylesheet (test.mjs checks they exist there)
export const COLORS = ["ok", "warn", "bad", "postgres", "redis", "s3", "llm", "metrics", "speed", "tunnel",
  "spotify", "youtube", "apple", "lastfm", "google", "alexa", "homeassistant"];
// The guides of page/guides.mjs
export const GUIDES = ["cloudflare", "google", "alexa"];
const ALEXA_FIELDS = ["skill", "locales", "path", "files", "permissions", "screen", "voice", "after"];

// The whole of s matches re (the source can't hold an end anchor: see config.mjs)
const whole = (re, s) => {
  const m = re.exec(s);
  return Boolean(m) && m[0] === s;
};
const str = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;
const list = (v, max, ok) => v === undefined || (Array.isArray(v) && v.length <= max && v.every(ok));
const isPath = (v) => str(v, 120) && whole(/\/[A-Za-z0-9/_.-]*/, v);
const isIcon = (v) => typeof v === "string" && (Object.hasOwn(ICONS, v) || Object.hasOwn(BRANDS, v));
const isHttps = (v) => {
  try {
    return str(v, 300) && new URL(v).protocol === "https:";
  } catch {
    return false;
  }
};

// One integration row -> the page's shape, or null when it breaks a rule
function integration(row) {
  if (!row || typeof row !== "object") return null;
  const { name, icon, color, tags, what, env, callback, guide, link, logos } = row;
  if (!str(name, 80) || !isIcon(icon) || !COLORS.includes(color)) return null;
  if (!list(tags, 6, (t) => str(t, 24))) return null;
  if (what !== undefined && !str(what, 600)) return null;
  if (!list(env, 12, (e) => str(e, 64) && whole(/[A-Z][A-Z0-9_]*/, e))) return null;
  if (callback !== undefined && !isPath(callback)) return null;
  if (guide !== undefined && !GUIDES.includes(guide)) return null;
  if (link !== undefined && !(link && typeof link === "object" && isHttps(link.url) && str(link.label, 60))) return null;
  if (!list(logos, 6, (l) => typeof l === "string" && Object.hasOwn(BRANDS, l))) return null;
  const out = { icon, c: color, name, tags: tags || [] };
  if (logos && logos.length) out.logos = logos;
  if (what) out.what = what;
  if (env && env.length) out.env = env;
  if (callback) out.callback = callback;
  if (guide) out.guide = guide;
  else if (link) out.link = [link.url, link.label];
  return out;
}

function alexa(value) {
  if (!value || typeof value !== "object") return null;
  if (!ALEXA_FIELDS.every((k) => str(value[k], 600)) || !isPath(value.path)) return null;
  return Object.fromEntries(ALEXA_FIELDS.map((k) => [k, value[k]]));
}

// The file's text -> { integrations, alexa } (alexa null = no skill), or null when it isn't a manifest
export function parseManifest(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rows = Array.isArray(value.integrations) ? value.integrations.slice(0, MAX_ROWS) : [];
  return { integrations: rows.map(integration).filter(Boolean), alexa: alexa(value.alexa) };
}

// docker: createDocker(); manifestsFor(apps) -> Map container name -> manifest, for the apps that
// have one. Read once per container (a redeploy makes a new container, so a new read).
export function createManifests(docker) {
  // container id -> manifest or null
  const cache = new Map();

  return async function manifestsFor(apps) {
    const ids = new Set(apps.map((c) => c.id));
    for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
    await Promise.all(
      apps
        .filter((c) => !cache.has(c.id))
        .map(async (c) => {
          try {
            const text = await workdirFile(docker, c.id, MANIFEST_FILE, MANIFEST_MAX_BYTES);
            cache.set(c.id, text ? parseManifest(text) : null);
          } catch {
            // Docker busy or the file too large: tried again on the next page load
          }
        }),
    );
    const found = new Map();
    for (const c of apps) if (cache.get(c.id)) found.set(c.name, cache.get(c.id));
    return found;
  };
}
