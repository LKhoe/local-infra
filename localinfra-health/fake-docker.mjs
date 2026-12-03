// A fake Docker API for test.mjs: answers the same read-only GETs the socket proxy lets through
// (docker-compose.yml, -allowGET) from an in-memory list of containers, and records every request.
// Not shipped (umbrelOS only copies server.mjs.template and the other whitelisted files).
import http from "node:http";

// One file as a tar stream, like GET /containers/<id>/archive answers
export function tarOf(name, text) {
  const body = Buffer.from(text, "utf8");
  const header = Buffer.alloc(512);
  header.write(name.replace(/^\//, "").split("/").pop(), 0, 100, "latin1");
  header.write("0000644\0", 100, "latin1");
  header.write("0000000\0", 108, "latin1");
  header.write("0000000\0", 116, "latin1");
  header.write(body.length.toString(8).padStart(11, "0") + "\0", 124, "latin1");
  header.write("00000000000\0", 136, "latin1");
  header.write("        ", 148, "latin1");
  header.write("0", 156, "latin1");
  let sum = 0;
  for (const b of header) sum += b;
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([header, body, pad, Buffer.alloc(1024)]);
}

// A container as /containers/json lists it, plus what the fake needs to answer the other GETs:
// workdir, files ({ path: text }) and memory ({ usage, limit })
export function container({ id, name, project, workdir = "/srv/" + (project || name), state = "running", status = "Up 2 hours (healthy)",
  image = name + ":latest", networks = [], labels = {}, port = 3000, files = {}, memory = { usage: 50e6, limit: 256 * 1048576 }, appDir = "/app" }) {
  return {
    Id: id.padEnd(64, "0"),
    Names: ["/" + name],
    Image: image,
    State: state,
    Status: status,
    Ports: [{ PrivatePort: port, Type: "tcp" }],
    Labels: {
      ...(project ? { "com.docker.compose.project": project, "com.docker.compose.project.working_dir": workdir } : {}),
      ...labels,
    },
    NetworkSettings: { Networks: Object.fromEntries(networks.map((n) => [n, {}])) },
    fake: { workdir: appDir, files, memory },
  };
}

// containers: container() list. Returns { url, requests, close() }; requests are "METHOD path".
export async function fakeDocker(containers) {
  const requests = [];
  const byId = (id) => containers.find((c) => c.Id === id || c.Id.startsWith(id));
  const server = http.createServer((req, res) => {
    requests.push(req.method + " " + req.url);
    const url = new URL(req.url, "http://docker");
    const send = (status, body, type = "application/json") => {
      res.writeHead(status, { "content-type": type }).end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    if (req.method !== "GET") return send(403, { message: "forbidden" });
    if (url.pathname === "/containers/json") return send(200, containers.map(({ fake, ...c }) => c));
    const m = /^\/containers\/([a-f0-9]+)\/(json|stats|archive)/.exec(url.pathname);
    const c = m && byId(m[1]);
    if (!c) return send(404, { message: "No such container" });
    if (m[2] === "json") return send(200, { Id: c.Id, Config: { WorkingDir: c.fake.workdir } });
    if (m[2] === "stats") return send(200, { memory_stats: { usage: c.fake.memory.usage, limit: c.fake.memory.limit, stats: { inactive_file: 0 } } });
    const path = url.searchParams.get("path");
    if (!(path in c.fake.files)) return send(404, { message: "Could not find the file " + path });
    return send(200, tarOf(path, c.fake.files[path]), "application/x-tar");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: "tcp://127.0.0.1:" + port,
    target: { host: "127.0.0.1", port },
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
