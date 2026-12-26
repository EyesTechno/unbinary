"""Compares EPUB files with their XML, read with the standard library of Python."""

import html.entities
import posixpath
import re
import zipfile
from urllib.parse import unquote
from xml.etree import ElementTree

import common

XHTML = "{http://www.w3.org/1999/xhtml}"
SVG = "{http://www.w3.org/2000/svg}"
MATH = "{http://www.w3.org/1998/Math/MathML}"
LINK = "{http://www.w3.org/1999/xlink}href"
PAGES = ("application/xhtml+xml", "image/svg+xml", "text/html", "text/x-oeb1-document")
HIDDEN = [XHTML + name for name in ("head", "script", "style", "template", "rp")]
HIDDEN += [SVG + name for name in ("title", "desc", "metadata", "style")]
LINES = """address article aside blockquote body caption center dd details dialog div dl dt fieldset figcaption figure footer
form header hgroup html legend main menu nav ol p pre section summary table tbody tfoot thead ul li h1 h2 h3 h4 h5 h6 tr"""
LINES = [XHTML + name for name in LINES.split()] + [SVG + "svg", SVG + "text"]
SPACES = " \t\n\f"


def tree(content):
    parser = ElementTree.XMLParser()
    parser.entity.update({name: chr(code) for name, code in html.entities.name2codepoint.items()})
    return ElementTree.fromstring(content, parser)


def full_path(link, page):
    if link.lower().startswith("data:"):
        return re.split("[,;]", link)[0]
    if re.match(r"[A-Za-z][\w+.-]*:|//", link):
        return link
    folder = posixpath.dirname(page)
    return posixpath.normpath(posixpath.join(folder, "./" + unquote(re.split("[?#]", link)[0]).lstrip("/")))


def render(element, page, exact=False):
    """The lines of an element. Each piece is text, or a list of lines that are complete."""
    lines, line = [], ""
    for piece in [*pieces(element, page, exact), []]:
        if isinstance(piece, str):
            line += piece
            continue
        if line.strip():
            if exact:
                lines += re.sub(r"\n[ \t]*\Z", "", line.removeprefix("\n")).split("\n")
            else:
                lines.append(re.sub(f"[{SPACES}]+", " ", line).strip(SPACES))
        lines += piece
        line = ""
    return lines


def pieces(element, page, exact):
    yield element.text or ""
    for item in element:
        if isinstance(item.tag, str):
            yield from piece(item, page, exact)
        yield item.tail or ""


def piece(item, page, exact):
    name = item.tag.removeprefix(XHTML)
    link = item.get("href", item.get(LINK))
    source = item.get("data" if name == "object" else "src")
    if item.tag == SVG + "image":
        source = item.get(LINK, item.get("href"))
    if item.tag in HIDDEN:
        return
    if source is not None and name in ("img", "audio", "video", "source", "iframe", "embed", "object", SVG + "image"):
        yield f"[{full_path(source, page)}" + (f": {item.get('alt')}" if item.get("alt") else "") + "]"
    if name in ("br", "hr"):
        yield ["---"] if name == "hr" else []
    elif item.tag == MATH + "math":
        yield item.get("alttext") or formula(item)
    elif name == "rt":
        yield from ["(", *pieces(item, page, exact), ")"]
    elif name in ("a", SVG + "a") and link is not None:
        inside = list(pieces(item, page, exact))
        if any(isinstance(part, list) for part in inside):
            yield from [*inside, [], [f"({link})"]]
        else:
            yield f"[{''.join(inside)}]({link})"
    elif name == "tr":
        cells = [cell for cell in item if cell.tag in (XHTML + "td", XHTML + "th")]
        yield ["| " + " | ".join("<br>".join(render(cell, page)) for cell in cells) + " |"]
    elif item.tag in LINES:
        lines = render(item, page, exact or name == "pre")
        if re.fullmatch("h[1-6]", name) and lines:
            lines = [f"{'#' * int(name[1])} {'<br>'.join(lines)}"]
        elif name in ("li", "dd"):
            lines = [("- " if name == "li" and line is lines[0] else "  ") + line for line in lines]
        yield lines
    else:
        yield from pieces(item, page, exact)


def formula(item):
    if item.tag.startswith(MATH + "annotation"):
        return ""
    return (item.text or "").strip() + "".join(formula(child) + (child.tail or "").strip() for child in item)


def local(item):
    return item.tag.split("}")[-1]


def reference(path):
    lines = []
    with zipfile.ZipFile(path) as file:
        container = ElementTree.fromstring(file.read("META-INF/container.xml"))
        main = next(item.get("full-path") for item in container.iter() if local(item) == "rootfile")
        book = tree(file.read(main))
        items = {item.get("id"): item for item in book.iterfind("{*}manifest/{*}item")}
        spine = book.findall("{*}spine/{*}itemref")
        used = [item.get("idref") for item in spine]
        chapters = [("Contents", key) for key, item in items.items() if "nav" in item.get("properties", "").split() and key not in used][:1]
        chapters += [("Chapter outside the main order" if item.get("linear") == "no" else "Chapter", item.get("idref")) for item in spine]
        for title, key in chapters:
            part = full_path(items[key].get("href"), main) if key in items else key
            lines += ["", f"== {title} ({part})"]
            if part not in file.namelist():
                lines.append("(its content is missing)")
            elif items[key].get("media-type") not in PAGES:
                lines.append(f"[{part}]")
            else:
                try:
                    page = ElementTree.Element("page")
                    page.append(tree(file.read(part)))
                    lines += render(page, part) or ["(no text)"]
                except ElementTree.ParseError as error:
                    reason = "has an unknown entity" if "undefined entity" in str(error) else "is damaged"
                    lines.append(f"(not shown: its XML {reason})")
        found = list(properties(book.find("{*}metadata")))
        if found:
            lines += ["", "== Properties", *found]
    yield from lines[1:] or []
    yield from common.zip_parts(path)


def properties(metadata):
    if metadata is None:
        return
    items = [inner for item in metadata for inner in (item if local(item) in ("dc-metadata", "x-metadata") else [item])]
    names = {f"#{item.get('id')}": local(item) for item in items if item.get("id")}
    for item in items:
        name = item.get("property", item.get("name", "")) if local(item) == "meta" else local(item)
        if name == "link" and item.get("rel"):
            name = f"link ({item.get('rel')})"
        value = "".join(item.itertext()).strip() or item.get("content") or item.get("href")
        if value and name.lower() not in ("dcterms:modified", "calibre:timestamp", "generator", "sigil version"):
            about = names.get(item.get("refines"))
            yield (f"{about}, " if about else "") + f"{name}: {value}"


common.main(reference)
