"""The formats of OpenDocument text, letter by letter, with lxml, because odfpy changes the names of styles that are
twice. It follows the rules of the specification (OpenDocument 1.3, part 3, 16 and 20)."""

import re
import unicodedata
import zipfile

from formatting import End, sections
from lxml import etree
from odf import namespaces as ns
from opendocument import SKIP, attribute, name

SHORT = {"style": ns.STYLENS, "fo": ns.FONS, "text": ns.TEXTNS, "draw": ns.DRAWNS, "svg": ns.SVGNS, "office": ns.OFFICENS}
OF_PARAGRAPH = "table cell shape style align rtl left right first before after line borders fill tabs next together breakBefore breakAfter".split()
ORDER = [*OF_PARAGRAPH, *"character font size bold italic underline strike script color highlight caps small hidden spacing scale outline shadow".split()]
AUTOMATIC = "heading header footer footnote endnote list numbering bullet contents index ww".split()
AUTOMATIC_NAMES = "table contents|table heading|frame contents|internet link|visited internet link|page number|line numbering|placeholder|default paragraph font".split("|")
INDEXES = [f"text:{kind}" for kind in "table-of-content alphabetical-index illustration-index table-index object-index user-index bibliography".split()]
NOT_READ = {*SKIP, "office:annotation", "officeooo:annotation", "presentation:notes"}
UNITS = {"cm": 1, "mm": 0.1, "in": 2.54, "inch": 2.54, "pt": 2.54 / 72, "pc": 2.54 / 6, "px": 2.54 / 96}
PAPERS = {(21, 29.7): "A4", (29.7, 42): "A3", (14.8, 21): "A5", (21.59, 27.94): "Letter", (21.59, 35.56): "Legal", (18.2, 25.7): "B5"}


def tag(text):
    prefix, local = text.split(":")
    return f"{{{SHORT[prefix]}}}{local}"


def short(number, digits=2):
    text = f"{number:.{digits}f}".rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


def size(text):
    found = re.fullmatch(r"\s*([-+]?[\d.]+)\s*([a-zA-Z]+)\s*", text or "")
    try:
        return float(found[1]) * UNITS[found[2].lower()] if found else None
    except (KeyError, ValueError):
        return None


def in_cm(text):
    return text if size(text) is None else f"{short(size(text))} cm"


def in_points(text):
    return text if size(text) is None else f"{short(size(text) * 72 / 2.54, 1)} pt"


def color(text):
    return "none" if text == "transparent" else text.removeprefix("#").upper()


def family(text):
    found = re.match(r"""\s*(['"])(.*?)\1""", text, re.S)
    return (found[2] if found else text).strip()


class Node:
    """An element or a text, with the names that odfpy uses."""

    ELEMENT_NODE = 1

    def __init__(self, element=None, text=None):
        self.nodeType, self.data, self.childNodes = 3 if element is None else 1, text, []
        if element is None:
            return
        found = etree.QName(element)
        self.qname = (found.namespace, found.localname)
        self.attributes = {(etree.QName(key).namespace, etree.QName(key).localname): value for key, value in element.attrib.items()}
        texts = [element.text, *(part for item in element for part in (item, item.tail))]
        for item in texts:
            if isinstance(item, str):
                self.childNodes.append(Node(text=item))
            elif item is not None and isinstance(item.tag, str):
                self.childNodes.append(Node(item))


class Style:
    def __init__(self, element, fonts, is_named):
        self.element, self.fonts, self.is_named = element, fonts, is_named
        get = lambda key: element.get(tag(key))
        self.id, self.parent, self.master = get("style:name") or "", get("style:parent-style-name"), get("style:master-page-name")
        self.title = get("style:display-name") or re.sub("_([0-9a-fA-F]{2})_", lambda code: chr(int(code[1], 16)), self.id)
        self.paragraph = self.of_paragraph(element.find(tag("style:paragraph-properties")))
        cell = element.find(tag("style:table-cell-properties"))
        if cell is not None and cell.get(tag("fo:background-color")):
            self.paragraph["fill"] = color(cell.get(tag("fo:background-color")))
        text = element.find(tag("style:text-properties"))
        self.text = {end: self.of_text(text, end) for end in ("", "-asian", "-complex")}
        self.shape = {}
        for kind in ("style:drawing-page-properties", "style:graphic-properties"):
            found = element.find(tag(kind))
            if found is not None:
                self.shape = {key: found.get(tag(key)) for key in ("draw:fill", "draw:fill-color") if found.get(tag(key)) is not None}

    @staticmethod
    def of_paragraph(element):
        found = {}
        if element is None:
            return found
        get = lambda key: element.get(tag(key))
        if get("style:writing-mode") is not None:
            found["rtl"] = get("style:writing-mode").startswith("rl")
        if get("fo:text-align"):
            sides = {"left": "end", "right": "start"} if found.get("rtl") else {"left": "start", "right": "end"}
            found["align"] = sides.get(get("fo:text-align"), get("fo:text-align"))
        for key, side in (("before", "top"), ("after", "bottom"), ("left", "left"), ("right", "right")):
            margin = get(f"fo:margin-{side}") or get("fo:margin")
            if margin:
                found[key] = in_cm(margin)
        if get("fo:text-indent"):
            found["first"] = in_cm(get("fo:text-indent"))
        height = get("fo:line-height")
        if height:
            found["line"] = "1" if height == "normal" else short(float(height[:-1]) / 100) if height.endswith("%") else f"exactly {in_cm(height)}"
        for key, word in (("style:line-height-at-least", "at least"), ("style:line-spacing", "spacing")):
            if get(key):
                found["line"] = f"{word} {in_cm(get(key))}"
        for side in ("top", "bottom", "left", "right"):
            border = get(f"fo:border-{side}") or get("fo:border")
            if border:
                parts = [color(part) if part.startswith("#") else in_points(part) for part in border.split()]
                found[f"border {side}"] = "none" if border in ("none", "hidden") else " ".join(parts)
        if get("fo:background-color"):
            found["fill"] = color(get("fo:background-color"))
        for key, attribute_name in (("next", "fo:keep-with-next"), ("together", "fo:keep-together")):
            if get(attribute_name):
                found[key] = get(attribute_name) == "always"
        for key, attribute_name in (("breakBefore", "fo:break-before"), ("breakAfter", "fo:break-after")):
            if get(attribute_name):
                found[key] = "no" if get(attribute_name) == "auto" else get(attribute_name)
        tabs = element.find(tag("style:tab-stops"))
        if tabs is not None:
            texts = []
            for tab in tabs.iterfind(tag("style:tab-stop")):
                kind = tab.get(tag("style:type"), "left")
                texts.append(("" if kind == "left" else kind + " ") + f"tab at {in_cm(tab.get(tag('style:position'), ''))}")
            found["tabs"] = ", ".join(texts) or "no tabs"
        return found

    def of_text(self, element, end):
        found = {}
        if element is None:
            return found
        get = lambda key: element.get(tag(key))
        own = lambda key: get(f"style:{key}{end}" if end else f"fo:{key}")
        if own("font-family"):
            found["font"] = family(own("font-family"))
        if get(f"style:font-name{end}") is not None:
            found["font"] = self.fonts.get(get(f"style:font-name{end}"), get(f"style:font-name{end}"))
        if own("font-size"):
            found["size"] = own("font-size") if own("font-size").endswith("%") else in_points(own("font-size"))
        if own("font-weight"):
            found["bold"] = own("font-weight") in ("bold", "600", "700", "800", "900")
        if own("font-style"):
            found["italic"] = own("font-style") != "normal"
        line = get("style:text-underline-style")
        if line:
            words = ["thick"] * (get("style:text-underline-width") == "bold") + ["double"] * (get("style:text-underline-type") == "double")
            found["underline"] = "none" if line == "none" else " ".join(words + [line] * (line != "solid")) or "single"
        if get("style:text-line-through-style"):
            found["strike"] = get("style:text-line-through-style") != "none"
        if get("style:text-line-through-type"):
            found["double"] = get("style:text-line-through-type") == "double"
        place = get("style:text-position")
        if place:
            first = place.split()[0]
            height = {"super": 1, "sub": -1}.get(first)
            height = float(first.rstrip("%")) if height is None else height
            found["script"] = "superscript" if height > 0 else "subscript" if height < 0 else "none"
        if get("fo:color"):
            found["color"] = color(get("fo:color"))
        if get("style:use-window-font-color") == "true":
            found["color"] = "000000"
        if get("fo:background-color"):
            found["highlight"] = color(get("fo:background-color"))
        if get("fo:text-transform"):
            found["caps"] = {"uppercase": "all caps", "capitalize": "capitalized"}.get(get("fo:text-transform"), get("fo:text-transform"))
        if get("fo:letter-spacing"):
            found["spacing"] = "0 pt" if get("fo:letter-spacing") == "normal" else in_points(get("fo:letter-spacing"))
        if get("style:text-scale"):
            found["scale"] = get("style:text-scale")
        for key, attribute_name, wanted in (("small", "fo:font-variant", "small-caps"), ("hidden", "text:display", "none"), ("outline", "style:text-outline", "true")):
            if get(attribute_name):
                found[key] = get(attribute_name) == wanted
        if get("fo:text-shadow"):
            found["shadow"] = get("fo:text-shadow") != "none"
        return found


def show_paragraph(has):
    """The text of each kind of format of a paragraph."""
    is_rtl = has.get("rtl", False)
    align = {"start": "right" if is_rtl else "left", "end": "left" if is_rtl else "right"}
    first = has.get("first", "0 cm")
    fill = has.get("fill", "none")
    borders = {side: has.get(f"border {side}", "none") for side in ("top", "bottom", "left", "right")}
    seen = [f"border {side} {text}" for side, text in borders.items() if text != "none"]
    if len(seen) == 4 and len(set(borders.values())) == 1:
        seen = [f"border {borders['top']}"]
    return {
        "align": f"align {align.get(has.get('align', 'start'), has.get('align'))}",
        "rtl": "right to left" if is_rtl else "left to right",
        "left": f"indent left {has.get('left', '0 cm')}",
        "right": f"indent right {has.get('right', '0 cm')}",
        "first": f"hanging {first[1:]}" if first[0] == "-" else f"first line {first}",
        "before": f"space before {has.get('before', '0 cm')}",
        "after": f"space after {has.get('after', '0 cm')}",
        "line": f"line {has.get('line', '1')}",
        "borders": ", ".join(seen) or "no border",
        "fill": "no fill" if fill == "none" else f"fill {fill}",
        "tabs": has.get("tabs", "no tabs"),
        "next": "keep with next" if has.get("next") else "not keep with next",
        "together": "keep lines together" if has.get("together") else "not keep lines together",
        "breakBefore": f"{has.get('breakBefore', 'no')} break before",
        "breakAfter": f"{has.get('breakAfter', 'no')} break after",
    }


def show_text(has):
    under, script, highlight = has.get("underline", "none"), has.get("script", "none"), has.get("highlight", "none")
    caps = has.get("caps", "none")
    strike = ("double " if has.get("double") else "") + "strikethrough" if has.get("strike") else "not strikethrough"
    named = {key: (word if has.get(key) else f"not {word}") for key, word in (("bold", "bold"), ("italic", "italic"), ("small", "small caps"), ("hidden", "hidden"), ("outline", "outline"), ("shadow", "shadow"))}
    return named | {
        "font": f"font {has.get('font', 'Liberation Serif')}",
        "size": has.get("size", "12 pt"),
        "underline": "not underlined" if under == "none" else f"underline {under}",
        "strike": strike,
        "script": "not superscript or subscript" if script == "none" else script,
        "color": f"color {has.get('color', '000000')}",
        "highlight": "no highlight" if highlight == "none" else f"highlight {highlight}",
        "caps": "not all caps" if caps == "none" else caps,
        "spacing": f"letter spacing {has.get('spacing', '0 pt')}",
        "scale": f"width {has.get('scale', '100%')}",
    }


def script_of(letter, before):
    code = ord(letter)
    if 0x1100 <= code <= 0x11FF or 0x2E80 <= code <= 0xA4CF or 0xAC00 <= code <= 0xD7FF or 0xF900 <= code <= 0xFAFF or 0xFF00 <= code <= 0xFFEF or 0x20000 <= code < 0x40000:
        return "-asian"
    if 0x590 <= code <= 0x109F or 0x1780 <= code <= 0x17FF or 0xFB1D <= code <= 0xFDFF or 0xFE70 <= code <= 0xFEFF:
        return "-complex"
    is_any = letter.isspace() or unicodedata.category(letter)[0] in "PSN" or 0x1F000 <= code <= 0x1FBFF or 0xFE00 <= code <= 0xFE0F
    return before if is_any else ""


def is_automatic(title):
    return title.lower() in AUTOMATIC_NAMES or any(title.lower().startswith(start) for start in AUTOMATIC)


def fill_of(styles):
    has = {}
    for style in styles:
        has |= style.shape
    kind = has.get("draw:fill", "none")
    if kind == "none":
        return None
    return f"fill {color(has.get('draw:fill-color', '#729fcf')) if kind == 'solid' else 'image' if kind == 'bitmap' else kind}"


class Formats:
    def __init__(self, path, fields=None):
        self.fields = fields or {"text:page-number": "[number]", "text:page-count": "[number]"}
        self.named, self.defaults, self.layouts, self.masters = {}, {}, {}, {}
        self.paragraphs, self.pages, self.backgrounds = [], [], []
        with zipfile.ZipFile(path) as file:
            content = etree.fromstring(file.read("content.xml"), etree.XMLParser(huge_tree=True, collect_ids=False))
            styles = etree.fromstring(file.read("styles.xml"), etree.XMLParser(huge_tree=True, collect_ids=False)) if "styles.xml" in file.namelist() else etree.Element("none")
        self.body = next(item for item in Node(content.find(tag("office:body"))).childNodes if name(item))
        fonts = {}
        for root in (styles, content):
            for item in root.iterfind(f"{tag('office:font-face-decls')}/{tag('style:font-face')}"):
                fonts[item.get(tag("style:name"))] = family(item.get(tag("svg:font-family")) or item.get(tag("style:name")))
        key = lambda item: (item.get(tag("style:family")), item.get(tag("style:name")))
        for item in styles.iterfind(f"{tag('office:styles')}/{tag('style:style')}"):
            self.named[key(item)] = Style(item, fonts, True)
        for item in styles.iterfind(f"{tag('office:styles')}/{tag('style:default-style')}"):
            self.defaults[item.get(tag("style:family"))] = Style(item, fonts, True)
        self.automatic, self.in_styles = ({key(item): Style(item, fonts, False) for item in root.iterfind(f"{tag('office:automatic-styles')}/{tag('style:style')}")} for root in (content, styles))
        for root in (styles, content):
            for item in root.iterfind(f"{tag('office:automatic-styles')}/{tag('style:page-layout')}"):
                self.layouts[item.get(tag("style:name"))] = item
        for item in styles.iterfind(f"{tag('office:master-styles')}/{tag('style:master-page')}"):
            self.masters[item.get(tag("style:name"))] = item

    def chain(self, kind, wanted):
        style = self.automatic.get((kind, wanted)) or self.named.get((kind, wanted))
        found = []
        while style and len(found) < 20:
            found.insert(0, style)
            style = self.named.get((kind, style.parent))
        return found

    # A document.

    def document(self):
        self.blocks(self.body, {})
        self.paragraphs.append(End())
        for page in self.pages:
            following = self.masters[page].get(tag("style:next-style-name")) if page in self.masters else None
            if following:
                self.add_page(following)
        self.automatic = self.in_styles
        for page in self.masters.values():
            for item in Node(page).childNodes:
                is_shown = re.fullmatch("style:(header|footer)(-left|-first)?", name(item)) and attribute(item, ns.STYLENS, "display") != "false"
                if is_shown:
                    self.blocks(item, {})
                    self.paragraphs.append(End())
        pages = [(self.masters[page], self.page_text(self.masters[page])) for page in self.pages if page in self.masters]
        pages = [(Style(page, {}, True).title, text) for page, text in pages if text]
        yield from (f"Page{f' ({title})' if len(pages) > 1 else ''}: {text}" for title, text in pages)
        common, rest = sections(self.paragraphs, ORDER, OF_PARAGRAPH, {"style"})
        yield from common
        yield from (line for _, lines in rest for line in lines)

    def add_page(self, page):
        if page not in self.pages:
            self.pages.append(page)

    def page_text(self, master):
        layout = self.layouts.get(master.get(tag("style:page-layout-name")))
        element = layout.find(tag("style:page-layout-properties")) if layout is not None else None
        if element is None:
            return ""
        get = lambda key: element.get(tag(key))
        texts = []
        if get("fo:page-width") and get("fo:page-height"):
            width, height = (float(short(size(get(f"fo:page-{side}")))) for side in ("width", "height"))
            paper = f"{short(width)} × {short(height)} cm"
            for (one, other), title in PAPERS.items():
                if abs(width - one) < 0.05 and abs(height - other) < 0.05:
                    paper = title
                elif abs(width - other) < 0.05 and abs(height - one) < 0.05:
                    paper = f"{title} landscape"
            texts.append(paper)
        margins = [(side, in_cm(get(f"fo:margin-{side}") or get("fo:margin") or "0cm")) for side in ("top", "bottom", "left", "right")]
        texts.append(f"margins {margins[0][1]}" if len({text for _, text in margins}) == 1 else "margins " + ", ".join(" ".join(item) for item in margins))
        columns = element.find(tag("style:columns"))
        if columns is not None and int(columns.get(tag("fo:column-count"), 0)) > 1:
            texts.append(f"{columns.get(tag('fo:column-count'))} columns")
        if (get("style:first-page-number") or "").isdigit() and get("style:first-page-number") != "0":
            texts.append(f"numbers from {get('style:first-page-number')}")
        if get("fo:background-color") not in (None, "", "transparent"):
            texts.append(f"fill {color(get('fo:background-color'))}")
        borders = show_paragraph(Style.of_paragraph(element))["borders"]
        return ", ".join(texts + [borders] * (borders != "no border"))

    # A presentation or a drawing.

    def slide(self, page, title):
        self.add_page(attribute(page, ns.DRAWNS, "master-page-name"))
        self.shapes(page)
        self.backgrounds.append(fill_of(self.chain("drawing-page", attribute(page, ns.DRAWNS, "style-name"))))
        self.paragraphs.append(End(title))

    def slides(self, what):
        common, rest = sections(self.paragraphs, ORDER, OF_PARAGRAPH, {"style"})
        sizes = []
        for page in self.pages:
            layout = self.layouts.get(self.masters[page].get(tag("style:page-layout-name"))) if page in self.masters else None
            element = layout.find(tag("style:page-layout-properties")) if layout is not None else None
            if element is not None and element.get(tag("fo:page-width")) and element.get(tag("fo:page-height")):
                text = f"{in_cm(element.get(tag('fo:page-width'))).removesuffix(' cm')} × {in_cm(element.get(tag('fo:page-height')))}"
                sizes += [text] * (text not in sizes)
        if sizes:
            common.insert(0, f"Size of the {what}: {', '.join(sizes)}")
        for background, (title, lines) in zip([None, *self.backgrounds], [("Formats", common), *rest]):
            lines = [f"Background: {background}"] * bool(background) + lines
            if lines:
                yield from ["", f"== {title}", *lines]

    def shapes(self, node):
        for item in node.childNodes:
            if name(item) == "draw:g":
                self.shapes(item)
            elif name(item).startswith("draw:") and str(attribute(item, ns.PRESENTATIONNS, "placeholder")) != "true":
                place = attribute(item, ns.PRESENTATIONNS, "style-name")
                styles = self.chain("presentation", place) if place is not None else self.chain("graphic", attribute(item, ns.DRAWNS, "style-name"))
                text = attribute(item, ns.DRAWNS, "text-style-name")
                kind = str(attribute(item, ns.PRESENTATIONNS, "class"))
                group = {"title": "titles", "outline": "the text of slides", "subtitle": "the text of slides"}.get(kind, "text boxes")
                self.block(item, {"shape": styles, "text": self.chain("paragraph", text) if text is not None else [], "group": group})

    # Both.

    def blocks(self, node, context):
        for item in node.childNodes:
            self.block(item, context)

    def block(self, item, context):
        kind = name(item)
        if not kind or kind in NOT_READ or kind in INDEXES:
            return
        if kind in ("text:p", "text:h"):
            self.paragraph(item, context)
        elif kind == "table:table":
            self.blocks(item, context | {"table": True, "cell": None})
        elif kind == "table:table-cell":
            styles = self.chain("table-cell", attribute(item, ns.TABLENS, "style-name"))
            self.blocks(item, context | {"cell": styles[-1].paragraph.get("fill") if styles else None})
        elif kind == "text:list":
            self.blocks(item, context | {"level": context.get("level", 0) + 1})
        else:
            self.blocks(item, context)

    @staticmethod
    def over(has, style):
        """What the text has in each script. The size can be a part of the one before."""
        found = {}
        for end, before in has.items():
            after = dict(style.text[end])
            if after.get("size", "").endswith("%"):
                points = float(before.get("size", "12 pt").split()[0]) * float(after["size"][:-1]) / 100
                after["size"] = f"{short(points, 1)} pt"
            found[end] = before | after
        return found

    def paragraph(self, node, context):
        styles = [self.defaults.get("graphic" if "shape" in context else "paragraph")]
        for style in context.get("shape", []):
            styles.append(style)
            if context.get("level", 0) > 1 and style.id.endswith("outline1"):
                styles += self.chain("presentation", f"{style.id[:-1]}{min(9, context['level'])}")
        own_styles = self.chain("paragraph", attribute(node, ns.TEXTNS, "style-name"))
        styles += [*context.get("text", []), *own_styles]
        says, has = {}, {}
        says_text = has_text = {"": {}, "-asian": {}, "-complex": {}}
        for style in filter(None, styles):
            has |= style.paragraph
            has_text = self.over(has_text, style)
            if style.is_named:
                says |= style.paragraph
                says_text = self.over(says_text, style)

        page = own_styles[-1].master if own_styles else None
        if page in self.masters:
            self.add_page(page)
        elif not self.pages:
            self.add_page("Standard" if "Standard" in self.masters else next(iter(self.masters), None))

        letters, boxes = [], []
        self.letters(node, says_text, has_text, None, letters, boxes)
        named = [style for style in own_styles if style.is_named]
        title = named[-1].title if named else "Standard"
        before, after = show_paragraph(says), show_paragraph(has)
        own = {key: text for key, text in after.items() if text != before[key]}
        if context.get("cell") not in (None, "none"):
            own["cell"] = f"cell fill {context['cell']}"
        if "shape" in context:
            fill = fill_of(context["shape"])
            if fill and fill != fill_of([style for style in context["shape"] if style.is_named]):
                own["shape"] = f"shape {fill}"
        else:
            before["style"] = f"style {title}"
            if title.lower() not in ("standard", "normal", "default paragraph style"):
                own["style"] = f"style {title}"
        ignored = {"style"} if "shape" in context or is_automatic(title) or name(node) == "text:h" else set()
        group = context.get("group", title)
        if context.get("table"):
            group = "tables" if "group" in context else f"{title} (tables)"
        # Spaces and signs alone have no formats that somebody sees.
        if any(not letter.isspace() and unicodedata.category(letter)[0] != "P" for letter, *_ in letters):
            self.paragraphs.append((group, own, before, ignored, letters))
        for box in boxes:
            self.block(box, context if "shape" in context else {})

    def letters(self, node, says, has, character, letters, boxes):
        for item in node.childNodes:
            kind = name(item)
            if not kind:
                self.write(re.sub("[ \t\r\n]+", " ", item.data), says, has, character, letters)
            elif kind in ("text:tab", "text:line-break", "text:s"):
                self.write(" ", says, has, character, letters)
            elif kind in self.fields and str(attribute(item, ns.TEXTNS, "fixed")) != "true":
                self.write(self.fields[kind], says, has, character, letters)
            elif kind in ("text:p", "text:h", "text:list", "table:table"):
                boxes.append(item)
            elif kind not in NOT_READ and kind not in INDEXES:
                style = attribute(item, ns.TEXTNS, "style-name")
                if kind not in ("text:span", "text:a") or style is None:
                    self.letters(item, says, has, character, letters, boxes)
                    continue
                own_says, own_has, own_character = says, has, character
                styles = self.chain("text", style)
                for one in styles:
                    own_has = self.over(own_has, one)
                    if one.is_named:
                        own_says = self.over(own_says, one)
                named = [one.title for one in styles if one.is_named]
                if named and not is_automatic(named[-1]):
                    own_character = named[-1]
                self.letters(item, own_says, own_has, own_character, letters, boxes)

    @staticmethod
    def write(text, says, has, character, letters):
        script, shown = "", {}
        for letter in text:
            script = script_of(letter, script)
            if script not in shown:
                before, after = show_text(says[script]), show_text(has[script])
                own = {key: value for key, value in after.items() if value != before[key]}
                shown[script] = (own | ({"character": f"style {character}"} if character else {}), before)
            letters.append((letter, *shown[script], set()))
