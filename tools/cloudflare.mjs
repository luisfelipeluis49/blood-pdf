// Measures the CPU time of requests on Cloudflare itself: node tools/cloudflare.mjs [--requests=n] [--local] file.html...
//
// It deploys a test Worker to the account of `wrangler login`, asks it for every document n times one after the other and
// n times at once, takes the CPU times from the Worker's log, and deletes the Worker, also after an error or Ctrl+C.
// The Worker answers with the length of the PDF only, and only to requests that know its key. Requests count for the
// limits of the account. With --local the same Worker runs in `wrangler dev`: no account, but no CPU times either.
//
// The options of a document come from a .json file beside it. WRANGLER replaces the command `npx --yes wrangler@4`.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const js = path.join(path.dirname(fileURLToPath(import.meta.url)), "../js");
const args = process.argv.slice(2);
const requests = +(args.find((a) => a.startsWith("--requests="))?.slice(11) ?? 20);
const local = args.includes("--local");
const files = args.filter((a) => !a.startsWith("--"));
if (!files.length || !(requests >= 1 && requests <= 1000)) {
  console.error("usage: node tools/cloudflare.mjs [--requests=n] [--local] file.html...");
  process.exit(2);
}

const key = crypto.randomUUID();
const name = `blood-pdf-test-${key.slice(0, 8)}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-cloudflare-"));
const output = path.join(dir, "wrangler.ndjson");
const stop = new AbortController();
// A second Ctrl+C ends the script without cleaning up.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => stop.abort(new Error("interrupted")));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Repeats `f` until it gives something, for at most `s` seconds. */
async function until(f, s, what) {
  for (const end = Date.now() + s * 1000; ; await sleep(500)) {
    stop.signal.throwIfAborted();
    const x = await f();
    if (x) return x;
    if (Date.now() > end) throw new Error(what);
  }
}

/** Starts wrangler in a process group of its own, so that Ctrl+C doesn't end it before the clean-up. */
function wrangler(...rest) {
  const [command, ...first] = (process.env.WRANGLER ?? "npx --yes wrangler@4").split(" ");
  const env = { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true", WRANGLER_OUTPUT_FILE_PATH: output };
  const child = spawn(command, [...first, ...rest], { cwd: dir, env, stdio: ["ignore", "pipe", "inherit"], detached: true });
  child.stdout.setEncoding("utf8");
  child.ended = new Promise((r) => child.once("error", r).once("exit", r));
  return child;
}

async function kill(child) {
  if (!child?.pid) return;
  try { process.kill(-child.pid, "SIGINT"); } catch {}
  await Promise.race([child.ended, sleep(5000)]);
  try { process.kill(-child.pid, "SIGKILL"); } catch {}
}

function write() {
  for (const f of fs.readdirSync(js)) if (/\.(js|wasm)$/.test(f)) fs.copyFileSync(path.join(js, f), path.join(dir, f));
  const docs = files.map((file, k) => {
    fs.copyFileSync(file, path.join(dir, `${k}.html`));
    const json = file.replace(/\.html$/, ".json");
    return [`html${k}`, JSON.stringify({ tagged: false, ...(json !== file && fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, "utf8")) : {}) })];
  });
  // `nth` tells the first request of a new instance from later ones.
  fs.writeFileSync(path.join(dir, "index.js"), `import { pdf } from "./workerd.js";
${docs.map(([id], k) => `import ${id} from "./${k}.html";`).join("\n")}
const docs = [${docs.map((d) => `[${d.join(", ")}]`).join(", ")}];
let nth = 0;
export default { async fetch(request) {
  const url = new URL(request.url);
  if (url.pathname !== "/${key}") return new Response(null, { status: 404 });
  const doc = docs[url.searchParams.get("doc")];
  return Response.json(doc ? { nth: ++nth, bytes: (await pdf(...doc)).length } : {});
} };
`);
  fs.writeFileSync(path.join(dir, "wrangler.json"), JSON.stringify({ name, main: "index.js", compatibility_date: "2025-09-01", workers_dev: true, preview_urls: false }));
}

/** CPU time and outcome of each request in the log, by its number. */
const log = new Map();
function read(tail) {
  let text = "";
  tail.stdout.on("data", (more) => {
    text += more;
    // An event is a JSON object over several lines, which ends with a brace alone on its line.
    for (let end; (end = /^\}\r?\n/m.exec(text)); text = text.slice(end.index + end[0].length)) {
      const { event, cpuTime, outcome } = JSON.parse(text.slice(text.search(/^\{/m), end.index + 1));
      if (event?.request) log.set(new URL(event.request.url).searchParams.get("i"), { cpu: cpuTime, outcome });
    }
  });
}

let url, sent = 0;
async function ask(doc) {
  const i = String(sent++);
  try {
    const response = await fetch(`${url}/${key}?i=${i}&doc=${doc}`, { signal: stop.signal });
    const text = await response.text();
    return { i, status: response.status, ...(response.ok ? JSON.parse(text) : {}) };
  } catch (e) {
    stop.signal.throwIfAborted();
    return { i, status: e.cause?.code ?? e.message };
  }
}

function show(label, answers) {
  if (!answers.length) return;
  const failed = {};
  for (const { i, status } of answers) if (status !== 200) {
    const why = `${status} ${log.get(i)?.outcome ?? ""}`.trim();
    failed[why] = (failed[why] ?? 0) + 1;
  }
  const cpu = answers.map((a) => log.get(a.i)?.cpu).filter((c) => c != null).sort((a, b) => a - b);
  const parts = [`${answers.length} requests`];
  if (cpu.length) parts.push(`CPU ms ${cpu[0]} to ${cpu.at(-1)}, median ${cpu[cpu.length >> 1]}`);
  if (!local && cpu.length < answers.length) parts.push(`${answers.length - cpu.length} not in the log`);
  for (const [why, n] of Object.entries(failed)) parts.push(`${n} FAILED: ${why}`);
  console.log(`  ${label.padEnd(20)}  ${parts.join("; ")}`);
}

let server, tail, deployed = false;
try {
  write();
  if (local) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    server = wrangler("dev", "--port", String(port), "--ip", "127.0.0.1");
    server.stdout.resume();
    url = `http://127.0.0.1:${port}`;
  } else {
    console.log(`deploying ${name}`);
    deployed = true;
    const child = wrangler("deploy");
    child.stdout.pipe(process.stderr);
    if ((await child.ended) !== 0) throw new Error("wrangler deploy failed");
    const lines = fs.readFileSync(output, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    url = lines.flatMap((l) => (l.type === "deploy" ? l.targets : [])).find((t) => /^https?:/.test(t))?.replace(/\/$/, "");
    if (!url) throw new Error("the Worker has no address: the account needs a workers.dev subdomain");
  }
  await until(async () => (await ask("")).status === 200, 90, "the Worker does not answer");
  if (!local) {
    tail = wrangler("tail", name, "--format", "json");
    read(tail);
    await until(async () => { await ask(""); return log.size; }, 90, "the log stays empty");
  }

  const results = [];
  for (let k = 0; k < files.length; k++) {
    const one = [];
    // With a pause between them, more of the requests get into Cloudflare's log.
    for (let n = 0; n < requests; n++) { one.push(await ask(k)); if (!local) await sleep(400); }
    results.push([one, await Promise.all(Array.from({ length: requests }, () => ask(k)))]);
  }
  // The log comes a few seconds later. When it is a lot, Cloudflare leaves events out.
  const all = results.flat(2);
  if (!local) await until(() => all.every((a) => log.has(a.i)), 20, "").catch(() => stop.signal.throwIfAborted());

  results.forEach(([one, many], k) => {
    const both = [...one, ...many];
    console.log(`${path.basename(files[k])}: ${both.find((a) => a.bytes)?.bytes ?? "?"} bytes`);
    show("one after the other", one);
    show("all at once", many);
    show("first of an instance", both.filter((a) => a.nth === 1));
    show("later in an instance", both.filter((a) => a.nth > 1));
  });
  if (all.some((a) => a.status !== 200)) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await kill(tail);
  await kill(server);
  if (deployed) {
    console.log(`deleting ${name}`);
    const child = wrangler("delete", "--name", name, "--force");
    child.stdout.resume();
    if ((await child.ended) !== 0) console.error(`The Worker may still be there: npx wrangler delete --name ${name} --force`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
