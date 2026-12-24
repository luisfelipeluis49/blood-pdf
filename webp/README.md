# blood-pdf-webp

WebP images for [@pdfs/blood-pdf](https://github.com/luisfelipeluis49/blood-pdf), which can't read them itself. The decoder is a WebAssembly module of 25 KB, written in Blood.

```sh
npm install @pdfs/blood-pdf-webp
deno add jsr:@pdfs/blood-pdf-webp
```

```js
import { pdf } from "@pdfs/blood-pdf";
import { net } from "@pdfs/blood-pdf/net";
import webp from "@pdfs/blood-pdf-webp";

const bytes = await pdf(html, { assets: webp(net()), tagged: true });
```

`webp()` takes whatever the option `assets` takes: an object, a `Map` or a function. It hands over WebP images as PNG and everything else as it is.

- **What it reads:** WebP with and without loss, with transparency, and the first frame of animations. The pixels are the same as those of Google's libwebp.
- **What it doesn't:** WebP in `data:` URLs, because they don't come from `assets`, and damaged files. blood-pdf then gives the warning `bad_image`.
- **Time:** a photo of 2 megapixels takes about half a second, a logo about 10 ms. That is too much for the 10 ms of CPU time on the free plan of Cloudflare Workers. There, ask for PNG or JPEG: `net()` does so by itself, and many image services follow it.
- **Size of the PDF:** PDF can't hold WebP, so photos get larger. One of 300 KB takes 3.3 MB in the PDF.
- **Limits:** 10 million pixels for each image, 8 million with transparency, and 40 million for each document. In a Worker with 128 MB, stay below about 3 million pixels, or 1.5 million with transparency.

On Cloudflare Workers the package from npm works by itself. Where the wasm can't be found, for example in some bundlers, hand it over with `init(module)`.

## License

[MIT](LICENSE)
