/* @ts-self-types="./files.d.ts" */
// Loads pages, images, style sheets and fonts from one directory for the option `assets`, in Node.js, Deno and Bun.
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fail, loader } from "./net.js";

/**
 * A loader for `assets` that reads files below `directory` and nothing else.
 * @param {string | URL} directory
 * @param {import("./files.d.ts").FilesOptions} [options]
 */
export function files(directory, options) {
  const root = async () => pathToFileURL(await realpath(directory)).href.replace(/\/?$/, "/");
  const read = async (address) => {
    const inside = await root();
    let file;
    try {
      // Links are followed before looking where the file is, and only then is it opened: a pipe would wait for ever.
      file = await realpath(fileURLToPath(address));
      if (!pathToFileURL(file).href.startsWith(inside) || !(await stat(file)).isFile()) file = null;
    } catch {}
    // One answer for all, so that nobody learns which files there are elsewhere.
    if (!file) throw fail("asset_blocked", `${address} is not a file in the directory of files()`);
    return new Response(Readable.toWeb(createReadStream(file)));
  };
  // A host would be another machine on Windows, which must not even be asked.
  const load = loader({ ...options, fetch: read }, (url) => url.protocol === "file:" && !url.host);
  return async (address, kind, req) => load(new URL(address, req?.base ?? (await root())).href, kind, req);
}
