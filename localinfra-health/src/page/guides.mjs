// Step-by-step guides: Cloudflare, Google sign-in, Alexa skills.
import { escape, icon, brand, chip, hostname } from "./html.mjs";
import { RESOURCES } from "../containers.mjs";

// manifests: app (container) name -> { integrations, alexa }; alexa is the app's skill, if it has one
export function guides(snap, manifests) {
  const skills = new Map([...manifests].filter(([, m]) => m.alexa).map(([name, m]) => [name, m.alexa]));
  const apps = (snap ? snap.containers : []).filter((c) => c.project !== "localinfra" && !RESOURCES.some((r) => r.provider === c.name));
  // Suggest the domain the published apps already use
  let domain = "";
  for (const c of apps) {
    const host = c.url && hostname(c.url);
    if (host && host.split(".").length > 2) {
      domain = host.split(".").slice(1).join(".");
      break;
    }
  }
  const options = apps.length
    ? apps
        .map((c) => {
          const host = c.url && hostname(c.url);
          return (
            '<option value="' + escape(c.name) + '" data-port="' + c.port + '" data-tunnel="' + (c.uses.includes("tunnel") ? 1 : 0) + '"' +
            (host ? ' data-sub="' + escape(host.split(".")[0]) + '"' : "") +
            (skills.has(c.name) ? ' data-alexa="' + escape(skills.get(c.name).path) + '"' : "") + ">" + escape(c.name) + "</option>"
          );
        })
        .join("")
    : '<option value="myapp" data-port="3000" data-tunnel="1">myapp</option>';

  const cloudflare =
    '<details class="guide glass" style="--c: var(--tunnel)" id="guide-cloudflare">' +
    '<summary><span class="gi">' + brand("cloudflare") + "</span><div><b>Publish an app on Cloudflare</b>" +
    "<small>Add a route to the tunnel so the app gets a public HTTPS address</small></div>" + icon("chevron", "chev") + "</summary>" +
    '<div class="gbody">' +
    '<a class="btn" href="https://one.dash.cloudflare.com/" target="_blank" rel="noopener noreferrer">' + icon("out") + "Open Cloudflare Zero Trust</a>" +
    '<ol class="steps">' +
    '<li class="warn" data-if="notunnel" hidden>This container is not on ' + chip(null, "localinfra_tunnel") +
    ', so the tunnel can\'t reach it. Add it to the networks in the app\'s compose file and run <kbd>./deploy.sh</kbd>.</li>' +
    "<li>In Zero Trust go to <b>Networks → Tunnels</b> and open the local-infra tunnel (the one <kbd>localinfra-tunnel</kbd> runs).</li>" +
    "<li>Open the <b>Published application routes</b> tab and click <b>Add a published application route</b>.</li>" +
    "<li>Subdomain " + chip("sub", "myapp") + " Domain " + chip("domain", "example.com") +
    '<span class="note">Leave Path empty.</span></li>' +
    "<li>Service type " + chip(null, "HTTP") + " URL " + chip("svc", "myapp:3000") +
    '<span class="note">The container name and its internal port, not the LAN port.</span></li>' +
    "<li>Click <b>Save</b>. In a few seconds the app answers on " + chip("origin", "https://myapp.example.com") + "</li>" +
    "<li>Put the address in the app's <kbd>.env</kbd> and run <kbd>./deploy.sh</kbd> " + chip("envurl", "NEXT_PUBLIC_APP_URL=https://myapp.example.com") +
    '<span class="note">Also BETTER_AUTH_URL if the app has it. NEXT_PUBLIC_* is baked in at build time, so a redeploy is needed.</span></li>' +
    "</ol></div></details>";

  const google =
    '<details class="guide glass" style="--c: var(--google)" id="guide-google">' +
    '<summary><span class="gi">' + brand("google") + "</span><div><b>Add Google sign-in</b>" +
    "<small>Create an OAuth client in Google Cloud Console</small></div>" + icon("chevron", "chev") + "</summary>" +
    '<div class="gbody">' +
    '<a class="btn" href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">' + icon("out") + "Open Google Cloud Console</a>" +
    '<ol class="steps">' +
    "<li>Pick the project in the top bar, or create one for the app.</li>" +
    "<li><b>Google Auth Platform → Branding</b>: app name and support email. Under Authorized domains add " + chip("domain", "example.com") +
    '<span class="note">The first time, this is the Get started wizard.</span></li>' +
    "<li><b>Audience</b>: External. While it says Testing, only the test users listed there can sign in; <b>Publish app</b> opens it to everyone." +
    '<span class="note">Email and profile scopes need no Google review.</span></li>' +
    "<li><b>Clients → Create client</b>, type " + chip(null, "Web application") + " name " + chip("name", "myapp") + "</li>" +
    "<li>Authorized JavaScript origins → Add URI " + chip("origin", "https://myapp.example.com") + "</li>" +
    "<li>Authorized redirect URIs → Add URI " + chip("redirect", "https://myapp.example.com/api/auth/callback/google") +
    '<span class="note">For local dev, add http://localhost:3000 and http://localhost:3000/api/auth/callback/google too.</span></li>' +
    "<li>Click <b>Create</b> and copy both values into the app's <kbd>.env</kbd> right away, the secret is shown only once. " +
    chip(null, "GOOGLE_CLIENT_ID") + " " + chip(null, "GOOGLE_CLIENT_SECRET") + " Then <kbd>./deploy.sh</kbd>.</li>" +
    "</ol></div></details>";

  // Apps with a skill (the "alexa" of their localinfra.json) answer it themselves: no Lambda, Alexa reaches them through
  // the tunnel, and each one draws its own Echo Show screens with APL. The box above the steps
  // follows the app picked at the top. Details per app in alexa/README.md (my-recipes: README).
  const skillNotes =
    [...skills].sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([name, s]) =>
          '<div class="app-note" data-for="' + escape(name) + '" hidden><b>' + escape(name) + "</b> → skill <b>" + escape(s.skill) + "</b>, " +
          escape(s.locales) + ", endpoint path <kbd>" + escape(s.path) + "</kbd>, model in <kbd>" + escape(s.files) + "</kbd><ul>" +
          "<li><b>Echo Show</b>: " + escape(s.screen) + "</li>" +
          "<li><b>Voice</b>: " + escape(s.voice) + "</li>" +
          "<li><b>Permissions</b>: " + escape(s.permissions) + "</li>" +
          "<li>" + escape(s.after) + "</li></ul></div>",
      )
      .join("") +
    '<div class="app-note" data-for-none hidden>This app has no Alexa skill. The ones that do: ' + ([...skills.keys()].sort().join(", ") || "none yet") + ".</div>";

  const alexa =
    '<details class="guide glass" style="--c: var(--alexa)" id="guide-alexa">' +
    '<summary><span class="gi">' + brand("alexa") + "</span><div><b>Connect an Alexa skill</b>" +
    "<small>A custom skill that calls the app's own HTTPS endpoint and draws on Echo Show screens</small></div>" + icon("chevron", "chev") + "</summary>" +
    '<div class="gbody">' +
    '<a class="btn" href="https://developer.amazon.com/alexa/console/ask" target="_blank" rel="noopener noreferrer">' + icon("out") + "Open Alexa Developer Console</a>" +
    skillNotes +
    '<ol class="steps">' +
    '<li class="warn" data-if="notunnel" hidden>This container is not on ' + chip(null, "localinfra_tunnel") +
    ", so Alexa can't reach it. Publish it on Cloudflare first.</li>" +
    '<li>The app must answer on its public address: follow <a href="#guide-cloudflare">Publish an app on Cloudflare</a> first.' +
    '<span class="note">If Bot Fight Mode or a WAF rule is on for the zone, let the skill endpoint through: Alexa calls from AWS.</span></li>' +
    "<li><b>Create Skill</b>: name, primary locale (the app's language, e.g. Portuguese (BR)), type <b>Other → Custom</b>, hosting <b>Provision your own</b>, template <b>Start from scratch</b>." +
    '<span class="note">Apps with an alexa/ask-resources.json (sports-cal, brain-gym) can skip steps 2 to 6: <kbd>npx ask-cli deploy</kbd> from alexa/, after replacing SEU-DOMINIO in skill-package/skill.json.</span></li>' +
    "<li><b>Endpoint</b> → HTTPS, Default Region " + chip("alexa", "https://myapp.example.com/api/alexa") +
    '<span class="note">The path is the one in the app\'s skill.json (filled in for the app picked above).</span>' +
    "<span class=\"note\">SSL certificate type: <i>My development endpoint is a sub-domain of a domain that has a wildcard certificate from a certificate authority</i>, since Cloudflare's edge certificate is *.domain. " +
    "With the trusted-CA option Alexa never calls the app (SKILL_ENDPOINT_ERROR in the Device Log).</span></li>" +
    "<li><b>Interaction Model → JSON Editor</b>: paste " + chip(null, "skill-package/interactionModels/custom/<locale>.json") +
    " then <b>Save</b> and <b>Build skill</b>." +
    '<span class="note">Under alexa/ in sports-cal and brain-gym, at the root in my-recipes. Once per language the skill has (add them under Language settings). ' +
    "Build again after any endpoint change: it only takes effect after a build.</span></li>" +
    "<li><b>Interfaces</b> → turn on <b>Alexa Presentation Language</b>, Save, then <b>Build skill</b> again." +
    '<span class="note">This is what puts the skill on the screen: without it Alexa never tells the app the device has one, and an Echo Show only shows the spoken text. ' +
    "Devices without a screen keep getting the full spoken answers.</span></li>" +
    "<li><b>Permissions</b>: the ones the app's <kbd>skill.json</kbd> lists (in the box above: Reminders, Notifications, Timers)." +
    '<span class="note">The ASK CLI turns on interfaces and permissions by itself.</span></li>' +
    "<li>Copy the skill id (Alexa Skills list → <b>Copy Skill ID</b>) into the app's <kbd>.env</kbd> and run <kbd>./deploy.sh</kbd> " +
    chip(null, "ALEXA_SKILL_ID=amzn1.ask.skill.") +
    '<span class="note">The app then answers only this skill. Until it is set, sports-cal and my-recipes refuse every request.</span></li>' +
    "<li><b>Test</b> tab → <i>Skill testing is enabled in</i> " + chip(null, "Development") +
    '<span class="note">Tick <b>Device Display</b> in the simulator to see the screens, then try it on an Echo Show: the screen stays up while the skill is open, and its mute button silences that device. ' +
    "Any Echo signed in to the same Amazon account gets the skill too. It stays private unless submitted for certification. " +
    "Reminders or Timers must also be allowed once: in the Alexa app (Skills → Your Skills → Dev) or by voice when the Echo asks.</span></li>" +
    "</ol></div></details>";

  return (
    '<div class="ghead"><h2>Guides</h2>' +
    '<label class="field"><span>App</span><select id="g-app">' + options + "</select></label>" +
    '<label class="field"><span>Domain</span><input id="g-domain" placeholder="example.com" spellcheck="false" autocomplete="off" value="' +
    escape(domain) + '"></label></div>' +
    cloudflare + google + alexa
  );
}
