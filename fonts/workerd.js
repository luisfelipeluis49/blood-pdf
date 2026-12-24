// Entry point that Cloudflare's bundler picks by itself. A Worker cannot read files, so all fonts are part of it.
import { list } from "./list.js";
import sans from "./sans.bin";
import sansBold from "./sans-bold.bin";
import sansItalic from "./sans-italic.bin";
import sansBoldItalic from "./sans-bold-italic.bin";
import serif from "./serif.bin";
import serifBold from "./serif-bold.bin";
import serifItalic from "./serif-italic.bin";
import serifBoldItalic from "./serif-bold-italic.bin";
import mono from "./mono.bin";
import monoBold from "./mono-bold.bin";
import monoItalic from "./mono-italic.bin";
import monoBoldItalic from "./mono-bold-italic.bin";

export const liberation = list([
  sans, sansBold, sansItalic, sansBoldItalic,
  serif, serifBold, serifItalic, serifBoldItalic,
  mono, monoBold, monoItalic, monoBoldItalic,
].map((data) => () => data));
