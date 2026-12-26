"""Compares with plutil, which comes with macOS, and with plistlib from Python."""

import hashlib
import plistlib
import subprocess
from datetime import datetime, timedelta
from uuid import UUID

import common


def reference(path):
    with open(path, "rb") as file:
        plist = plistlib.load(file)
    if isinstance(plist, dict) and {"$archiver", "$objects", "$top"} <= plist.keys():
        return archive_lines(plist)
    run = subprocess.run(["plutil", "-convert", "xml1", "-o", "-", path], capture_output=True)
    if run.returncode:
        raise ValueError(run.stderr.decode() or run.stdout.decode())
    same_as_plistlib(plistlib.loads(run.stdout), plist)
    return run.stdout.decode().removesuffix("\n").split("\n")


def same_as_plistlib(a, b):
    """plutil and plistlib have to agree too. XML dates have no fractions and turn UIDs into dictionaries."""
    if isinstance(b, plistlib.UID):
        b = {"CF$UID": b.data}
    if isinstance(b, dict):
        assert a.keys() == b.keys()
        for key in b:
            same_as_plistlib(a[key], b[key])
    elif isinstance(b, list):
        assert len(a) == len(b)
        for one, other in zip(a, b):
            same_as_plistlib(one, other)
    elif hasattr(b, "year"):
        assert a == b.replace(microsecond=0)
    else:
        assert a == b or a != a, f"plutil says {a!r:.80} and plistlib {b!r:.80}"


def archive_lines(plist):
    """The objects of NSKeyedArchiver, from what plistlib reads."""
    objects = plist["$objects"]
    places = {0: "null"}
    lines = [f"== Archive of {plist['$archiver']}"]

    def add(label, value, place, depth):
        start = "  " * depth + label + " "
        number = value.data if isinstance(value, plistlib.UID) else None
        is_new = number is None or number not in places
        if number is not None:
            value = objects[number]
            places.setdefault(number, place)
        if number == 0:
            lines.append(f"{start}null")
        elif not isinstance(value, (dict, list)):
            lines.append(start + show(value))
        else:
            name = "list" if isinstance(value, list) else "dictionary"
            if isinstance(value, dict) and "$class" in value:
                places.setdefault(value["$class"].data, "class")
                name = objects[value["$class"].data]["$classname"]
            if not is_new:
                lines.append(f"{start}{name}, the same as {places[number]}")
            elif isinstance(value, dict) and (known := show_known(value)):
                lines.append(f"{start}{name} {known}")
            else:
                lines.append(start + name)
                add_inside(value, place, depth + 1)

    def add_inside(value, place, depth):
        if isinstance(value, list):
            for index, item in enumerate(value):
                add("-", item, f"{place}/{index}", depth)
            return
        keys, items = value.get("NS.keys"), value.get("NS.objects")
        pairs = isinstance(keys, list) and isinstance(items, list) and len(keys) == len(items)
        for name in sorted(value, key=lambda name: name.encode("utf-16-be")):
            if name == "$class" or (pairs and name in ("NS.keys", "NS.objects")):
                continue
            if name == "NS.objects" and isinstance(items, list) and not isinstance(keys, list):
                add_inside(items, place, depth)
            else:
                add(f"{name}:", value[name], f"{place}/{name}", depth)
        if pairs:
            add_pairs(keys, items, place, depth)

    def add_pairs(keys, items, place, depth):
        simple, others = [], []
        for key, item in zip(keys, items):
            real = objects[key.data] if isinstance(key, plistlib.UID) else key
            if isinstance(real, (dict, list)):
                others.append((key, item))
                continue
            if isinstance(key, plistlib.UID):
                places.setdefault(key.data, place)
            simple.append((real if isinstance(real, str) else show(real), item))
        for key, item in sorted(simple, key=lambda pair: pair[0].encode("utf-16-be")):
            add(f"{key}:", item, f"{place}/{key}", depth)
        for key, item in others:
            add("Key:", key, f"{place}/key", depth)
            add("Value:", item, f"{place}/value", depth)

    def show_known(value):
        names = value.keys() - {"$class"}
        if len(names) != 1 or not (name := names.pop()) in ("NS.time", "NS.uuidbytes", "NS.string", "NS.bytes", "NS.data"):
            return None
        inside = value[name]
        if isinstance(inside, plistlib.UID):
            places.setdefault(inside.data, "value")
            inside = objects[inside.data]
        if name == "NS.time":
            date = datetime(2001, 1, 1) + timedelta(milliseconds=round(inside * 1000))
            return date.isoformat(timespec="milliseconds") + "Z"
        return str(UUID(bytes=inside)).upper() if name == "NS.uuidbytes" else show(inside)

    for name in sorted(plist["$top"]):
        add(f"{name}:", plist["$top"][name], name, 0)
    if unused := len(objects) - len(places):
        lines.append(f"Objects that nothing uses: {unused}")
    return lines


def show(value):
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, str):
        return f"'{value}'"
    if isinstance(value, bytes):
        if len(value) <= 32:
            return f"x'{value.hex()}'"
        return f"data of {len(value)} bytes {hashlib.sha256(value).hexdigest()[:16]}"
    if isinstance(value, float):
        text = f"{value:.17g}"
        return {"inf": "+infinity", "-inf": "-infinity", "0": "0.0", "-0": "0.0"}.get(text, text)
    return str(value)


if __name__ == "__main__":
    common.main(reference)
