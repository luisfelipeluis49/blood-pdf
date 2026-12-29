# blood-pdf-harfbuzz

Zero-boilerplate HarfBuzz shaping for [@pdfs/blood-pdf](https://github.com/luisfelipeluis49/blood-pdf): wraps `harfbuzzjs/dist/harfbuzz.wasm` so Indic scripts, Tibetan, Khmer, Burmese, Javanese, Balinese, and Urdu Nastaliq work with a single import in Cloudflare Workers, Node.js, Deno, Bun, and browsers.

```sh
npm install @pdfs/blood-pdf @pdfs/blood-pdf-harfbuzz
deno add jsr:@pdfs/blood-pdf jsr:@pdfs/blood-pdf-harfbuzz
```

```js
import { pdf } from "@pdfs/blood-pdf";
import { harfbuzz } from "@pdfs/blood-pdf-harfbuzz";

const bytes = await pdf(html, { harfbuzz, tagged: true });
```

`harfbuzz` is a compiled `WebAssembly.Module`, matching what `pdf()` expects in `options.harfbuzz` (also available as the default export).

## Cloudflare Workers

The `workerd` export condition imports `harfbuzzjs/dist/harfbuzz.wasm` directly as a compiled `WebAssembly.Module` with no top-level `await` and no filesystem access.

## Custom source

Use `load(source)` if you host `harfbuzz.wasm` yourself or pass raw bytes (`Uint8Array` / `ArrayBuffer`) or a `WebAssembly.Module`:

```js
import { load } from "@pdfs/blood-pdf-harfbuzz";

const harfbuzz = await load("https://cdn.example.com/harfbuzz.wasm");
```

## Size

`harfbuzz.wasm` from `harfbuzzjs` is 444 KB (~180 KB compressed) and lives outside `@pdfs/blood-pdf` so documents that don't need complex script shaping pay 0 bytes.

## License

MIT ([LICENSE](LICENSE)). HarfBuzz (`harfbuzzjs`) is MIT-licensed.
