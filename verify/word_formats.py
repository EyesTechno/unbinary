"""The formats of a Word file that are not in its styles, letter by letter. The values that python-docx knows come from its
functions, and the rules of the styles from the specification (ECMA-376, part 1, 17.7)."""

import re
import unicodedata
from collections import Counter, defaultdict
from copy import deepcopy

from docx.enum.text import WD_COLOR_INDEX
from docx.oxml import parse_xml
from docx.oxml.ns import qn
from docx.oxml.parser import OxmlElement
from docx.styles.style import ParagraphStyle
from word_styles import borders, decimal, local

A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
MATH = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
SKIP = {qn(f"w:{name}") for name in "pPr rPr tblPr tcPr trPr sectPr sdtPr instrText delInstrText del moveFrom".split()}
OFF = ("0", "false", "off")
OWN_SIGN = """list paragraph,header,footer,footnote text,footnote reference,endnote text,endnote reference,hyperlink,followedhyperlink,
page number,line number,placeholder text,toc heading,balloon text""".replace("\n", "").split(",")
WRITTEN_BY_WORD = re.compile(r"(toc|index) \d|table of figures", re.I)
SWITCHES = {
    "bold": "bold", "italic": "italic", "strike": "strikethrough", "double_strike": "double strikethrough", "all_caps": "all caps",
    "small_caps": "small caps", "hidden": "hidden", "outline": "outline", "shadow": "shadow", "emboss": "embossed", "imprint": "engraved",
}
ORDER = """table cell style align bidi left right first before after line close borders fill tabs outlineLvl next together page widow
character font eastAsia size bold italic underline strike double_strike script color highlight shade all_caps small_caps hidden spacing
position scale outline shadow emboss imprint""".split()
OF_PARAGRAPH = ORDER[: ORDER.index("character")]
ENOUGH = 10
PAPERS = {(21, 29.7): "A4", (29.7, 42): "A3", (14.8, 21): "A5", (21.59, 27.94): "Letter", (21.59, 35.56): "Legal", (18.2, 25.7): "B5"}


def value(element, name):
    return next(iter(element.xpath(f"./w:{name}/@w:val")), None) if element is not None else None


def switch(element, name):
    found = element.find(qn(f"w:{name}"))
    return None if found is None else found.get(qn("w:val"), "1") not in OFF


def points(text, parts):
    return f"{decimal(float(text) / parts)} pt" if re.fullmatch(r"-?\d+(\.\d+)?", text) else text


def with_api(kind, element):
    """The functions of python-docx for any rPr or pPr. A copy, because they can change it."""
    holder = OxmlElement("w:style")
    copy = OxmlElement(f"w:{kind}")
    for item in element if element is not None else []:
        copy.append(deepcopy(item))
    holder.append(copy)
    return ParagraphStyle(holder), copy


def shade(element):
    if element is None:
        return None
    get = lambda key, default: element.get(qn(f"w:{key}"), default)
    color = "none" if get("fill", "auto") == "auto" else get("fill", "").upper()
    return color if get("val", "clear") in ("clear", "nil") else f"{color} {get('val', '')} {get('color', 'auto')}"


class Styles:
    def __init__(self, document):
        # python-docx adds some of its own if there are none.
        has_styles = any(rel.reltype.endswith("/styles") for rel in document.part.rels.values())
        self.root = document.styles.element if has_styles else OxmlElement("w:styles")
        self.by_id = {style.get(qn("w:styleId")): style for style in self.root.iterchildren(qn("w:style"))}
        normal = [i for i, s in self.by_id.items() if s.get(qn("w:type"), "paragraph") == "paragraph" and s.get(qn("w:default"), "0") not in OFF]
        self.normal = normal[0] if normal else None
        self.theme, self.lists = {}, {}
        for rel in document.part.rels.values():
            kind = rel.reltype.split("/")[-1]
            if kind == "theme" and not self.theme:
                self.read_theme(parse_xml(rel.target_part.blob))
            if kind == "numbering" and not self.lists:
                self.read_lists(parse_xml(rel.target_part.blob))
        self.known = {}

    def read_theme(self, root):
        for size in ("major", "minor"):
            for tag, slots in (("latin", ("Ascii", "HAnsi")), ("ea", ("EastAsia",)), ("cs", ("Bidi",))):
                font = root.find(f"{A}themeElements/{A}fontScheme/{A}{size}Font/{A}{tag}")
                for slot in slots:
                    if font is not None and font.get("typeface"):
                        self.theme[size + slot] = font.get("typeface")

    def read_lists(self, root):
        for number in root.iterchildren(qn("w:num")):
            kind = value(number, "abstractNumId")
            levels = root.xpath(f"./w:abstractNum[@w:abstractNumId='{kind}']")[-1:]
            for level in [*(levels[0].iterchildren(qn("w:lvl")) if levels else []), *number.xpath("./w:lvlOverride/w:lvl")]:
                indent = self.paragraph(level.find(qn("w:pPr")))
                key = (number.get(qn("w:numId")), level.get(qn("w:ilvl")))
                self.lists[key] = {name: indent[name] for name in ("left", "right", "first") if name in indent}

    def text(self, element):
        style, copy = with_api("rPr", element)
        font, found = style.font, {}
        for key in SWITCHES:
            found[key] = getattr(font, key)
        found.update(cs_bold=font.cs_bold, cs_italic=font.cs_italic, rtl=font.rtl, cs=font.complex_script)
        fonts = copy.find(qn("w:rFonts"))
        for slot, theme in (("ascii", "asciiTheme"), ("hAnsi", "hAnsiTheme"), ("eastAsia", "eastAsiaTheme"), ("cs_font", "cstheme")):
            if fonts is not None:
                named = fonts.get(qn(f"w:{theme}"))
                found[slot] = self.theme.get(named, f"{named} (theme)") if named else fonts.get(qn(f"w:{slot.removesuffix('_font')}"))
        found["size"] = font.size and f"{decimal(font.size.pt)} pt"
        found["cs_size"] = value(copy, "szCs") and points(value(copy, "szCs"), 2)
        found["underline"] = None if copy.find(qn("w:u")) is None else value(copy, "u") or "single"
        found["color"] = value(copy, "color") and (value(copy, "color").upper() if value(copy, "color") != "auto" else "000000")
        if value(copy, "highlight"):
            found["highlight"] = "none" if value(copy, "highlight") == "none" else WD_COLOR_INDEX.to_xml(font.highlight_color)
        found["shade"] = shade(copy.find(qn("w:shd")))
        found["script"] = value(copy, "vertAlign")
        found["spacing"] = value(copy, "spacing") and points(value(copy, "spacing"), 20)
        found["position"] = value(copy, "position") and points(value(copy, "position"), 2)
        found["scale"] = value(copy, "w") and value(copy, "w").rstrip("%")
        return {key: item for key, item in found.items() if item is not None}

    def paragraph(self, element):
        style, copy = with_api("pPr", element)
        layout, found = style.paragraph_format, {}
        align = value(copy, "jc")
        found["align"] = {"start": "left", "end": "right", "both": "justify"}.get(align, align)
        spacing, indent = copy.find(qn("w:spacing")), copy.find(qn("w:ind"))
        if spacing is not None:
            for side in ("before", "after"):
                size = getattr(layout, f"space_{side}")
                automatic = spacing.get(qn(f"w:{side}Autospacing"), "0") not in OFF
                found[side] = "auto" if automatic else None if size is None else f"{decimal(size.pt)} pt"
            if spacing.get(qn("w:line")) is not None:
                rule = {"exact": "exactly ", "atLeast": "at least "}.get(spacing.get(qn("w:lineRule")), "")
                found["line"] = f"line {rule}{points(spacing.get(qn('w:line')), 20) if rule else self.lines(spacing.get(qn('w:line')))}"
        if indent is not None:
            for side, other in (("left", "start"), ("right", "end")):
                size = indent.get(qn(f"w:{side}"), indent.get(qn(f"w:{other}")))
                found[side] = None if size is None else points(size, 20)
            hanging, first = indent.get(qn("w:hanging"), "0"), indent.get(qn("w:firstLine"))
            if hanging != "0":
                found["first"] = f"hanging {points(hanging, 20)}"
            elif first is not None or indent.get(qn("w:hanging")) is not None:
                found["first"] = f"first line {points(first or '0', 20)}"
        found.update(next=layout.keep_with_next, together=layout.keep_together, page=layout.page_break_before, widow=layout.widow_control)
        found.update(bidi=switch(copy, "bidi"), close=switch(copy, "contextualSpacing"))
        if copy.find(qn("w:pBdr")) is not None:
            found["borders"] = ", ".join(text for text in borders(copy.find(qn("w:pBdr"))) if not text.endswith(" none")) or "no border"
        found["fill"] = shade(copy.find(qn("w:shd")))
        level = value(copy, "outlineLvl")
        found["outlineLvl"] = None if level is None else "none" if int(level) > 8 else str(int(level) + 1)
        if copy.find(qn("w:tabs")) is not None:
            found["tabs"] = {points(tab.get(qn("w:pos")), 20): tab.get(qn("w:val")) for tab in copy.iterfind(f"{qn('w:tabs')}/{qn('w:tab')}")}
        return {key: item for key, item in found.items() if item is not None}

    @staticmethod
    def lines(number):
        return number if number.startswith("-") else decimal(int(number) / 240)

    def family(self, name):
        found = []
        while name in self.by_id and len(found) < 20:
            found.append(self.by_id[name])
            name = value(found[-1], "basedOn")
        return found[::-1]

    def name(self, name):
        return (value(self.by_id[name], "name") or name) if name in self.by_id else None

    def inherited(self, name, table=None):
        """What a paragraph has before its own formats."""
        key = (name, table)
        if key in self.known:
            return self.known[key]
        text = {"ascii": "Times New Roman", "hAnsi": "Times New Roman", "eastAsia": "Times New Roman", "cs_font": "Times New Roman"}
        text.update(size="10 pt", cs_size="10 pt")
        paragraph = {"widow": True}
        for found, kind, read in ((text, "rPr", self.text), (paragraph, "pPr", self.paragraph)):
            for element in self.root.xpath(f"./w:docDefaults/w:{kind}Default/w:{kind}"):
                add(found, read(element))
        for style in self.family(table) + self.family(name):
            add(text, self.text(style.find(qn("w:rPr"))))
            number = self.list_of(style.find(qn("w:pPr")))
            add(paragraph, self.lists.get(number, {}))
            add(paragraph, self.paragraph(style.find(qn("w:pPr"))))
        self.known[key] = text, paragraph
        return text, paragraph

    def list_of(self, properties):
        number = None if properties is None else properties.find(qn("w:numPr"))
        return None if number is None else (value(number, "numId"), value(number, "ilvl") or "0")

    def parts_of_table(self, table):
        """What the style of a table says only for some of its cells."""
        found = set()
        for style in self.family(table):
            for part in style.iterchildren(qn("w:tblStylePr")):
                found |= set(self.text(part.find(qn("w:rPr")))) | set(self.paragraph(part.find(qn("w:pPr"))))
        return found


def add(found, more):
    tabs = {**found.get("tabs", {}), **more.get("tabs", {})}
    found.update(more)
    if tabs:
        found["tabs"] = {at: kind for at, kind in tabs.items() if kind != "clear"}


def show_paragraph(found):
    align = found.get("align", "left")
    if found.get("bidi"):
        align = {"left": "right", "right": "left"}.get(align, align)
    tabs = defaultdict(list)
    for at, kind in found.get("tabs", {}).items():
        tabs[kind].append(at)
    no = lambda key, text, absent="not ": text if found.get(key) else f"{absent}{text}"
    return {
        "align": f"align {align}",
        "bidi": "right to left" if found.get("bidi") else "left to right",
        "left": f"indent left {found.get('left', '0 pt')}",
        "right": f"indent right {found.get('right', '0 pt')}",
        "first": found.get("first", "first line 0 pt"),
        "before": f"space before {found.get('before', '0 pt')}",
        "after": f"space after {found.get('after', '0 pt')}",
        "line": found.get("line", "line 1"),
        "close": ("no " if found.get("close") else "") + "space between paragraphs of this style",
        "borders": found.get("borders", "no border"),
        "fill": f"fill {found['fill']}" if found.get("fill", "none") != "none" else "no fill",
        "tabs": ", ".join(f"{'' if kind == 'left' else f'{kind} '}tab at {', '.join(places)}" for kind, places in tabs.items()) or "no tabs",
        "outlineLvl": f"outline level {found['outlineLvl']}" if found.get("outlineLvl", "none") != "none" else "no outline level",
        "next": no("next", "keep with next"),
        "together": no("together", "keep lines together"),
        "page": no("page", "page break before", "no "),
        "widow": no("widow", "widow control"),
    }


def show_letter(found, letter, complex_script):
    has = lambda key: found.get({"bold": "cs_bold", "italic": "cs_italic"}.get(key, key) if complex_script else key)
    slot = "cs_font" if complex_script else "ascii" if letter < "\x80" else "hAnsi"
    shown = {key: name if has(key) else f"not {name}" for key, name in SWITCHES.items()}
    shown.update(
        font=f"font {found[slot]}",
        eastAsia=f"eastAsia font {found['eastAsia']}",
        size=found["cs_size" if complex_script else "size"],
        underline=f"underline {found['underline']}" if found.get("underline", "none") != "none" else "not underlined",
        script=found["script"] if found.get("script", "baseline") != "baseline" else "not superscript or subscript",
        color=f"color {found.get('color', '000000')}",
        highlight=f"highlight {found['highlight']}" if found.get("highlight", "none") != "none" else "no highlight",
        shade=f"fill {found['shade']}" if found.get("shade", "none") != "none" else "no fill",
        spacing=f"letter spacing {found.get('spacing', '0 pt')}",
        position=f"raised {found.get('position', '0 pt')}",
        scale=f"width {found.get('scale', '100')}%",
    )
    return shown



def needs(key, letter, complex_script):
    """What a kind of format depends on."""
    if key == "font":
        return ("cs_font",) if complex_script else ("ascii",) if letter < "\x80" else ("hAnsi",)
    if complex_script and key in ("bold", "italic", "size"):
        return (f"cs_{key}",)
    return (key,)


def is_any(letter):
    """Signs and emojis, which take the font from what is before them."""
    return letter.isspace() or 0x2000 <= ord(letter) < 0x2C00 or 0x1F000 <= ord(letter) < 0x1FC00 or 0xFE00 <= ord(letter) < 0xFE10


def is_asian(letter):
    ranges = ((0x1100, 0x11FF), (0x2E80, 0xA4CF), (0xAC00, 0xD7FF), (0xF900, 0xFAFF), (0xFF00, 0xFFEF), (0x20000, 0x3FFFF))
    return any(low <= ord(letter) <= high for low, high in ranges)


def is_seen(letter):
    return not letter.isspace() and letter != "\ufeff" and not unicodedata.category(letter).startswith("P")


class Formats:
    def __init__(self, document):
        self.styles = Styles(document)
        self.pages, self.paragraphs, self.first = [], [], None

    def read(self, root):
        self.blocks(root, None, None)
        self.paragraphs.append(None)

    def children(self, element):
        for item in element.iterchildren("*"):
            if item.tag in SKIP or item.tag.startswith(MATH):
                continue
            if item.tag == f"{MC}AlternateContent":
                choice = next(iter([*item.iterchildren(f"{MC}Choice"), *item.iterchildren(f"{MC}Fallback")]), None)
                if choice is not None:
                    yield from self.children(choice)
            else:
                yield item

    def blocks(self, element, table, cell):
        for item in self.children(element):
            self.block(item, table, cell)
        self.page(element.find(qn("w:sectPr")))

    def block(self, item, table, cell):
        if item.tag == qn("w:p"):
            self.paragraph(item, table, cell)
        elif item.tag == qn("w:tbl"):
            self.blocks(item, value(item.find(qn("w:tblPr")), "tblStyle") or "", None)
        elif item.tag == qn("w:tc"):
            self.blocks(item, table, shade(item.find(f"{qn('w:tcPr')}/{qn('w:shd')}")))
        else:
            self.blocks(item, table, cell)

    def paragraph(self, element, table, cell):
        styles, properties = self.styles, element.find(qn("w:pPr"))
        name = value(properties, "pStyle")
        name = name if name in styles.by_id else styles.normal
        shown_name = styles.name(name) or "Normal"
        self.letters, self.boxes, self.fields = [], [], []
        self.inline(element, None)
        self.first = self.first or "".join(letter for letter, _ in self.letters).strip()
        if not WRITTEN_BY_WORD.fullmatch(shown_name):
            text, base = styles.inherited(name, table)
            base = {**base, **styles.lists.get(styles.list_of(properties), {})}
            direct, whole = styles.paragraph(properties), dict(base)
            add(whole, direct)
            varies = styles.parts_of_table(table)
            before, after = show_paragraph(base), show_paragraph(whole)
            own = {}
            for key in before:
                if key in direct and (before[key] != after[key] or key in varies):
                    own[key] = after[key]
            if table in styles.by_id and styles.name(table).lower() not in ("normal table", "table grid"):
                own["table"] = f"table style {styles.name(table)}"
            if cell and cell != "none":
                own["cell"] = f"cell fill {cell}"
            if name != styles.normal:
                own["style"] = f"style {shown_name}"
            before["style"] = f"style {shown_name}"
            heading = any(re.fullmatch("heading [1-9]", value(style, "name") or "", re.I) for style in styles.family(name))
            ignored = {"style"} if heading or shown_name.lower() in OWN_SIGN or shown_name.lower().startswith("annotation ") else set()
            group = shown_name + (" (tables)" if table is not None else "")
            self.paragraphs.append((group, own, before, ignored, self.read_letters(text, varies)))
            if not any(is_seen(letter) for letter, _ in self.letters):
                self.paragraphs.pop()
        for box in self.boxes[:]:
            self.block(box, None, None)
        self.page(None if properties is None else properties.find(qn("w:sectPr")))

    def inline(self, element, properties):
        letters, boxes, fields = self.letters, self.boxes, self.fields
        for item in self.children(element):
            kind = local(item.tag) if item.tag.startswith(qn("w:p")[:-1]) else ""
            text = {"tab": " ", "br": " ", "cr": " ", "noBreakHyphen": "\u2011"}.get(kind)
            text = "".join(item.xpath("text()")) if kind == "t" else text
            if kind in ("p", "tbl"):
                boxes.append(item)
            elif text is not None:
                counted = next((field for field in fields if re.match(r"\s*(page|numpages|sectionpages)\b", field[0], re.I)), None)
                if counted:
                    text, counted[1] = "" if counted[1] else "[number]", True
                letters.extend((letter, properties) for letter in text)
            elif kind == "fldChar":
                if item.get(qn("w:fldCharType")) == "begin":
                    fields.append(["", False])
                elif item.get(qn("w:fldCharType")) == "end" and fields:
                    fields.pop()
            elif kind == "fldSimple":
                fields.append([item.get(qn("w:instr"), ""), False])
                self.inline(item, properties)
                fields.pop()
            else:
                if kind == "r" and fields:
                    fields[-1][0] += "".join(item.xpath("./w:instrText/text()"))
                self.inline(item, item.find(qn("w:rPr")) if kind == "r" else properties)

    def read_letters(self, base, varies):
        """For each letter, its own formats, what its style says and the kinds that do not matter for it."""
        styles, found, known, asian_before = self.styles, [], {}, None
        previous = None
        for letter, properties in self.letters:
            if id(properties) not in known:
                name = value(properties, "rStyle")
                named = {}
                for style in styles.family(name):
                    named.update(styles.text(style.find(qn("w:rPr"))))
                inherited = {**base, **named}
                for key in [*SWITCHES, "cs_bold", "cs_italic"]:
                    if key != "double_strike" and named.get(key):
                        inherited[key] = not base.get(key)
                known[id(properties)] = name, named, inherited, styles.text(properties)
            name, named, inherited, direct = known[id(properties)]
            whole = {**inherited, **direct}
            complex_script = whole.get("rtl") or whole.get("cs")
            # Each part of the text starts again.
            if previous is not properties:
                asian_before = None
            previous = properties
            asian = asian_before if is_any(letter) else is_asian(letter)
            asian_before = asian
            shape = letter if not is_any(letter) else "a"
            before, after = show_letter(inherited, shape, complex_script), show_letter(whole, shape, complex_script)
            own, says = {}, {}
            for key in before:
                need = needs(key, shape, complex_script)
                if any(item in direct and (before[key] != after[key] or item in varies) for item in need):
                    own[key] = after[key]
                if not any(item in named for item in need):
                    says[key] = before[key]
            label = styles.name(name)
            if label and label.lower() not in OWN_SIGN and not label.lower().startswith("annotation "):
                own["character"] = f"style {label}"
            ignored = {"eastAsia"} if complex_script or asian is False else {"font"} if asian else {"font", "eastAsia"}
            found.append((letter, own, says, ignored))
        return found

    def page(self, section):
        if section is None:
            return
        text, first = page_text(section), self.first
        self.first = None
        if text and (not self.pages or self.pages[-1][0] != text):
            self.pages.append((text, f"Page from {quote(first)}: {text}" if self.pages and first else f"Page: {text}"))

    def lines(self):
        yield from (line for _, line in self.pages)
        usual = self.usual()
        for group in sorted(usual, key=lambda name: name.encode("utf-16-be")):
            if usual[group]:
                yield f"Most text{group and f' in {group}'}: {', '.join(usual[group][key] for key in ORDER if key in usual[group])}"

        def shown(key, own, says, usual_value):
            return None if own.get(key) == usual_value else own.get(key) or says.get(key)

        # Where each value starts and ends, as (paragraph, first letter), with None for whole paragraphs.
        parts = []
        for key in ORDER:
            whole = []
            for index, paragraph in enumerate(self.paragraphs):
                if paragraph is None:
                    whole.append((index, None, True))
                    continue
                group, own, says, ignored, letters = paragraph
                common = usual["" if key == "style" else group].get(key)
                if key in OF_PARAGRAPH:
                    if key not in ignored:
                        whole.append((index, shown(key, own, says, common), False))
                    continue
                values = [(at, shown(key, item[1], item[2], common)) for at, item in enumerate(letters) if is_seen(item[0]) and key not in item[3]]
                if len({text for _, text in values}) == 1:
                    whole.append((index, values[0][1], False))
                elif values:
                    whole.append((index, None, True))
                    start = 0
                    for at in range(1, len(values) + 1):
                        if at == len(values) or values[at][1] != values[start][1]:
                            if values[start][1]:
                                parts.append((index, index, (values[start][0], values[at - 1][0]), key, values[start][1]))
                            start = at
            open_part = None
            for index, text, _ in [*whole, (None, None, True)]:
                if open_part and open_part[2] == text:
                    open_part[1] = index
                    continue
                if open_part:
                    parts.append((open_part[0], open_part[1], None, key, open_part[2]))
                open_part = [index, index, text] if text else None

        places = defaultdict(dict)
        for first, last, letters, key, text in parts:
            places[first, last, letters][key] = text
        rows = {}
        for (first, last, letters), values in sorted(places.items(), key=in_order):
            text = ", ".join(values[key] for key in ORDER if key in values)
            rows.setdefault((first, last, None) if letters is None else (first, None, text), (text, []))[1].append(letters)
        for (first, last, _), (text, words) in rows.items():
            whole = "".join(item[0] for item in self.paragraphs[first][4])
            if last is not None:
                other = "" if last == first else f" to {quote(''.join(item[0] for item in self.paragraphs[last][4]))}"
                yield f"{quote(whole)}{other}: {text}"
                continue
            quotes = [whole[start : end + 1] for start, end in words]
            is_first = not any(is_seen(letter) for letter in whole[: words[0][0]])
            is_clear = len(quotes) == 1 and (is_first or len(quotes[0].encode("utf-16-le")) // 2 >= 15)
            yield f"{', '.join(map(quote, quotes))}{'' if is_clear else f' in {quote(whole)}'}: {text}"

    def usual(self):
        """What more than half of the paragraphs or letters of a style have."""
        sizes, totals, counts = Counter(), Counter(), Counter()
        for paragraph in filter(None, self.paragraphs):
            group, own, _, ignored, letters = paragraph
            sizes.update([group, ""])
            for key in OF_PARAGRAPH:
                if key not in ignored:
                    totals["" if key == "style" else group, key] += 1
                    counts["" if key == "style" else group, key, own.get(key)] += 1
            for piece in self.pieces(letters):
                size = sum(len(letter.encode("utf-16-le")) // 2 for letter, *_ in piece)
                for key in ORDER[len(OF_PARAGRAPH) :]:
                    if key not in piece[0][3]:
                        totals[group, key] += size
                        counts[group, key, piece[0][1].get(key)] += size
        found = {group: {} for group in sizes}
        for (group, key, text), count in counts.items():
            if text and count * 2 > totals[group, key] and sizes[group] >= ENOUGH:
                found[group][key] = text
        return found

    def pieces(self, letters):
        """The text cut where its formats change. The pieces with only spaces and commas do not count."""
        piece = []
        for item in [*letters, None]:
            if piece and (item is None or item[1:] != piece[0][1:]):
                if any(is_seen(letter) for letter, *_ in piece):
                    yield piece
                piece = []
            piece.append(item)


def in_order(item):
    (first, last, letters), _ = item
    start, end = letters or (-1, 0)
    return first, start, -last, -end


def quote(text):
    text = re.sub(r"\s+", " ", text).strip()
    units = text.encode("utf-16-le")
    if len(units) <= 80:
        return f'"{text}"'
    start = units[:80].decode("utf-16-le", "ignore")
    words = start.rpartition(" ")[0]
    return f'"{(words if len(words.encode("utf-16-le")) > 40 else start).rstrip()}…"'


def centimeters(twips):
    return float(decimal(round(float(twips) / 20 * (2.54 / 72), 2)))


def page_text(section):
    get = lambda name, key: (section.xpath(f"./w:{name}/@w:{key}") or [None])[0]
    show = lambda number: f"{number:.2f}".rstrip("0").rstrip(".")
    texts = []
    if get("pgSz", "w") and get("pgSz", "h"):
        size = [centimeters(get("pgSz", side)) for side in "wh"]
        name = f"{show(size[0])} × {show(size[1])} cm"
        for paper, label in PAPERS.items():
            for sides, turned in ((paper, ""), (paper[::-1], " landscape")):
                if all(abs(a - b) < 0.05 for a, b in zip(size, sides)):
                    name = label + turned
        texts.append(name)
    if get("pgMar", "top"):
        margin = {side: show(centimeters(get("pgMar", side) or 0)) for side in ("top", "bottom", "left", "right", "gutter", "header", "footer")}
        sides = [margin[side] for side in ("top", "bottom", "left", "right")]
        texts.append(f"margins {sides[0]} cm" if len(set(sides)) == 1 else "margins " + ", ".join(f"{side} {margin[side]} cm" for side in list(margin)[:4]))
        texts += [f"{side} {margin[side]} cm" for side in ("gutter", "header", "footer") if side != "gutter" or margin[side] != "0"]
    if (get("cols", "num") or "1") != "1":
        texts.append(f"{get('cols', 'num')} columns")
    if get("pgNumType", "start"):
        texts.append(f"numbers from {get('pgNumType', 'start')}")
    if switch(section, "titlePg"):
        texts.append("different first page")
    if section.find(qn("w:pgBorders")) is not None:
        texts += [text for text in borders(section.find(qn("w:pgBorders"))) if not text.endswith(" none")]
    return ", ".join(texts)
