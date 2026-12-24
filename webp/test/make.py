# Writes the images in files/ with libwebp, and what it decodes them to: python3 webp/test/make.py
# Needs Pillow and NumPy. Only for new cases: the files are in the repository. The files lossy-header-* are not made here. They
# have settings in their headers that libwebp reads but does not write, such as segments that change the filter by some amount.
import glob, hashlib, json, os
import numpy as np
from PIL import Image

folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), "files")
os.makedirs(folder, exist_ok=True)
rng = np.random.default_rng(1)

def photo(w, h):
    y, x = np.mgrid[0:h, 0:w].astype(float)
    a = np.dstack([128 + 90 * np.sin(x / 17 + y / 13), 128 + 90 * np.cos(x / 9 - y / 20), x * y / 9 % 256])
    return np.clip(a + rng.normal(0, 3, a.shape), 0, 255).astype(np.uint8)

def logo(w, h, colors):
    y, x = np.mgrid[0:h, 0:w]
    k = (x // 7 + y // 5 * 3 + ((x - w / 2) ** 2 + (y - h / 2) ** 2 < (h / 3) ** 2)) % colors
    return rng.integers(0, 256, (colors, 3))[k.astype(int)].astype(np.uint8)

def round_alpha(a):
    h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    return np.dstack([a, np.clip(300 - np.hypot(x - w / 2, y - h / 2) * 12, 0, 255).astype(np.uint8)])

def save(name, pixels, **options):
    file = os.path.join(folder, name + ".webp")
    frames = [Image.fromarray(p) for p in (pixels if isinstance(pixels, list) else [pixels])]
    if len(frames) > 1: options.update(save_all=True, append_images=frames[1:])
    frames[0].save(file, **options)

for method, quality in ((0, 0), (4, 75), (6, 100)): save(f"lossless-photo-{method}", photo(45, 31), lossless=True, method=method, quality=quality)
for colors in (1, 2, 3, 13, 60): save(f"lossless-{colors}-colors", logo(61, 43, colors), lossless=True)
save("lossless-alpha", round_alpha(photo(45, 31)), lossless=True)
save("lossless-alpha-4-colors", round_alpha(logo(61, 43, 4)), lossless=True, method=6)
save("lossless-mixed", np.vstack([photo(150, 20), logo(150, 90, 9)]), lossless=True, method=6, quality=100)
save("lossless-1x1", photo(1, 1), lossless=True)
save("lossless-animation", [round_alpha(logo(61, 43, n)) for n in (4, 5)], lossless=True)

for method, quality in ((0, 0), (2, 20), (4, 75), (6, 100)): save(f"lossy-photo-{quality}", photo(71, 50), method=method, quality=quality)
for w, h in ((1, 1), (2, 33), (17, 16), (32, 1)): save(f"lossy-{w}x{h}", photo(w, h), quality=60)
save("lossy-logo", logo(61, 43, 5), quality=80)
save("lossy-alpha", round_alpha(photo(45, 31)), quality=50)
save("lossy-alpha-20", round_alpha(photo(45, 31)), quality=50, alpha_quality=20)
save("lossy-animation", [round_alpha(photo(61, 43)) for _ in range(2)], quality=30)

expected = {}
for file in sorted(glob.glob(os.path.join(folder, "*.webp"))):
    seen = np.array(Image.open(file).convert("RGBA"))
    seen[seen[:, :, 3] == 0] = 0
    expected[os.path.basename(file)[:-5]] = [seen.shape[1], seen.shape[0], hashlib.sha256(seen.tobytes()).hexdigest()]
with open(os.path.join(folder, "expected.json"), "w") as f: f.write("{\n" + ",\n".join(f'  "{k}": {json.dumps(v)}' for k, v in expected.items()) + "\n}\n")
