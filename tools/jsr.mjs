// Runs the package as JSR would hand it out: node tools/jsr.mjs
//
// What publishes to JSR changes files on the way: 0.2.11 got another name for the import of the wasm there and didn't start. So this
// publishes to a registry of its own on this machine, unpacks what arrives, and makes a PDF with it in Node.js.
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url)), work = fs.mkdtempSync(path.join(os.tmpdir(), "blood-pdf-jsr-"));
const sent = path.join(work, "sent"), came = path.join(work, "came"), file = path.join(work, "package.tgz");
for (const name of ["js", "jsr.json", "README.md", "LICENSE"]) fs.cpSync(path.join(root, name), path.join(sent, name), { recursive: true });
fs.mkdirSync(came);

const registry = http.createServer(async (request, response) => {
  const parts = [];
  for await (const part of request) parts.push(part);
  const publishes = request.method === "POST", version = request.url.includes("/versions/");
  if (publishes) fs.writeFileSync(file, Buffer.concat(parts));
  response.writeHead(version && !publishes ? 404 : 200, { "content-type": "application/json" });
  response.end(JSON.stringify(publishes ? { id: "1", status: "success", error: null } : version ? { code: "packageVersionNotFound", message: "" } : { scope: "pdfs", name: "blood-pdf", githubRepository: null }));
});
await new Promise((done) => registry.listen(0, "127.0.0.1", done));
try {
  const env = { ...process.env, JSR_URL: `http://127.0.0.1:${registry.address().port}/`, NO_COLOR: "1" };
  await run("npx", ["--yes", "jsr@0.16.1", "publish", "--allow-dirty", "--token", "none", "--no-provenance"], { cwd: sent, env, timeout: 100000 });
  // The files arrive without permissions.
  await run("tar", ["-xzf", file, "-C", came]);
  await run("chmod", ["-R", "u+rwX", came]);
  fs.writeFileSync(path.join(came, "package.json"), '{"type": "module"}');
  const { pdf } = await import(pathToFileURL(path.join(came, "js/mod.js")));
  const bytes = await pdf("<h1>From JSR</h1>", { tagged: true });
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") throw new Error("no PDF");
  console.log(`The package that JSR gets makes a PDF of ${bytes.length} bytes.`);
} finally {
  registry.close();
  fs.rmSync(work, { recursive: true, force: true });
}
