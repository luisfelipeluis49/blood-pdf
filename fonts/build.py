"""Makes the .bin files of this folder from the official release of the Liberation Fonts.

    python3 -m venv /tmp/fonts && /tmp/fonts/bin/pip install fonttools==4.69.1
    /tmp/fonts/bin/python fonts/build.py [--check] [liberation-fonts-ttf-2.1.5.tar.gz]

The release is downloaded unless it is given, and has to have the checksum below. The same input and the same fonttools
give the same bytes: `--check` writes nothing and fails when the files here are different.

They are plain TrueType files. The name ends in .bin because Wrangler takes such files as data without being told to.
"""
import hashlib
import io
import pathlib
import sys
import tarfile
import urllib.request

import fontTools
from fontTools import subset
from fontTools.ttLib import TTFont

# Linked from https://github.com/liberationfonts/liberation-fonts/releases/tag/2.1.5
URL = "https://github.com/liberationfonts/liberation-fonts/files/7261482/liberation-fonts-ttf-2.1.5.tar.gz"
SHA256 = "7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0"

TEXT = [
    (0x20, 0x7E), (0xA0, 0x17F), (0x192, 0x192), (0x1FA, 0x1FF), (0x218, 0x21B), (0x2C6, 0x2DD),  # Latin
    (0x1A0, 0x1A1), (0x1AF, 0x1B0), (0x1E80, 0x1E85), (0x1E9E, 0x1E9E), (0x1EA0, 0x1EF9),  # Vietnamese and Welsh
    (0x300, 0x304), (0x306, 0x30C), (0x323, 0x323), (0x326, 0x328),  # accents of their own
    (0x370, 0x3FF), (0x400, 0x52F),  # Greek and Cyrillic
    (0x2000, 0x209F), (0x20A0, 0x20BF), (0x2100, 0x218F),  # punctuation, small digits, currencies, № ™ ⅓
    (0x2190, 0x23FF), (0x25A0, 0x25CF), (0x25E6, 0x25E6), (0x2640, 0x2642), (0x2660, 0x266B),  # → ≤ ■ ♀ ♥
]
LINES = [(0x2500, 0x259F)]  # only in Mono


def make(data: bytes, family: str, style: str) -> bytes:
    font = TTFont(io.BytesIO(data), recalcTimestamp=False)
    options = subset.Options()
    # Hints are for screens of the past and would double the size. Kerning would move text that the standard fonts,
    # which are printed without it, put elsewhere.
    options.hinting = False
    options.layout_features = []
    options.drop_tables += ["FFTM", "GDEF", "GPOS", "GSUB", "gasp", "kern"]
    options.name_IDs = [0, 1, 2, 4, 6, 14]
    options.notdef_outline = True
    subsetter = subset.Subsetter(options)
    ranges = TEXT + (LINES if family == "Mono" else [])
    subsetter.populate(unicodes=[c for a, b in ranges for c in range(a, b + 1)])
    subsetter.subset(font)
    # The licence reserves the name Liberation for the original.
    words = style.replace("BoldItalic", "Bold Italic")
    names = {1: f"Blood PDF {family}", 2: words, 4: f"Blood PDF {family} {words}", 6: f"BloodPDF{family}-{style}"}
    for record in font["name"].names:
        if record.nameID in names:
            record.string = names[record.nameID]
    out = io.BytesIO()
    font.save(out)
    return out.getvalue()


def main() -> None:
    args = [a for a in sys.argv[1:] if a != "--check"]
    if fontTools.version != "4.69.1":
        sys.exit(f"needs fonttools 4.69.1, not {fontTools.version}")
    archive = pathlib.Path(args[0]).read_bytes() if args else urllib.request.urlopen(URL).read()
    if hashlib.sha256(archive).hexdigest() != SHA256:
        sys.exit("the archive does not have the expected checksum")
    here = pathlib.Path(__file__).parent
    different = []
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        for family in ["Sans", "Serif", "Mono"]:
            for style, end in [("Regular", ""), ("Bold", "-bold"), ("Italic", "-italic"), ("BoldItalic", "-bold-italic")]:
                data = tar.extractfile(f"liberation-fonts-ttf-2.1.5/Liberation{family}-{style}.ttf").read()
                file = here / f"{family.lower()}{end}.bin"
                font = make(data, family, style)
                if "--check" not in sys.argv:
                    file.write_bytes(font)
                elif file.read_bytes() != font:
                    different.append(file.name)
                print(file.name, len(font))
    if different:
        sys.exit(f"not what this script makes: {', '.join(different)}")


main()
