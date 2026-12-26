"""The formats of the text in slides, letter by letter. Sizes, bold and italic come from the functions of python-pptx, and what a
slide takes from its layout and master from the specification (ECMA-376, part 1, 19.3.1.36 and 21.1.2.4)."""

import re

from formatting import End, is_any, is_asian, is_seen, sections
from lxml import etree
from pptx.oxml.ns import qn
from pptx.text.text import Font

MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
OF_PARAGRAPH = "table cell shape align rtl bullet left right first before after line".split()
ORDER = [*OF_PARAGRAPH, *"font eastAsia size bold italic underline strike script color highlight caps spacing".split()]
SHOWN = {
    "align": "align {}", "left": "indent left {}", "right": "indent right {}", "before": "space before {}", "after": "space after {}",
    "line": "line {}", "font": "font {}", "eastAsia": "eastAsia font {}", "color": "color {}", "highlight": "highlight {}", "spacing": "letter spacing {}",
}
DEFAULTS = {
    "align": "left", "rtl": "left to right", "bullet": "no bullet", "left": "0 pt", "right": "0 pt", "first": "first line 0 pt", "before": "0 pt",
    "after": "0 pt", "line": "1", "font": "+mn-lt", "eastAsia": "+mn-ea", "size": "18 pt", "bold": "not bold", "italic": "not italic",
    "underline": "not underlined", "strike": "not strikethrough", "script": "not superscript or subscript", "color": "tx1", "highlight": "none",
    "caps": "not all caps or small caps", "spacing": "0 pt",
}
ALIGN = {"l": "left", "ctr": "center", "r": "right", "just": "justify", "justLow": "justify low", "dist": "distribute", "thaiDist": "thai distribute"}
CAPS = {"none": "not all caps or small caps", "all": "all caps", "small": "small caps"}
STRIKES = {"noStrike": "not strikethrough", "sngStrike": "strikethrough", "dblStrike": "double strikethrough"}
FILLED_IN = ("dt", "ftr", "sldNum", "hdr")


def short(value):
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


def percent(text):
    return float(text[:-1]) if text.endswith("%") else int(text) / 1000


def color(element):
    if element is None or not len(element):
        return None
    item = next(item for item in element if item.tag.endswith("Clr"))
    name = item.get("val", "").upper() if item.tag == qn("a:srgbClr") else item.get("lastClr") or item.get("val") or " ".join(item.attrib.values())
    return name + "".join(f" {change.tag.split('}')[1]}" + (f" {short(percent(change.get('val')))}%" if change.get("val") else "") for change in item)


def fill(element):
    if element is None:
        return None
    for tag, name in (("gradFill", "gradient"), ("pattFill", "pattern"), ("blipFill", "image")):
        if element.find(qn(f"a:{tag}")) is not None:
            return name
    return color(element.find(qn("a:solidFill")))


def of_paragraph(element):
    found = {}
    if element is None:
        return found
    get = element.get
    if get("algn"):
        found["align"] = ALIGN[get("algn")]
    if get("rtl"):
        found["rtl"] = "right to left" if get("rtl") in ("1", "true") else "left to right"
    for name, key in (("marL", "left"), ("marR", "right")):
        if get(name):
            found[key] = f"{short(int(get(name)) / 12700)} pt"
    if get("indent"):
        size = int(get("indent"))
        found["first"] = f"{'hanging' if get('indent')[0] == '-' else 'first line'} {short(abs(size) / 12700)} pt"
    for name, key in (("spcBef", "before"), ("spcAft", "after"), ("lnSpc", "line")):
        for size in element.iterfind(f"{qn(f'a:{name}')}/*"):
            if size.tag == qn("a:spcPts"):
                found[key] = ("exactly " if key == "line" else "") + f"{short(int(size.get('val')) / 100)} pt"
            elif key == "line":
                found[key] = f"{float(short(percent(size.get('val')))) / 100:.4f}".rstrip("0").rstrip(".")
            else:
                found[key] = "0 pt" if percent(size.get("val")) == 0 else f"{short(percent(size.get('val')))}%"
    for item in element:
        kind = item.tag.split("}")[1]
        bullets = {"buNone": "no bullet", "buChar": f"bullet {item.get('char')}", "buAutoNum": f"numbers {item.get('type')}", "buBlip": "bullet with an image"}
        if kind in bullets:
            found["bullet"] = bullets[kind]
    return found


def of_text(element):
    found = {}
    if element is None:
        return found
    font, get = Font(element), element.get
    if font.size is not None:
        found["size"] = f"{short(font.size.pt)} pt"
    for key in ("bold", "italic"):
        if getattr(font, key) is not None:
            found[key] = key if getattr(font, key) else f"not {key}"
    if get("u"):
        found["underline"] = "not underlined" if get("u") == "none" else f"underline {({'sng': 'single', 'dbl': 'double'}).get(get('u'), get('u'))}"
    if get("strike"):
        found["strike"] = STRIKES[get("strike")]
    if get("cap"):
        found["caps"] = CAPS[get("cap")]
    if get("baseline"):
        height = percent(get("baseline"))
        found["script"] = "superscript" if height > 0 else "subscript" if height < 0 else "not superscript or subscript"
    if get("spc"):
        found["spacing"] = f"{short(int(get('spc')) / 100)} pt"
    if fill(element):
        found["color"] = fill(element)
    if color(element.find(qn("a:highlight"))):
        found["highlight"] = color(element.find(qn("a:highlight")))
    for tag, key in (("latin", "font"), ("ea", "eastAsia")):
        name = element.find(qn(f"a:{tag}"))
        if name is not None and name.get("typeface"):
            found[key] = name.get("typeface")
    return found


def of_level(styles, level):
    found = {}
    for name in ("defPPr", f"lvl{level + 1}pPr"):
        element = styles.find(qn(f"a:{name}")) if styles is not None else None
        if element is not None:
            found |= of_paragraph(element) | of_text(element.find(qn("a:defRPr")))
    return found


def holders(tree):
    return [(item.find(".//" + qn("p:ph")), item.find(f"{qn('p:txBody')}/{qn('a:lstStyle')}")) for item in tree.iterchildren(qn("p:sp")) if item.find(f"{qn('p:nvSpPr')}/{qn('p:nvPr')}/{qn('p:ph')}") is not None]


def is_title(holder):
    return holder.get("type") in ("title", "ctrTitle")


class SlideFormats:
    def __init__(self, presentation):
        self.presentation = presentation
        self.paragraphs, self.backgrounds = [], []

    def read(self, slide, title):
        layout = slide.slide_layout
        master = layout.slide_master
        self.own_layout, self.own_master = holders(layout.element.cSld.spTree), holders(master.element.cSld.spTree)
        self.styles = {name: master.element.find(f"{qn('p:txStyles')}/{qn(f'p:{name}Style')}") for name in ("title", "body", "other")}
        self.fonts = {}
        theme = next((rel.target_part for rel in master.part.rels.values() if rel.reltype.endswith("/theme")), None)
        if theme is not None:
            for name, start in (("majorFont", "+mj"), ("minorFont", "+mn")):
                for tag, end in (("latin", "lt"), ("ea", "ea")):
                    for font in etree.fromstring(theme.blob).iterfind(f"{qn('a:themeElements')}/{qn('a:fontScheme')}/{qn(f'a:{name}')}/{qn(f'a:{tag}')}"):
                        if font.get("typeface"):
                            self.fonts[f"{start}-{end}"] = font.get("typeface")
        self.backgrounds.append(fill(slide.element.cSld.find(f"{qn('p:bg')}/{qn('p:bgPr')}")))
        self.shapes(slide.element.cSld.spTree)
        self.paragraphs.append(End(title))

    def children(self, element):
        for item in element.iterchildren("*"):
            if item.tag == f"{MC}AlternateContent":
                chosen = next(iter([*item.iterchildren(f"{MC}Choice"), *item.iterchildren(f"{MC}Fallback")]), None)
                if chosen is not None:
                    yield from self.children(chosen)
            elif item.tag not in (qn("a:tcPr"), qn("a:tblPr"), qn("a:pPr"), qn("a:rPr"), qn("a:endParaRPr")):
                yield item

    def shapes(self, element):
        default = self.presentation.element.find(qn("p:defaultTextStyle"))
        for item in self.children(element):
            if item.tag == qn("a:tbl"):
                for cell in item.iterfind(f"{qn('a:tr')}/{qn('a:tc')}"):
                    body, filled = cell.find(qn("a:txBody")), fill(cell.find(qn("a:tcPr")))
                    if body is not None:
                        own = {"cell": f"cell fill {filled}"} if filled else {}
                        self.body(body, "tables", [self.styles["other"], default], None, own, ("color", "bold", "italic", "font", "eastAsia"))
            elif item.tag == qn("p:sp"):
                body = item.find(qn("p:txBody"))
                holder = item.find(f"{qn('p:nvSpPr')}/{qn('p:nvPr')}/{qn('p:ph')}")
                if body is None or holder is not None and holder.get("type") in FILLED_IN:
                    continue
                own = {"shape": f"shape fill {fill(item.find(qn('p:spPr')))}"} if fill(item.find(qn("p:spPr"))) else {}
                front = color(item.find(f"{qn('p:style')}/{qn('a:fontRef')}"))
                if holder is None:
                    self.body(body, "text boxes", [self.styles["other"], default], front, own)
                    continue
                styles = [default, self.styles["title" if is_title(holder) else "body"]]
                styles += [found for other, found in self.own_master if other.get("type") not in FILLED_IN and is_title(other) == is_title(holder)][:1]
                same = [found for other, found in self.own_layout if other.get("idx", "0") == holder.get("idx", "0") and is_title(other) == is_title(holder)]
                kind = [found for other, found in self.own_layout if other.get("type", "obj") == holder.get("type", "obj")]
                self.body(body, "titles" if is_title(holder) else "the text of slides", styles + (same or kind)[:1], front, own)
            else:
                self.shapes(item)

    def body(self, body, group, styles, front, own, varies=()):
        for paragraph in body.iterchildren(qn("a:p")):
            properties = paragraph.find(qn("a:pPr"))
            level = min(8, int(properties.get("lvl", 0)) if properties is not None else 0)
            base = dict(DEFAULTS)
            for style in styles:
                base |= of_level(style, level)
            if front:
                base["color"] = front
            shared = of_level(body.find(qn("a:lstStyle")), level)
            says = self.show(base)
            direct = self.show(shared | of_paragraph(properties))
            letters = []
            for item in self.children(paragraph):
                if item.tag not in (qn("a:r"), qn("a:br"), qn("a:fld")):
                    continue
                text = " " if item.tag == qn("a:br") else "".join(item.xpath("./a:t/text()"))
                kind = item.get("type", "")
                if item.tag == qn("a:fld") and re.match("slidenum|datetime", kind):
                    text = "[slide number]" if kind == "slidenum" else "[date]"
                has = self.show(shared | of_text(item.find(qn("a:rPr"))))
                found = {key: value for key, value in has.items() if key not in OF_PARAGRAPH and (value != says[key] or key in varies)}
                asian = None
                for letter in text:
                    asian = asian if is_any(letter) else is_asian(letter)
                    ignored = {"font"} if asian else {"font", "eastAsia"} if asian is None else {"eastAsia"}
                    letters.append((letter, found, says, ignored))
            if any(is_seen(letter) for letter, *_ in letters):
                found = {key: value for key, value in direct.items() if key in OF_PARAGRAPH and value != says[key]}
                self.paragraphs.append((group, own | found, says, set(), letters))

    def show(self, found):
        return {key: SHOWN.get(key, "{}").format(self.fonts.get(value, value)) for key, value in found.items()}

    def lines(self):
        """The sections with their titles."""
        common, slides = sections(self.paragraphs, ORDER, OF_PARAGRAPH)
        size = self.presentation.element.find(qn("p:sldSz"))
        if size is not None:
            common.insert(0, f"Size of the slides: {short(int(size.get('cx')) / 360000)} × {short(int(size.get('cy')) / 360000)} cm")
        for background, (title, lines) in zip([None, *self.backgrounds], [("Formats", common), *slides]):
            lines = [f"Background: fill {background}", *lines] if background else lines
            if lines:
                yield from ["", f"== {title}", *lines]
