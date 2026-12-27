# Writes the images in files/: python3 avif/test/make.py. Then node avif/test/compare.mjs --save records what they look like.
# Needs Pillow, NumPy and imagecodecs. Only for new cases: the files are in the repository.
import base64, io, os, struct
import imagecodecs
import numpy as np
from PIL import Image

folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), "files")
rng = np.random.default_rng(1)

def photo(w, h, noise=3):
    y, x = np.mgrid[0:h, 0:w].astype(float)
    a = np.dstack([128 + 90 * np.sin(x / 17 + y / 13), 128 + 90 * np.cos(x / 9 - y / 20), x * y / 9 % 256])
    return np.clip(a + rng.normal(0, noise, a.shape), 0, 255).astype(np.uint8)

def screen(w, h):
    a = np.full((h, w, 3), 255, np.uint8)
    for _ in range(60):
        x, y = rng.integers(0, w), rng.integers(0, h)
        a[y:y + rng.integers(1, 9), x:x + rng.integers(1, 40)] = rng.choice([0, 40, 90, 200], 3)
    a[64:, 64:] = a[:h - 64, :w - 64]
    return a

def round_alpha(a):
    h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    return np.dstack([a, np.clip(300 - np.hypot(x - w / 2, y - h / 2) * 12, 0, 255).astype(np.uint8)])

def write(name, data):
    with open(os.path.join(folder, name + ".avif"), "wb") as f: f.write(data)

def encoded(pixels, advanced=None, **options):
    file = io.BytesIO()
    frames = [Image.fromarray(p) for p in (pixels if isinstance(pixels, list) else [pixels])]
    if len(frames) > 1: options.update(save_all=True, append_images=frames[1:])
    if advanced: options["advanced"] = advanced
    frames[0].save(file, "AVIF", **{"codec": "aom", "speed": 4, "quality": 60, "max_threads": 1, **options})
    return file.getvalue()

# ── containers ──────────────────────────────────────────────────────────────

def box(name, *parts): return struct.pack(">I", 8 + sum(map(len, parts))) + name.encode() + b"".join(parts)
def full(name, version, flags, *parts): return box(name, struct.pack(">I", version << 24 | flags), *parts)
def ispe(w, h): return full("ispe", 0, 0, struct.pack(">II", w, h))
def nclx(primaries, transfer, matrix, whole): return box("colr", b"nclx", struct.pack(">HHHB", primaries, transfer, matrix, whole << 7))
def irot(quarters): return box("irot", bytes([quarters]))
def imir(axis): return box("imir", bytes([axis]))
def clap(w, h, x, y): return box("clap", struct.pack(">IIIIiIiI", w, 1, h, 1, *x, *y))
ALPHA = full("auxC", 0, 0, b"urn:mpeg:mpegB:cicp:systems:auxiliary:alpha\0")

def picture(pixels, **options):
    """The bytes of a picture and its box av1C."""
    file = encoded(pixels, **options)
    at, config = file.rindex(b"mdat"), file.index(b"av1C") - 4
    size, = struct.unpack(">I", file[at - 4:at])
    return file[at + 4:at - 4 + size], file[config:config + struct.unpack(">I", file[config:config + 4])[0]]

def container(items, refs=(), inside=False):
    """Items are (type, bytes, properties), the first one is the picture; references are (name, from, [to])."""
    props, uses = [], []
    for _, _, own in items:
        for p in own:
            if p not in props: props.append(p)
        uses.append([props.index(p) + 1 | (0x80 if p[4:8] in (b"av1C", b"irot", b"imir", b"clap") else 0) for p in own])
    def meta(base):
        places, at = b"", base
        for k, (_, data, _) in enumerate(items):
            places += struct.pack(">HHHHII", k + 1, 1 if inside else 0, 0, 1, at, len(data))
            at += len(data)
        return full("meta", 0, 0,
            full("hdlr", 0, 0, b"\0\0\0\0pict", bytes(13)), full("pitm", 0, 0, struct.pack(">H", 1)),
            full("iloc", 1, 0, b"\x44\0", struct.pack(">H", len(items)), places),
            full("iinf", 0, 0, struct.pack(">H", len(items)), *(full("infe", 2, 0, struct.pack(">HH", k + 1, 0), kind.encode(), b"\0") for k, (kind, _, _) in enumerate(items))),
            *([full("iref", 0, 0, *(box(name, struct.pack(f">HH{len(to)}H", a, len(to), *to)) for name, a, to in refs))] if refs else []),
            box("iprp", box("ipco", *props), full("ipma", 0, 0, struct.pack(">I", len(items)), *(struct.pack(">HB", k + 1, len(u)) + bytes(u) for k, u in enumerate(uses)))),
            *([box("idat", *(d for _, d, _ in items))] if inside else []))
    head = box("ftyp", b"avif\0\0\0\0avifmif1miaf")
    if inside: return head + meta(0)
    return head + meta(len(head) + len(meta(0)) + 8) + box("mdat", *(d for _, d, _ in items))

# ── the files ───────────────────────────────────────────────────────────────

small = photo(45, 31)
for sampling in ("4:2:0", "4:2:2", "4:4:4", "4:0:0"):
    for span in ("full", "limited"): write(f"photo-{sampling.replace(':', '')}-{span}", encoded(small, subsampling=sampling, range=span))
for quality in (1, 100): write(f"photo-quality-{quality}", encoded(photo(71, 50), quality=quality))
write("photo-noise", encoded(photo(71, 50, 40), quality=30, advanced={"enable-restoration": "1", "sb-size": "128"}))
write("photo-matrices", encoded(photo(71, 50), quality=20, advanced={"enable-qm": "1", "qm-min": "0", "qm-max": "3"}))
write("photo-grain", encoded(photo(71, 50), advanced={"film-grain-test": "5"}))
write("photo-1x1", encoded(photo(1, 1)))
write("photo-2x33", encoded(photo(2, 33)))
write("screen", encoded(screen(150, 110), advanced={"tune-content": "screen", "enable-intrabc": "1", "enable-palette": "1"}))
write("large", encoded(np.full((3904, 4096, 3), 200, np.uint8), quality=30, speed=9))
write("animation", encoded([photo(45, 31), photo(45, 31)]))
write("alpha", encoded(round_alpha(small)))
write("alpha-gray", encoded(round_alpha(np.repeat(small[:, :, :1], 3, 2)), subsampling="4:0:0"))
for bits in (10, 12):
    deep = small.astype(np.uint16) << bits - 8
    for sampling in ("420", "444"): write(f"deep-{bits}-{sampling}", imagecodecs.avif_encode(deep, level=60, bitspersample=bits, pixelformat="YUV" + sampling, codec="aom", numthreads=1))
write("deep-10-alpha", imagecodecs.avif_encode(round_alpha(small).astype(np.uint16) << 2, level=60, bitspersample=10, codec="aom", numthreads=1))
write("matrix-identity", imagecodecs.avif_encode(small, level=80, pixelformat="YUV444", primaries=1, transfer=13, matrix=0, codec="aom", numthreads=1))

data, av1c = picture(small, subsampling="4:4:4")
plain = [av1c, ispe(45, 31), nclx(1, 13, 6, 1)]
for name, own in {
    "matrix-709": [av1c, ispe(45, 31), nclx(1, 13, 1, 1)], "matrix-2020": [av1c, ispe(45, 31), nclx(1, 13, 9, 1)], "matrix-709-limited": [av1c, ispe(45, 31), nclx(1, 1, 1, 0)], "matrix-2020-limited": [av1c, ispe(45, 31), nclx(1, 1, 9, 0)], "matrix-limited": [av1c, ispe(45, 31), nclx(1, 13, 6, 0)],
    "matrix-none": [av1c, ispe(45, 31)], "turn-1": [*plain, irot(1)], "turn-2": [*plain, irot(2)], "turn-3": [*plain, irot(3)], "mirror-0": [*plain, imir(0)], "mirror-1": [*plain, imir(1)],
    "turn-1-mirror-0": [*plain, irot(1), imir(0)], "turn-3-mirror-1": [*plain, irot(3), imir(1)], "cut": [*plain, clap(20, 11, (-25, 2), (-10, 1))], "cut-turn-1": [*plain, clap(20, 11, (-25, 2), (-10, 1)), irot(1)], "cut-middle": [*plain, clap(20, 11, (-5, 2), (3, 1))],
}.items(): write(name, container([("av01", data, own)]))
write("inside", container([("av01", data, plain)], inside=True))

mask = round_alpha(small)[:, :, 3]
hidden, hidden_av1c = picture(np.dstack([mask] * 3), subsampling="4:0:0", quality=90)
light, light_av1c = picture((small * (mask[:, :, None] / 255)).round().astype(np.uint8), subsampling="4:4:4", quality=90)
under = ("av01", hidden, [hidden_av1c, ispe(45, 31), ALPHA])
write("alpha-turn-1", container([("av01", data, [*plain, irot(1)]), ("av01", hidden, [*under[2], irot(1)])], [("auxl", 2, [1])]))
write("alpha-multiplied", container([("av01", light, [light_av1c, *plain[1:]]), under], [("auxl", 2, [1]), ("prem", 1, [2])]))

large = photo(128, 128)
tiles = [picture(large[y:y + 64, x:x + 64], subsampling="4:2:0") for y in (0, 64) for x in (0, 64)]
grid = struct.pack(">BBBBHH", 0, 0, 1, 1, 100, 90)
write("grid", container([("grid", grid, [ispe(100, 90), nclx(1, 13, 6, 1)]), *(("av01", d, [c, ispe(64, 64)]) for d, c in tiles)], [("dimg", 1, [2, 3, 4, 5])]))

# Super resolution, which these encoders don't have: a damaged file, so it shows nothing in particular.
superres = base64.b64decode("EgAKCRgRf/2yAhoMCDLwAVf14eFFceBJALL/wIDxKOpgyXndMUVKau/F5tBh7DrTcS6piUkO01EkPF7i823iOlRPKHA3GG2qjx8nzw53DegeyUtWrvcTXXREPFDHgtsvq7630dAfDknRyfCWwrQL9WqPE+2vLmNuE5bXfbaYnJsL8g1iDtoVkp+N8f/HVPWnxN9N8L+QR1Eb1/6O9ORUR7r/i5BJkzbRQPE1ktB0cBc1i96EQTEP1uZtxGid5oV2BImPBfnniTulwJbN9kbRNAa0Kl0eg6YJEJ8Cs7d9uwSSIpNyWcI0GHSsx/AfEcrvyBmINok6ZNtdqTt4ZzZoQA==")
write("super-resolution", container([("av01", superres, [box("av1C", b"\x81\x20\x4c\0"), ispe(32, 64)])]))
