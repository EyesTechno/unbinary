"""Compares with Pillow and exifread: pip install pillow exifread."""

import hashlib
import io
import re
import struct
import warnings

import exifread
from PIL import Image, ImageCms
from PIL.ExifTags import GPSTAGS, TAGS

import common

Image.MAX_IMAGE_PIXELS = None
warnings.simplefilter("ignore")
NAMES = TAGS | {
    0x8827: "PhotographicSensitivity", 0x9214: "SubjectArea", 0x9290: "SubSecTime", 0x9291: "SubSecTimeOriginal",
    0x9292: "SubSecTimeDigitized", 0xA000: "FlashpixVersion", 0xA002: "PixelXDimension", 0xA003: "PixelYDimension",
}
LISTS = {0x8769: "EXIF", 0x8825: "GPS", 0xA005: "Interoperability"}
INTEROPERABILITY = {
    1: "InteroperabilityIndex", 2: "InteroperabilityVersion", 0x1000: "RelatedImageFileFormat",
    0x1001: "RelatedImageWidth", 0x1002: "RelatedImageLength",
}
FORMATS = {1: "B", 2: "c", 3: "H", 4: "I", 5: "II", 6: "b", 7: "c", 8: "h", 9: "i", 10: "ii", 11: "f", 12: "d", 13: "I"}


def reference(path):
    with open(path, "rb") as file:
        content = file.read()
    image = Image.open(io.BytesIO(content))
    assert image.format in ("JPEG", "MPO"), image.format
    rest, after = image_data(content, image.applist)
    lines = ["== Image", f"Size: {image.width} x {image.height}"]
    lines.append(f"Color: {image.layers} {'channel' if image.layers == 1 else 'channels'} of {image.bits} bits")
    lines.append(f"Compression: {'progressive' if image.info.get('progressive') else 'baseline'}")
    lines.append(f"Image data: {short(rest)}")
    if profile := image.info.get("icc_profile"):
        lines.append(f"Color profile: {describe_profile(profile)}")
    sections = []
    for name, part in image.applist:
        if name == "COM":
            lines += f"Comment: {part.decode('utf-8', 'replace').rstrip(chr(0))}".replace("\r\n", "\n").split("\n")
        elif name == "APP0" and part.startswith(b"JFIF\0"):
            unit, x, y = struct.unpack(">BHH", part[7:12])
            text = ["aspect", "resolution", "resolution"][unit]
            lines.append(f"JFIF {part[5]}.{part[6]:02}: {text} {x} x {y}{['', ' per inch', ' per cm'][unit]}")
            if len(part) > 14:
                lines.append(f"JFIF thumbnail: {short(part[14:])}")
        elif part.startswith(b"Exif\0\0"):
            sections += exif_lines(part[6:])
        elif part.startswith(b"http://ns.adobe.com/xap/1.0/\0"):
            sections += xmp_lines(part[29:])
        elif not part.startswith(b"ICC_PROFILE\0"):
            label = re.match(rb"[\x20-\x7e]*", part[:40])[0].decode()
            lines.append(f"{name}{' ' * bool(label)}{label}: {short(part)}")
    if after:
        lines.append(f"After the image: {short(after)}")
    return lines + sections


def image_data(content, parts):
    """The file without the parts that Pillow found, its first two bytes and what is after the end."""
    rest, at = b"", 2
    for name, part in parts:
        marker = 0xFE if name == "COM" else 0xE0 + int(name[3:])
        found = content.index(struct.pack(">BBH", 0xFF, marker, len(part) + 2) + part, at)
        rest += content[at:found]
        at = found + 4 + len(part)
    rest += content[at:]
    end = rest.index(b"\xff\xd9")
    return rest[:end], rest[end + 2 :]


def short(content):
    return f"{len(content)} bytes {hashlib.sha256(content).hexdigest()[:16]}"


def describe_profile(profile):
    try:
        name = ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(profile))).removesuffix("\n")
        return f"'{name}', {short(profile)}"
    except ImageCms.PyCMSError:
        return short(profile)


def xmp_lines(raw):
    lines = raw.decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    return ["", "== XMP", *(line.rstrip() for line in lines if line.strip())]


def exif_lines(raw):
    """exifread says where each value is, and struct reads it."""
    order = "<" if raw[:2] == b"II" else ">"
    tags = exifread.process_file(io.BytesIO(raw), details=True, extract_thumbnail=False)
    lines = ["", "== EXIF"]
    thumbnail = {}
    groups = {}
    for key, tag in tags.items():
        if hasattr(tag, "field_offset"):
            groups.setdefault(key.split(" ")[0], []).append(tag)

    def add(group):
        for tag in groups.get(group, []):
            if tag.tag in LISTS and LISTS[tag.tag] in groups:
                add(LISTS[tag.tag])
                continue
            if group == "Thumbnail" and tag.tag in (0x201, 0x202):
                thumbnail[tag.tag] = tag.values[0]
                continue
            names = {"GPS": GPSTAGS, "Interoperability": INTEROPERABILITY}.get(group, NAMES)
            name = names.get(tag.tag, f"Tag 0x{tag.tag:04x}")
            value = raw[tag.field_offset : tag.field_offset + tag.field_length]
            text = show(value, tag.field_type, order)
            if name.startswith("XP"):
                text = "'" + value.decode("utf-16-le", "replace").rstrip("\0") + "'"
            lines.append(f"{'Thumbnail ' if group == 'Thumbnail' else ''}{name}: {text}")

    add("Image")
    add("Thumbnail")
    if len(thumbnail) == 2:
        lines.append(f"Thumbnail: {short(raw[thumbnail[0x201] :][: thumbnail[0x202]])}")
    return lines


def show(value, kind, order):
    if kind == 2:
        return "'" + value.decode("utf-8", "replace").rstrip("\0") + "'"
    text = value.removeprefix(b"ASCII\0\0\0").rstrip(b"\0")
    if kind == 7 and re.fullmatch(rb"[\x20-\x7e]+", text):
        return f"'{text.decode()}'"
    if len(value) > 64:
        return short(value)
    if kind == 7 or (kind == 1 and len(value) > 4):
        return value.hex() or "empty"
    values = list(struct.iter_unpack(order + FORMATS[kind], value))
    return ", ".join(str(v[0]) if len(v) == 1 or v[1] == 1 else f"{v[0]}/{v[1]}" for v in values) or "empty"


if __name__ == "__main__":
    common.main(reference)
