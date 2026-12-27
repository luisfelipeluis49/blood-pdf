# blood-pdf-avif

AVIF images for [@pdfs/blood-pdf](https://github.com/luisfelipeluis49/blood-pdf), which can't read them itself. The decoder is [dav1d](https://code.videolan.org/videolan/dav1d), without everything that only videos need: a WebAssembly module of 194 KB, or 102 KB compressed.

```sh
npm install @pdfs/blood-pdf-avif
deno add jsr:@pdfs/blood-pdf-avif
```

```js
import { pdf } from "@pdfs/blood-pdf";
import { net } from "@pdfs/blood-pdf/net";
import avif from "@pdfs/blood-pdf-avif";

const bytes = await pdf(html, { assets: avif(net()), tagged: true });
```

`avif()` takes whatever the option `assets` takes: an object, a `Map` or a function. It hands over AVIF images as PNG and everything else as it is. For WebP too, put [`webp()`](https://www.npmjs.com/package/@pdfs/blood-pdf-webp) inside: `avif(webp(net()))`.

- **What it reads:** AVIF with 8, 10 and 12 bits, every subsampling, transparency, film grain and grids of tiles, turned, mirrored and cut as the file says. The colours are those that Chromium shows, give or take rounding, for pictures in sRGB or BT.709, as nearly all are.
- **What it doesn't:** the frames of animations after the still picture, progressive files in layers, and other colours than those of sRGB: Display P3, BT.2020, HDR and colour profiles (ICC) are taken for sRGB, so they come out paler. AVIF in `data:` URLs doesn't come from `assets`. For files that it can't decode, blood-pdf gives the warning `bad_image`.
- **Time:** a photo of 2 megapixels takes about 0.4 seconds. That is too much for the 10 ms of CPU time on the free plan of Cloudflare Workers. There, ask for PNG or JPEG: `net()` does so by itself, and many image services follow it.
- **Size of the PDF:** PDF can't hold AVIF, so photos get larger. One of 300 KB takes 3.7 MB in the PDF.
- **Limits:** 16 million pixels for each image, 8 million with transparency, and 40 million for each document. In a Worker with 128 MB, stay below about 4 million pixels, or 2 million with transparency.

On Cloudflare Workers the package from npm works by itself. Where the wasm can't be found, for example in some bundlers, hand it over with `init(module)`.

## License

[MIT](LICENSE), and [BSD-2-Clause](LICENSE) for dav1d.
