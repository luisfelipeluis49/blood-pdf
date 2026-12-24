# Writes the photos in files/ with libjpeg, and what it decodes them to: python3 photos/test/make.py
# Needs Pillow and NumPy. Only for new cases: the files are in the repository.
import glob, json, os
import numpy as np
from PIL import Image

folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), "files")
os.makedirs(folder, exist_ok=True)
rng = np.random.default_rng(1)

def photo(w, h, channels=3):
    y, x = np.mgrid[0:h, 0:w].astype(float)
    a = np.dstack([128 + 90 * np.sin(x / 17 + y / 13), 128 + 90 * np.cos(x / 19 - y / 20), 255 * x / w, 128 + 90 * np.cos(y / 9)])[:, :, :channels]
    return np.clip(a + rng.normal(0, 3, a.shape), 0, 255).astype(np.uint8)

def save(name, pixels, **options): Image.fromarray(pixels, {4: "CMYK"}.get(pixels.shape[-1])).save(os.path.join(folder, name + ".jpg"), **options)

# Each picture in four ways that have the same coefficients.
for name, pixels, options in (
    ("gray", photo(45, 31)[:, :, 0], {}), ("444", photo(45, 31), {"subsampling": "4:4:4"}), ("422", photo(45, 31), {"subsampling": "4:2:2"}),
    ("420", photo(45, 31), {"subsampling": "4:2:0"}), ("rgb", photo(45, 31), {"subsampling": "4:4:4", "keep_rgb": True}),
    ("cmyk", photo(45, 31, 4), {}), ("1x1", photo(1, 1), {}), ("9x130", photo(9, 130), {}), ("quality-100", photo(45, 31), {"quality": 100}),
):
    options = {"quality": 90, **options}
    save(name, pixels, **options)
    save(name + "-progressive", pixels, progressive=True, **options)
    save(name + "-restart", pixels, restart_marker_blocks=2, **options)
    save(name + "-progressive-restart", pixels, progressive=True, restart_marker_rows=1, **options)

# A row of blocks as wide as a photo of 12 megapixels, which the tests repeat: with details of all sizes, like nature has.
def noise(w, h):
    f = np.hypot(np.fft.fftfreq(h)[:, None], np.fft.rfftfreq(w)[None])
    f[0, 0] = 1
    a = np.fft.irfft2((rng.normal(size=f.shape) + 1j * rng.normal(size=f.shape)) / f ** 1.35, (h, w))
    return (a - a.mean()) / a.std()

light = noise(4032, 512)
row = np.clip(np.dstack([128 + 45 * light + 12 * noise(4032, 512) for _ in range(3)]), 0, 255).astype(np.uint8)[248:264]
save("row", row, quality=92, restart_marker_rows=1)
save("row-progressive", row, quality=92, restart_marker_rows=1, progressive=True)

# The mean of each channel in 5 by 3 fields.
expected = {}
for file in sorted(glob.glob(os.path.join(folder, "*.jpg"))):
    name = os.path.basename(file)[:-4]
    if "-progressive" in name or "-restart" in name or name in ("1x1", "row"): continue
    seen = np.array(Image.open(file)).astype(float)
    seen = seen.reshape(seen.shape[0], seen.shape[1], -1)
    h, w, _ = seen.shape
    fields = [seen[h * y // 3:h * (y + 1) // 3, w * x // 5:w * (x + 1) // 5].mean((0, 1)) for y in range(3) for x in range(5)]
    expected[name] = [round(v, 1) for field in fields for v in field]
with open(os.path.join(folder, "expected.json"), "w") as f: f.write("{\n" + ",\n".join(f'  "{k}": {json.dumps(v)}' for k, v in expected.items()) + "\n}\n")
