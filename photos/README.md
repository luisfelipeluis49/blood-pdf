# blood-pdf-photos

Smaller photos for [@pdfs/blood-pdf](https://github.com/luisfelipeluis49/blood-pdf), which puts JPEG files into the PDF as they are: ten photos from a phone make a PDF of 40 MB. With this package it has about 3 MB. It is a WebAssembly module of 16 KB, written in Blood.

```sh
npm install @pdfs/blood-pdf-photos
deno add jsr:@pdfs/blood-pdf-photos
```

```js
import { pdf } from "@pdfs/blood-pdf";
import { net } from "@pdfs/blood-pdf/net";
import photos from "@pdfs/blood-pdf-photos";

const assets = photos(net({ maxTotalAssetBytes: 60e6 }), { maxWidth: 1600, quality: 75 });
const bytes = await pdf(html, { assets, tagged: true });
```

`photos()` takes whatever the option `assets` takes: an object, a `Map` or a function. It makes JPEG photos smaller and hands over everything else as it is. By itself, `net()` stops at 25 MB for a document, before the photos get smaller.

- **`maxWidth`**, 1600 if left out (unless `maxImageDpi` is set), is the most pixels that a photo may have in a row. Photos shrink to whole eighths of their size, so they often get a bit less: 4032 pixels become 1512. An eighth is the least. On a page of A4 with small margins, 1600 pixels are about 210 for each inch.
- **`maxImageDpi`**, optional, sets the target resolution in DPI for a typical 7.5 in printable width (when combined with `maxWidth`, the stricter limit applies).
- **`quality`**, 75 if left out, goes from 1 to 100 and means what it means in most programs.
- **`keepMetadata`**, `false` if left out, preserves EXIF, XMP, IPTC/Photoshop and comment segments when shrinking. `APP2` ICC color profiles are always preserved.
- **Give photos a width in CSS,** such as `img { width: 100% }`. Without one, a photo with fewer pixels is also smaller on the page.
- **What it reads:** baseline and progressive JPEG, in colour, gray and CMYK. Photos that are shown turned stay so, and `APP2` ICC color profiles (including multi-chunk profiles) are always kept. By default, the place and time where a photo was taken, and other camera metadata, are removed from photos that get smaller; set `keepMetadata: true` to preserve them.
- **What stays as it is:** photos that would not get an eighth smaller, damaged files, rare kinds (arithmetic coding, 12 bits, lossless), and photos in `data:` URLs, because they don't come from `assets`.
- **Time:** a photo of 12 megapixels takes about 0.2 seconds, a progressive one 0.45. That is too much for the 10 ms of CPU time on the free plan of Cloudflare Workers.
- **Memory:** a photo of 12 megapixels takes 12 MB besides the file, a progressive one 46 MB, or 86 MB if its colours have the full size. One comes after the other, so this fits into the 128 MB of a Worker.
- **Limits:** 500 million pixels for each document, and 100 MB of memory for each photo. Larger ones stay as they are.

On Cloudflare Workers the package from npm works by itself. Where the wasm can't be found, for example in some bundlers, hand it over with `init(module)`.

## With what is there already

Browsers can do this without the package, and read AVIF and WebP as well:

```js
const load = net();
const assets = async (url, kind, request) => {
  const file = await load(url, kind, request);
  const start = String.fromCharCode(...file.subarray(0, 12));
  if (!/^\xff\xd8|^....ftypavi|^RIFF....WEBP/s.test(start)) return file;
  const image = await createImageBitmap(new Blob([file]));
  const scale = Math.min(1, 1600 / image.width);
  const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  // JPEG has no transparency; "image/png" keeps it.
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.75 });
  return new Uint8Array(await blob.arrayBuffer());
};
```

So can a Worker with an [Images binding](https://developers.cloudflare.com/images/optimization/binding/), where Cloudflare bills each photo once a month. It takes files up to 20 MB, and AVIF only on the Enterprise plan:

```js
const load = net();
const assets = async (url, kind, request) => {
  const file = await load(url, kind, request);
  if (file[0] !== 0xff || file[1] !== 0xd8) return file;
  const image = env.IMAGES.input(new Blob([file]).stream()).transform({ width: 1600, fit: "scale-down" });
  const result = await image.output({ format: "image/jpeg", quality: 75 });
  return result.response().arrayBuffer();
};
```

## License

[MIT](LICENSE)
