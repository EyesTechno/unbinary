"""The equations of Office in one line, from the XML, because python-docx and python-pptx leave them out."""

import re
import unicodedata

MATH = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
SCRIPTS = {"sSup": [("^", "sup")], "sSub": [("_", "sub")], "sSubSup": [("_", "sub"), ("^", "sup")], "limLow": [("_", "lim")], "limUpp": [("^", "lim")]}
LISTS = {"eqArr": ("e", "; "), "m": ("mr", "; "), "mr": ("e", ", ")}
ONE = re.compile(r"(?:[^\W\d_]+|[\d.,]+|[^\w]|_|\([^()]*\)|\[[^\[\]]*\])?")


def group(text):
    return text if ONE.fullmatch(text) else f"({text})"


def equation(item, show):
    """The text of an element, with `show` for the ones inside, or None if it has no shape."""
    name = item.tag.removeprefix(MATH)
    if name == item.tag:
        return None
    part = lambda wanted, between="": between.join(equation(child, show) if wanted == "mr" else show(child) for child in item.findall(f"{MATH}{wanted}"))

    def setting(wanted, usual):
        found = item.find(f"{MATH}{name}Pr/{MATH}{wanted}")
        return usual if found is None else found.get(f"{MATH}val", "")

    limits = lambda: "".join(sign + group(text) for sign, text in (("_", part("sub")), ("^", part("sup"))) if text)
    if name == "f":
        line = "¦" if setting("type", "bar") == "noBar" else "/"
        return f"{group(part('num'))}{line}{group(part('den'))}"
    if name in SCRIPTS:
        base = part("e")
        return (base if name.startswith("lim") else group(base)) + "".join(sign + group(part(wanted)) for sign, wanted in SCRIPTS[name])
    if name == "sPre":
        return limits() + group(part("e"))
    if name == "rad":
        degree = part("deg")
        return f"√{f'[{degree}]' if degree else ''}({part('e')})"
    if name in ("acc", "bar"):
        text = part("e")
        sign = setting("chr", "\u0302") if name == "acc" else "\u0305" if setting("pos", "bot") == "top" else "\u0332"
        letters = [letter for letter in text if not unicodedata.category(letter).startswith("M")]
        return text if not text or not sign else text + sign if len(letters) == 1 else f"({text}){sign}"
    if name == "nary":
        return f"{setting('chr', '∫')}{limits()} {part('e')}"
    if name == "d":
        return setting("begChr", "(") + part("e", setting("sepChr", "|")) + setting("endChr", ")")
    if name == "func":
        return f"{part('fName')} {part('e')}"
    if name in LISTS:
        text = part(*LISTS[name])
        return f"[{text}]" if name == "m" else text
    return None
