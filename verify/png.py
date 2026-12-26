"""Compares with Pillow and, for images of 16 bits, with pypng: pip install pillow pypng exifread."""

import hashlib
import io
import struct
import sys
import warnings
import zlib

# This file is called png too, so look for the package first.
sys.path.append(sys.path.pop(0))

import png
from PIL import Image, PngImagePlugin

import common
from jpeg import describe_profile, exif_lines, short, xmp_lines

Image.MAX_IMAGE_PIXELS = None
PngImagePlugin.MAX_TEXT_CHUNK = PngImagePlugin.MAX_TEXT_MEMORY = 2**30
warnings.simplefilter("ignore")
COLORS = {0: "gray", 2: "RGB", 3: "palette", 4: "gray with alpha", 6: "RGB with alpha"}
INTENTS = ["perceptual", "relative colorimetric", "saturation", "absolute colorimetric"]


def reference(path):
    with open(path, "rb") as file:
        content = file.read()
    # pypng checks the parts, and says what they are.
    chunks = [(kind.decode(), bytes(data)) for kind, data in png.Reader(bytes=content).chunks()]
    header = dict(chunks)["IHDR"]
    width, height, depth, color, _, _, interlace = struct.unpack(">IIBBBBB", header)
    lines = ["== Image", f"Size: {width} x {height}"]
    lines.append(f"Color: {COLORS[color]}, {depth} bits{', interlaced' * interlace}")
    if chunks[0][0] == "CgBI":
        data = b"".join(data for kind, data in chunks if kind == "IDAT")
        lines.append(f"Pixels: in the variant of Apple for iOS, {short(data)}")
    else:
        lines.append(f"Pixels: sha256 {hashlib.sha256(pixels(content, depth)).hexdigest()[:16]}")
    if frames := [data for kind, data in chunks if kind in ("fcTL", "fdAT")]:
        lines.append(f"Animation: {short(b''.join(frames))}")
    sections = []
    for kind, data in chunks:
        if kind in ("IHDR", "IDAT", "IEND", "fcTL", "fdAT", "CgBI"):
            continue
        if kind == "eXIf":
            sections += exif_lines(data)
        elif kind == "iTXt" and data.startswith(b"XML:com.adobe.xmp\0"):
            sections += xmp_lines(text(kind, data)[1].encode())
        else:
            lines += describe(kind, data).replace("\r\n", "\n").split("\n")
    size = 8 + sum(12 + len(data) for _, data in chunks)
    if len(content) > size:
        lines.append(f"After the image: {short(content[size:])}")
    return lines + sections


def pixels(content, depth):
    if depth < 16:
        return Image.open(io.BytesIO(content)).convert("RGBA").tobytes()
    _, _, rows, _ = png.Reader(bytes=content).asRGBA()
    return b"".join(struct.pack(f">{len(row)}H", *row) for row in rows)


def text(kind, data):
    name, rest = data.split(b"\0", 1)
    name = name.decode("latin-1")
    if kind == "tEXt":
        return name, rest.decode("latin-1")
    if kind == "zTXt":
        return name, zlib.decompress(rest[1:]).decode("latin-1")
    language, _, value = rest[2:].split(b"\0", 2)
    value = zlib.decompress(value) if rest[0] else value
    return name + (f" ({language.decode()})" if language else ""), value.decode("utf-8", "replace")


def describe(kind, data):
    if kind in ("tEXt", "zTXt", "iTXt"):
        return "Text {}: {}".format(*text(kind, data))
    if kind == "pHYs":
        x, y, unit = struct.unpack(">IIB", data)
        return f"Resolution: {x} x {y}{' per meter' * (unit == 1)}"
    if kind == "gAMA":
        return f"Gamma: {common.number(struct.unpack('>I', data)[0] / 100_000)}"
    if kind == "sRGB":
        return f"sRGB: {INTENTS[data[0]]}"
    if kind == "tIME":
        return "Changed: {:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z".format(*struct.unpack(">HBBBBB", data))
    if kind == "acTL":
        frames, plays = struct.unpack(">II", data)
        return f"Frames: {frames}, played {f'{plays} times' if plays else 'forever'}"
    if kind == "iCCP":
        name, rest = data.split(b"\0", 1)
        return f"Color profile {name.decode('latin-1')}: {describe_profile(zlib.decompress(rest[1:]))}"
    if kind == "PLTE":
        return f"Palette: {len(data) // 3} colors, {short(data)}"
    return f"{kind}: {short(data)}"


if __name__ == "__main__":
    common.main(reference)
