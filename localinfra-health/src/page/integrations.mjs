// What each app talks to outside local-infra, from the app manifests (localinfra.json).
import { escape, icon, brand, mark, appIcon, appLink, publicUrl } from "./html.mjs";

export function integrationRow(it, origin) {
  const tags = it.tags.map((t) => '<span class="rc tag" style="--c: var(--' + it.c + ')">' + escape(t) + "</span>").join("");
  // Other services the row covers (song links, data sources), by their logos
  const logos = it.logos ? '<span class="logos">' + it.logos.map((l) => brand(l)).join("") + "</span>" : "";
  const env = (it.env || []).map((e) => "<code>" + escape(e) + "</code>").join("");
  const callback = it.callback && origin ? "<code title=\"OAuth redirect URI\">" + escape(origin + it.callback) + "</code>" : "";
  const link = it.guide
    ? '<a href="#guide-' + it.guide + '">Guide</a>'
    : it.link
      ? '<a href="' + escape(it.link[0]) + '" target="_blank" rel="noopener noreferrer">' + escape(it.link[1]) + icon("out") + "</a>"
      : "";
  const extra = env || callback || link;
  return (
    '<li class="irow"><span class="gi" style="--c: var(--' + it.c + ')">' + mark(it.icon) + "</span><div>" +
    "<b>" + escape(it.name) + "</b>" + logos + tags + (it.what ? "<p>" + escape(it.what) + "</p>" : "") +
    (extra ? '<div class="env">' + env + callback + link + "</div>" : "") + "</div></li>"
  );
}

// manifests: app (container) name -> { integrations, alexa }, already checked by manifest.mjs
export function integrations(snap, manifests) {
  const byName = new Map((snap ? snap.containers : []).map((c) => [c.name, c]));
  const names = [...manifests.keys()].filter((name) => manifests.get(name).integrations.length).sort();
  const cards = names
    .map((name) => {
      const c = byName.get(name);
      const href = c && c.url && publicUrl(c.url);
      const origin = href ? new URL(href).origin : null;
      const list = manifests.get(name).integrations;
      // Closed by default: the summary shows the app and one small icon per integration
      const minis = list
        .map((it) => '<span class="mi" style="--c: var(--' + it.c + ')" title="' + escape(it.name) + '">' + mark(it.icon) + "</span>")
        .join("");
      return (
        '<details class="icard glass"><summary>' + (c ? appIcon(c) : "") +
        '<div class="t"><b>' + escape(name) + "</b><small>" + list.length + (list.length === 1 ? " integration" : " integrations") +
        (c ? "" : " · not running here") + "</small></div>" +
        '<span class="minis">' + minis + "</span>" + icon("chevron", "chev") + "</summary>" +
        '<div class="ibody">' + (c ? appLink(c, "url") : "") +
        '<ul class="rows">' + list.map((it) => integrationRow(it, origin)).join("") + "</ul></div></details>"
      );
    })
    .join("");
  return (
    "<h2>Integrations</h2>" +
    (cards ? '<div class="intg">' + cards + "</div>" : '<div class="glass empty">No app lists its integrations yet: add a <code>localinfra.json</code> next to its package.json.</div>') +
    '<p class="intg-note">What each app supports, from its own localinfra.json. The keys go in the app\'s .env, never here: this page can\'t tell which ones are set.</p>'
  );
}
