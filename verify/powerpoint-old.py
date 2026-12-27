"""Compares with Apache POI, which gives the text of each shape and the properties, and with olefile for the parts."""

import re

import common
from ole import parts, poi, properties

# POI only has a star for what PowerPoint fills in, and gives the addresses of links apart.
FILLED = re.compile(r"\[(slide number|date|header|footer)\]")
LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")


def reference(path):
    slides = []
    for kind, place, text in poi(path, "OldSlides.java"):
        if kind == "slide":
            slides.append({"title": "", "hidden": place == "hidden", "lines": [], "notes": [], "comments": []})
            continue
        slide = slides[-1]
        lines = re.split("[\r\v]", text) if text.strip(" \r\v*") else []
        if kind == "title":
            slide["title"] = "<br>".join(lines)
        elif kind == "row":
            slide["lines"].append("| " + " | ".join(re.sub("[\r\v]", "<br>", cell if cell.strip() else "") for cell in text.split("\t")) + " |")
        elif kind == "picture":
            slide["lines"].append("[picture]")
        elif kind == "text":
            slide["lines"] += lines
        elif kind == "notes":
            slide["notes"] += lines
        elif kind == "comment":
            first, *others = re.split("\r\n?|\n", text)
            slide["comments"] += [f"[comment] {place}: {first.lstrip()}", *others]
    for index, slide in enumerate(slides):
        if index:
            yield ""
        yield "== Slide" + (f": {slide['title']}" if slide["title"] else "") + (" (hidden)" if slide["hidden"] else "")
        yield from slide["lines"]
        if slide["notes"]:
            yield "[notes] " + slide["notes"][0].lstrip()
            yield from slide["notes"][1:]
        yield from slide["comments"]
    yield from properties(poi(path))
    yield from parts(path)


def tidy(lines):
    # POI leaves out the last empty paragraph of a text, and has the boxes with nothing but a star.
    return [LINK.sub(r"\1", FILLED.sub("*", line)) for line in lines if line.strip(" *")]


if __name__ == "__main__":
    common.main(reference, tidy)
