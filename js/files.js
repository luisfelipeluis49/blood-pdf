/* @ts-self-types="./files.d.ts" */
// Loads pages, images, style sheets and fonts from one directory for the option `assets`, in Node.js, Deno and Bun.
import { createReadStream } from "node:fs";
import { lstat, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fail, loader } from "./net.js";

const MIME = {
  ".html": "text/html", ".htm": "text/html", ".css": "text/css", ".txt": "text/plain",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".xml": "application/xml", ".json": "application/json", ".pdf": "application/pdf",
};

const mimeAllowed = (ext, list) => {
  const mime = MIME[ext] ?? "application/octet-stream";
  const [type] = mime.split("/");
  return list.some((m) => {
    const p = String(m).toLowerCase().trim();
    return p === mime || p === `${type}/*` || p === "*/*";
  });
};

/**
 * A loader for `assets` that reads files below `directory` and nothing else.
 * @param {string | URL} directory
 * @param {import("./files.d.ts").FilesOptions} [options]
 */
export function files(directory, options) {
  const follow = options?.followSymlinks !== false;
  const exts = options?.allowExtensions?.map((e) => {
    const s = String(e).toLowerCase().trim();
    return s.startsWith(".") ? s : "." + s;
  });
  const mimes = options?.allowMime;
  const root = async () => pathToFileURL(await realpath(directory)).href.replace(/\/?$/, "/");
  const read = async (address, init) => {
    init?.signal?.throwIfAborted?.();
    const realRoot = await realpath(directory);
    const inside = pathToFileURL(realRoot).href.replace(/\/?$/, "/");
    let file;
    try {
      const target = fileURLToPath(address);
      if (!follow) {
        const rel = path.relative(realRoot, target);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw 0;
        let cur = realRoot;
        for (const seg of rel.split(path.sep)) {
          cur = path.join(cur, seg);
          if ((await lstat(cur)).isSymbolicLink()) throw 0;
        }
      }
      // Links are followed before looking where the file is, and only then is it opened: a pipe would wait for ever.
      file = await realpath(target);
      const ext = path.extname(file).toLowerCase();
      if (!pathToFileURL(file).href.startsWith(inside) || !(await stat(file)).isFile()) file = null;
      else if (exts && !exts.includes(ext)) file = null;
      else if (mimes && !mimeAllowed(ext, mimes)) file = null;
    } catch {}
    // One answer for all, so that nobody learns which files there are elsewhere.
    if (!file) throw fail("asset_blocked", `${address} is not a file in the directory of files()`);
    return new Response(Readable.toWeb(createReadStream(file)));
  };
  // A host would be another machine on Windows, which must not even be asked.
  const load = loader({ ...options, fetch: read }, (url) => url.protocol === "file:" && !url.host);
  return async (address, kind, req) => {
    (req?.signal ?? options?.signal)?.throwIfAborted?.();
    return load(new URL(address, req?.base ?? (await root())).href, kind, req);
  };
}
