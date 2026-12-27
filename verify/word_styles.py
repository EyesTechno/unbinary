"""The styles of a Word file. The values that python-docx knows come from its functions, not from the XML."""

import re
from copy import deepcopy

from docx.oxml.ns import qn
from docx.oxml.parser import OxmlElement
from docx.styles.style import ParagraphStyle
from lxml import etree

MENUS = """name aliases basedOn next link autoRedefine hidden uiPriority semiHidden unhideWhenUsed qFormat locked personal
personalCompose personalReply rsid""".split()
NAMES = {
    "b": ("bold", "bold"),
    "i": ("italic", "italic"),
    "bCs": ("cs_bold", "cs bold"),
    "iCs": ("cs_italic", "cs italic"),
    "caps": ("all_caps", "all caps"),
    "smallCaps": ("small_caps", "small caps"),
    "strike": ("strike", "strikethrough"),
    "dstrike": ("double_strike", "double strikethrough"),
    "vanish": ("hidden", "hidden"),
    "keepLines": ("keep_together", "keep lines together"),
    "keepNext": ("keep_with_next", "keep with next"),
    "pageBreakBefore": ("page_break_before", "page break before"),
    "widowControl": ("widow_control", "widow control"),
}
SIDES = {"start": "left", "end": "right"}
USES = [qn(tag) for tag in ("w:pStyle", "w:rStyle", "w:tblStyle")]
# What is so if nothing says it.
ON = "adjustRightInd autoSpaceDE autoSpaceDN kinsoku overflowPunct snapToGrid widowControl wordWrap".split()
OFF = """b bCs bidi caps contextualSpacing dstrike emboss i iCs imprint keepLines keepNext mirrorIndents outline pageBreakBefore
shadow smallCaps strike suppressAutoHyphens suppressLineNumbers suppressOverlap topLinePunct vanish""".split()
DEFAULTS = {
    **dict.fromkeys(ON, True),
    **dict.fromkeys(OFF, False),
    **dict.fromkeys(("kern", "position", "spacing", "tblInd", "ind left", "ind right", "ind first"), "0"),
    **dict.fromkeys(("spacing before", "spacing after"), "0"),
    **{"color": "auto", "highlight": "none", "jc": "left", "outlineLvl": "9", "sz": "20", "szCs": "20", "u": "none"},
    **{"spacing line": "240 auto", "vertAlign": "baseline", "w": "100"},
}


def local(name):
    return name.split("}")[-1]


def parts(element):
    return [item for item in element.iterchildren("*") if local(item.tag) not in MENUS]


def decimal(value):
    return f"{value:.3f}".rstrip("0").rstrip(".") if value else "0"


def used_styles(root, parts):
    """The styles of these parts, the ones that they are based on, and the ones of what has no style of its own."""
    used = {item.get(qn("w:val")) for part in parts for item in part.iter(*USES)}
    styles = {style.get(qn("w:styleId")): style for style in root.style_lst}
    for name, style in styles.items():
        if style.get(qn("w:type")) == "numbering" or style.get(qn("w:default")) in ("1", "true"):
            used.add(name)
    waiting = list(used)
    while waiting:
        style = styles.get(waiting.pop())
        base = style.basedOn_val if style is not None else None
        if base and base not in used:
            used.add(base)
            waiting.append(base)
    return used


def style_lines(styles, parts):
    root = styles.element
    used = used_styles(root, parts)
    named = {item.get(qn("w:val")) for part in parts for item in part.iter(*USES)}
    defaults = root.find(qn("w:docDefaults"))
    lines = []
    for element in root.style_lst:
        if element.get(qn("w:styleId")) not in used:
            continue
        base = element.basedOn_val
        parent = next((item for item in root.style_lst if item.get(qn("w:styleId")) == base), None)
        based = f", based on {base if parent is None else style_name(parent.name_val or base)}" if base else ""
        kind = element.get(qn("w:type"), "paragraph")
        label = f"{style_name(element.name_val or element.get(qn('w:styleId')))} ({kind}{based})"
        own = without_repeated(element, root, used)
        found = Properties(own).all(own)
        if found or kind in ("paragraph", "table") or element.get(qn("w:styleId")) in named:
            lines.append(finish(label, found))
    lines.sort(key=lambda line: line.encode("utf-16-be"))
    if defaults is not None:
        lines.insert(0, finish("Defaults", [text for item in defaults for text in Properties(item).all(item)]))
    return lines


def style_name(name):
    lowercase = r"heading [1-9]|toc [1-9]|index [1-9]|header|footer|caption|(foot|end)note (text|reference)"
    return name.lower() if re.fullmatch(lowercase, name, re.IGNORECASE) else name


def facts(element, group):
    """What the pPr, rPr or tblPr of a style says, as { fact: (value, the attributes or the element that say it) }."""
    found = {}
    properties = element.find(f".//{qn(group)}") if local(element.tag) == "docDefaults" else element.find(qn(group))
    for item in [] if properties is None else properties:
        kind = local(item.tag)
        values = {{"start": "left", "end": "right"}.get(local(key), local(key)): (value, [key]) for key, value in item.attrib.items()}
        if kind == "lang" or kind == "spacing" and group == "w:pPr":
            if "line" in values:
                rule = values.pop("lineRule", ("auto", []))[0]
                values["line"] = (f"{values['line'][0]} {rule}", [qn("w:line"), qn("w:lineRule")])
        elif kind == "ind":
            hanging, first = (values.pop(key, (None,))[0] for key in ("hanging", "firstLine"))
            names = [qn("w:hanging"), qn("w:firstLine")]
            if hanging and int(hanging):
                values["first"] = (f"-{hanging}", names)
            elif hanging or first:
                values["first"] = (first or hanging, names)
        elif kind == "rFonts":
            values = {}
            for slot in ("ascii", "hAnsi", "eastAsia", "cs"):
                names = [qn(f"w:{slot}"), qn("w:cstheme" if slot == "cs" else f"w:{slot}Theme")]
                font, theme = (item.get(name) for name in names)
                if font is not None or theme is not None:
                    values[slot] = (theme and f"theme {theme}" or font, names)
        else:
            found[kind] = (one_value(item, kind), item)
            continue
        found.update({f"{kind} {key}": (value, item, names) for key, (value, names) in values.items()})
    return found


def one_value(item, kind):
    value = item.get(qn("w:val"))
    if kind in ON or kind in OFF:
        return value not in ("0", "false", "off")
    if kind == "jc":
        return {"start": "left", "end": "right"}.get(value, value)
    if kind == "tblInd":
        return item.get(qn("w:w"))
    if len(item) == 0 and list(item.attrib) == [qn("w:val")]:
        return value
    copy = re.sub(r' xmlns:\w+="[^"]*"', "", etree.tostring(item, with_tail=False).decode())
    return re.sub(r"\bw:start\b", "w:left", re.sub(r"\bw:end\b", "w:right", copy))


def without_repeated(style, root, used):
    """A copy without what the styles that it is based on say too, or what is so if none says it."""
    kind = style.get(qn("w:type"), "paragraph")
    groups = {"paragraph": ("w:pPr", "w:rPr"), "table": ("w:tblPr",)}.get(kind, ())
    by_id = {item.get(qn("w:styleId")): item for item in root.style_lst}
    family, item = [], style
    while item is not None and item not in family:
        family.append(item)
        item = by_id.get(item.basedOn_val)
    in_list = any(item.xpath("./w:pPr/w:numPr") for item in family)
    copy = deepcopy(style)
    family = family[1:] + [item for item in [root.find(qn("w:docDefaults"))] if item is not None]
    in_tables = set()
    for table in root.style_lst:
        if table.get(qn("w:type")) == "table" and table.get(qn("w:styleId")) in used:
            for part in (table, *table.findall(qn("w:tblStylePr"))):
                in_tables |= {(group, name) for group in ("w:pPr", "w:rPr") for name in facts(part, group)}
    in_tables = {name for _, name in in_tables}
    tabs = {tab.get(qn("w:pos")) for item in family for tab in item.iter(qn("w:tab"))}
    for tab in copy.xpath("./w:pPr/w:tabs/w:tab[@w:val='clear']") if kind == "paragraph" and "tabs" not in in_tables else []:
        if tab.get(qn("w:pos")) not in tabs:
            tab.getparent().remove(tab)
    for empty in copy.xpath("./w:pPr/w:tabs[not(w:tab)]"):
        empty.getparent().remove(empty)
    for group in groups:
        before = [facts(item, group) for item in family]
        for name, (value, item, *attributes) in facts(copy, group).items():
            inherited = next((other[name][0] for other in before if name in other), DEFAULTS.get(name))
            if value != inherited or name in in_tables or (in_list and name.startswith("ind ")):
                continue
            for attribute in attributes[0] if attributes else []:
                item.attrib.pop(attribute, None)
            if not attributes or not item.attrib:
                item.getparent().remove(item)
    return copy


def finish(label, found):
    return f"{label}: {', '.join(found)}" if found else label


class Properties:
    def __init__(self, owner):
        """`owner` has the rPr and pPr, such as a style. A copy, because python-docx can add some."""
        self.style = OxmlElement("w:style")
        for tag in ("w:pPr", "w:rPr"):
            if (found := owner.find(qn(tag))) is not None:
                self.style.append(deepcopy(found))
        self.api = ParagraphStyle(self.style)

    def all(self, element):
        return [text for item in parts(element) for text in self.one(item, element)]

    def one(self, item, parent):
        kind, get = local(item.tag), lambda key: item.get(qn(f"w:{key}"))
        font, paragraph = self.api.font, self.api.paragraph_format
        if kind in ("rPr", "pPr", "tblPr", "trPr", "tcPr"):
            return self.all(item)
        if kind == "tblStylePr":
            return [f"{get('type')} [{', '.join(Properties(item).all(item))}]"]
        if kind in NAMES:
            key, text = NAMES[kind]
            value = getattr(paragraph if local(parent.tag) == "pPr" else font, key)
            if kind.endswith("Cs"):
                other = parent.find(item.tag[:-2])
                if other is not None and other.get(qn("w:val")) == get("val"):
                    return []
            return [text if value else f"not {text}"]
        if kind == "contextualSpacing":
            on = get("val") not in ("0", "false", "off")
            return [("" if on else "not ") + "no space between paragraphs of this style"]
        if kind == "sz":
            return [f"{decimal(font.size.pt)} pt"]
        if kind == "szCs":
            other = parent.find(qn("w:sz"))
            same = other is not None and other.get(qn("w:val")) == get("val")
            return [] if same else [f"cs {decimal(int(get('val')) / 2)} pt"]
        if kind == "color":
            shown = str(font.color.rgb) if get("val") not in (None, "auto") else "auto"
            return [f"color {shown}{theme(item, 'theme', 'themeColor')}"]
        if kind == "shd":
            pattern = f" {get('val')} {color(get('color') or '')}".rstrip() if get("val") not in (None, "clear") else ""
            return [f"fill {color(get('fill') or 'auto')}{theme(item, 'themeFill', 'themeFill')}{pattern}"]
        if kind == "u":
            return ["not underlined" if get("val") == "none" else f"underline {get('val') or ''}".rstrip()]
        if kind == "jc":
            return [f"align {({'both': 'justify'} | SIDES).get(get('val'), get('val'))}"]
        if kind == "outlineLvl":
            return [f"outline level {int(get('val')) + 1}"]
        if kind == "numPr":
            number, level = (item.xpath(f"string(./w:{name}/@w:val)") for name in ("numId", "ilvl"))
            return [f"list {number} level {int(level or 0) + 1}"]
        if kind == "rFonts":
            return fonts(item, font)
        if kind == "spacing" and local(parent.tag) == "rPr":
            return [f"letter spacing {decimal(int(get('val')) / 20)} pt"]
        if kind in ("spacing", "ind"):
            return self.lengths(item, paragraph)
        if kind == "tabs":
            return [f"tab {tab.get(qn('w:val'))} at {decimal(int(tab.get(qn('w:pos'))) / 20)} pt" for tab in item]
        if kind in ("pBdr", "tblBorders", "tcBorders"):
            return borders(item)
        return [other_text(item)]

    def lengths(self, item, paragraph):
        found = []
        order = "before after line lineRule left start right end firstLine hanging".split()
        place = lambda pair: order.index(pair[0]) if pair[0] in order else len(order)
        for key, value in sorted(((local(key), value) for key, value in item.attrib.items()), key=place):
            if key in ("before", "after"):
                found.append(f"space {key} {decimal(getattr(paragraph, f'space_{key}').pt)} pt")
            elif key in ("left", "right", "start", "end"):
                side = {"start": "left", "end": "right"}.get(key, key)
                found.append(f"indent {side} {decimal(int(value) / 20)} pt")
            elif key == "firstLine":
                found.append(f"first line {decimal(int(value) / 20)} pt")
            elif key == "hanging":
                found.append(f"hanging {decimal(int(value) / 20)} pt")
            elif key == "line":
                spacing = paragraph.line_spacing
                rule = item.get(qn("w:lineRule"))
                label = {"exact": "exactly ", "atLeast": "at least "}.get(rule, "")
                found.append(f"line {label}{decimal(spacing.pt) + ' pt' if label else decimal(spacing)}")
            elif key != "lineRule":
                found.append(f"{key} {value}")
        return found


def theme(item, prefix, key):
    name = item.get(qn(f"w:{key}"))
    changes = [(kind, item.get(qn(f"w:{prefix}{kind.title()}"))) for kind in ("tint", "shade")]
    return f" (theme {name}{''.join(f' {kind} {value.upper()}' for kind, value in changes if value)})" if name else ""


def color(value):
    return value if value in ("auto", "none") else value.upper()


def fonts(item, font):
    named = {"ascii": font.name, "hAnsi": item.get(qn("w:hAnsi")), "eastAsia": item.get(qn("w:eastAsia")), "cs": item.get(qn("w:cs"))}
    for key in named:
        from_theme = item.get(qn("w:cstheme" if key == "cs" else f"w:{key}Theme"))
        named[key] = f"{from_theme} (theme)" if from_theme else named[key]
    first = next((name for name in named.values() if name is not None), None)
    shown = [f"{key} font {name}" for key, name in named.items() if name not in (None, first)]
    where = next((key for key, name in named.items() if name is not None), None)
    return [] if where is None else [f"font {first}" if where == "ascii" else f"{where} font {first}", *shown]


def borders(item):
    sides = {}
    for side in item:
        get = lambda key: side.get(qn(f"w:{key}"))
        space = f" space {get('space')} pt" if int(get("space") or 0) else ""
        size = decimal(int(get("sz") or 0) / 8)
        text = f"{get('val')} {size} pt {color(get('color') or 'auto')}{theme(side, 'theme', 'themeColor')}{space}"
        name = SIDES.get(local(side.tag), local(side.tag))
        sides.setdefault("none" if get("val") in ("nil", "none") else text, []).append(name)
    return [f"border {'+'.join(names)} {text}" for text, names in sides.items()]


def other_text(item):
    values = [(local(key), value) for key, value in item.attrib.items()]
    only = list(item.attrib) == [qn("w:val")]
    texts = [values[0][1]] if only else [f"{key}={value}" for key, value in values]
    if only and texts[0] in ("true", "on"):
        texts = []
    inside = ", ".join(other_text(child) for child in parts(item))
    return " ".join([SIDES.get(local(item.tag), local(item.tag)), *texts, *([f"[{inside}]"] if inside else [])])
