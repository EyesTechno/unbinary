"""The properties of a document, with the standard library of Python."""

import posixpath
import re
import zipfile
from xml.etree import ElementTree

import common

TITLES = """title:Title subject:Subject creator:Author Manager:Manager Company:Company category:Category keywords:Keywords
description:Description contentStatus:Status version:Version language:Language HyperlinkBase:Base_of_the_links"""
OPEN_TITLES = "title:Title subject:Subject initial-creator:Author keyword:Keyword description:Description language:Language"

# What LibreOffice adds to the custom ones when it saves a file of Microsoft Office.
BY_OFFICE = r"AppVersion=\d+\.\d{4}|DocSecurity=0|(HyperlinksChanged|LinksUpToDate|ScaleCrop|ShareDoc)=(0|1|true|false)"


def text(item):
    return re.sub(r"\s*[\r\n]\s*", "<br>", "".join(item.itertext()).strip())


def local(item):
    return item.tag.split("}")[-1]


def zip_parts(path):
    """The properties, and then the parts."""
    try:
        items = open_items(path)
        lines = show(list(office_items(path)), TITLES) if items is None else show(items, OPEN_TITLES)
    except ElementTree.ParseError:
        lines = ["(not shown: its XML is damaged)"]
    if lines:
        yield from ["", "== Properties", *lines]
    yield from common.office_parts(path)


def show(items, titles):
    lines = []
    for pair in titles.split():
        name, title = pair.split(":")
        lines += [f"{title.replace('_', ' ')}: {text(item)}" for item in items if local(item) == name and text(item)]
    for item in items:
        if local(item) in ("property", "user-defined") and text(item):
            name = next((value for key, value in item.attrib.items() if key.split("}")[-1] == "name"), "")
            if not re.fullmatch(BY_OFFICE, f"{name}={text(item)}"):
                lines.append(f"{name} (custom): {text(item)}")
    return lines


def open_items(path):
    with zipfile.ZipFile(path) as file:
        if "content.xml" in file.namelist():
            if "meta.xml" not in file.namelist():
                return []
            items = [item for meta in ElementTree.fromstring(file.read("meta.xml")) for item in meta]
            # Some programs write their own elements with these names in another namespace.
            return [item for item in items if local(item) != "initial-creator" or ":meta:" in item.tag]


def office_items(path):
    with zipfile.ZipFile(path) as file:
        names = {name.lower().replace("\\", "/").lstrip("/"): name for name in file.namelist()}
        for link in ElementTree.fromstring(file.read(names["_rels/.rels"])):
            part = posixpath.normpath(posixpath.join("/", link.get("Target")))[1:].lower()
            if link.get("Type").lower().endswith("properties") and link.get("TargetMode") != "External" and part in names:
                yield from ElementTree.fromstring(file.read(names[part]))
