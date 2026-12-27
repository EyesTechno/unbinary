"""The properties of old Office files with Apache POI, and their streams with olefile."""

import os
import re
import subprocess
from pathlib import Path

import olefile

from common import group_lines, part_line

TITLES = "Title Subject Author Manager Company Category Keywords Description".split()
SHOWN = re.compile(r"(\w+/)?(WordDocument|[01]Table|Workbook|Book|PowerPoint Document)")
SAVED = re.compile(
    r"\x05(Document)?SummaryInformation|\x01(CompObj|Ole)|MsoDataStore/.*|Current User|User Names|Revision Log"
    r"|.*/(__SRP_\w+|_VBA_PROJECT)"
)


def poi(path, program="OldOffice.java"):
    """What a program in this folder prints. The folder in POI has the .jar files."""
    jars = ":".join(str(jar) for jar in Path(os.environ["POI"]).glob("*.jar"))
    run = subprocess.run(["java", "-cp", jars, Path(__file__).parent / program, path], capture_output=True)
    if run.returncode:
        raise ValueError("POI: " + run.stderr.decode().strip().split("\n")[0])
    undo = lambda text: re.sub(r"\\(.)", lambda match: {"n": "\n", "r": "\r", "t": "\t"}.get(match[1], match[1]), text)
    # POI writes its own warnings among the lines.
    return [tuple(map(undo, line.split("\t"))) for line in run.stdout.decode().split("\n") if line.count("\t") == 2]


def properties(lines):
    clean = lambda text: re.sub(r"\s*[\r\n]\s*", "<br>", text.split("\0")[0].strip())
    known = {place: clean(text) for kind, place, text in lines if kind == "property"}
    if "failed" in known:
        raise ValueError(known["failed"])
    found = [f"{title}: {known[title]}" for title in TITLES if known.get(title)]
    found += [f"{clean(place)} (custom): {re.sub(r'^(-?[0-9]+)[.]0$', r'\1', clean(text))}" for kind, place, text in lines if kind == "custom" and clean(text)]
    if found:
        yield from ["", "== Properties", *found]


def parts(path):
    with olefile.OleFileIO(path) as file:
        names = sorted(("/".join(name) for name in file.listdir()), key=lambda name: name.encode("utf-16-be"))
        yield from ["", "== Parts"]
        groups = {"macros": [], "text and formats": [], "settings and properties": []}
        for name in names:
            content = file.openstream(name).read()
            if SHOWN.fullmatch(name):
                groups["text and formats"].append((name, content))
            elif SAVED.fullmatch(name):
                groups["settings and properties"].append((name, content))
            elif name.startswith(("Macros/", "_VBA_PROJECT_CUR/")):
                groups["macros"].append((name, content))
            else:
                yield part_line(name, content)
        yield from group_lines(groups)
