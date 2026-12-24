// Measures the CPU time of requests in workerd, the runtime of Cloudflare Workers: node tools/workers.mjs [--runs=n] [--requests=n] file.html...
//
// Every run starts a fresh process, sends the same document a few times and reads from /proc (Linux) how long the thread
// that runs the Worker was busy, which is what Cloudflare bills. Set WORKER to a bundled module to measure another
// package: it has to export `pdf` and import its wasm as "./engine.wasm"; WASM is the file for that.
// tools/cloudflare.mjs measures on Cloudflare itself.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, value) => +(args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? value);
const runs = option("runs", 5), requests = option("requests", 10);
const files = args.filter((a) => !a.startsWith("--"));
const { WORKER, WASM } = process.env;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-workers-"));
const modules = ["test.js"];
if (WORKER) {
  fs.copyFileSync(WORKER, path.join(dir, "worker.js"));
  fs.copyFileSync(WASM, path.join(dir, "engine.wasm"));
  modules.push("worker.js", "engine.wasm");
} else {
  for (const f of ["workerd.js", "workers.js", "engine.js", "woff2.js", "blood-pdf.wasm"]) {
    fs.copyFileSync(path.join(root, "js", f), path.join(dir, f));
    modules.push(f);
  }
}
fs.writeFileSync(path.join(dir, "test.js"), `import { pdf } from "./${WORKER ? "worker" : "workerd"}.js";
let job;
export default { async fetch(request) {
  if (request.method === "GET") return new Response(await pdf(job.html, job.options));
  job = await request.json();
  return new Response("ok");
} };`);
// The package's own file may be a script that starts the program, whose CPU time would not be seen.
const own = path.join(root, `node_modules/@cloudflare/workerd-${process.platform}-${process.arch === "x64" ? "64" : process.arch}/bin/workerd`);
const workerd = fs.existsSync(own) ? own : path.join(root, "node_modules/workerd/bin/workerd");
const port = 20000 + Math.floor(Math.random() * 20000);
fs.writeFileSync(path.join(dir, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = (
    modules = [${modules.map((m) => `(name = "${m}", ${m.endsWith(".wasm") ? "wasm" : "esModule"} = embed "${m}")`).join(", ")}],
    compatibilityDate = "2025-09-01",
  ))],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")],
);`);

/** Busy time in ms: of the main thread, and of all threads. */
function busy(pid) {
  let main = 0, all = 0;
  for (const t of fs.readdirSync(`/proc/${pid}/task`)) {
    const ns = +fs.readFileSync(`/proc/${pid}/task/${t}/schedstat`, "latin1").split(" ")[0] / 1e6;
    all += ns;
    if (t === String(pid)) main = ns;
  }
  return { main, all };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];

async function run(body) {
  const child = spawn(workerd, ["serve", path.join(dir, "config.capnp")], { stdio: "ignore" });
  try {
    const url = `http://127.0.0.1:${port}/`;
    for (let k = 0; ; k++) {
      try { await fetch(url, { method: "PUT", body }).then((r) => r.arrayBuffer()); break; } catch (e) { if (k > 200) throw e; await sleep(10); }
    }
    // That started the Worker. Compilation in the background has to settle, too.
    await sleep(150);
    const start = busy(child.pid).main;
    const times = [];
    let bytes;
    for (let k = 0; k < requests; k++) {
      const before = busy(child.pid);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
      bytes = Buffer.from(await response.arrayBuffer());
      times.push(busy(child.pid).main - before.main);
      await sleep(5);
    }
    const memory = +/VmHWM:\s+(\d+)/.exec(fs.readFileSync(`/proc/${child.pid}/status`, "latin1"))[1] / 1024;
    return { start, times, bytes, memory };
  } finally {
    child.kill();
    await new Promise((r) => child.once("exit", r));
  }
}

try {
  for (const file of files) {
    const json = file.replace(/\.html$/, ".json");
    const body = JSON.stringify({ html: fs.readFileSync(file, "utf8"), options: { tagged: false, ...(fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, "utf8")) : {}) } });
    const all = [];
    for (let k = 0; k < runs; k++) all.push(await run(body));
    const pages = (all[0].bytes.toString("latin1").match(/\/Type ?\/Page\b(?!s)/g) ?? []).length;
    const at = (k) => median(all.map((r) => r.times[k])).toFixed(1);
    console.log(`${path.basename(file)}: ${pages} pages, ${all[0].bytes.length} bytes; CPU ms of requests 1, 2, 3, ${requests}: ${at(0)} ${at(1)} ${at(2)} ${at(requests - 1)}; start-up ${median(all.map((r) => r.start)).toFixed(0)}; process memory ${median(all.map((r) => r.memory)).toFixed(0)} MB`);
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
