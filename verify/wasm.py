"""Compares with wasm-objdump, from https://github.com/WebAssembly/wabt, which has to be in the PATH."""

import hashlib
import re
import subprocess
import tempfile

import common

SECTIONS = {
    "Type": "types", "Import": "imports", "Function": "functions", "Table": "tables", "Memory": "memories",
    "Global": "globals", "Export": "exports", "Start": "start", "Elem": "elements", "Code": "code", "Data": "data",
    "DataCount": "data count", "Tag": "tags",
}
COUNTED = {"Table": "Tables", "Global": "Globals", "Elem": "Elements", "Data": "Data blocks", "Tag": "Tags"}
KINDS = {"func": "function"}


def run(option, path):
    with tempfile.TemporaryFile() as output:
        if subprocess.run(["wasm-objdump", option, path], stdout=output, stderr=subprocess.PIPE).returncode:
            raise ValueError("wasm-objdump cannot read it")
        output.seek(0)
        return output.read().decode()


def reference(path):
    with open(path, "rb") as file:
        content = file.read()
    sections, counts = [], {}
    pattern = r'^ *(\w+) start=0x(\w+) end=0x(\w+) \(size=0x\w+\)(?: count: (\d+))?(?: start: \d+)?(?: "(.*)")?$'
    for kind, start, end, count, name in re.findall(pattern, run("-h", path), re.M):
        data = content[int(start, 16) : int(end, 16)]
        counts[kind] = count
        if kind == "Custom":
            # Without its name, which is its length and the text. All the names here are short.
            data = data[1 + len(name.encode()) :]
        label = f"custom {name}" if kind == "Custom" else SECTIONS[kind]
        sections.append(f"{label} {len(data)} bytes {hashlib.sha256(data).hexdigest()[:16]}")

    details = run("-x", path)
    types = {int(i): show_type(text) for i, text in re.findall(r"^ - type\[(\d+)\] (.*)$", details, re.M)}
    signatures = {int(i): types[int(sig)] for i, sig in re.findall(r"^ - func\[(\d+)\] sig=(\d+)", details, re.M)}
    memories = {i: limits(text) for i, text in re.findall(r"^ - memory\[(\d+)\] pages: (.*?)(?: <- .*)?$", details, re.M)}
    lines = ["== Module"]
    lines += [f"Memory: {text}" for text in memories.values()]
    lines += [f"{label}: {counts[kind]}" for kind, label in COUNTED.items() if kind in counts]
    names = dict(re.findall(r"^ - func\[(\d+)\] size=\d+ <(.*)>$", details, re.M))
    if start := re.search(r"^ - start function: (\d+)", details, re.M):
        lines.append(f"Runs at the start: {names.get(start[1], '(no name)')}")
    lines += producers(content)

    imports = []
    for kind, _, rest, name in re.findall(r"^ - (\w+)\[(\d+)\] (.*?) ?<- (.*)$", details, re.M):
        if kind == "func":
            text = f"function {types[int(re.match(r'sig=(\d+)', rest)[1])]}"
        elif kind == "memory":
            text = f"memory {limits(rest.removeprefix('pages: '))}"
        elif kind == "table":
            type, size = re.match(r"type=(\w+) (.*)", rest).groups()
            text = f"table of {type}, {limits(size, '')}"
        elif kind == "global":
            type, change = re.match(r"(\w+) mutable=(\d)", rest).groups()
            text = f"global {type}{', can change' * int(change)}"
        else:
            raise ValueError(f"cannot compare an imported {kind}")
        imports.append(f"{name}: {text}")
    lines += ["", "== Imports", *imports] if imports else []

    exports = []
    for kind, index, name in re.findall(r'^ - (\w+)\[(\d+)\](?: <.*>)? -> "(.*)"$', details, re.M):
        type = {"func": signatures.get(int(index)), "memory": memories.get(index)}.get(kind)
        exports.append(f"{name}: {KINDS.get(kind, kind)}{f' {type}' if type else ''}")
    lines += ["", "== Exports", *exports] if exports else []

    functions = [
        f"{name or '(no name)'} {signatures[int(index)]}: {size} bytes"
        for index, size, name in re.findall(r"^ - func\[(\d+)\] size=(\d+)(?: <(.*)>)?$", details, re.M)
    ]
    lines += ["", "== Functions", *functions] if functions else []
    return lines + ["", "== Sections", *sections]


def show_type(text):
    values, results = re.match(r"\((.*)\) -> (.*)$", text).groups()
    return f"({values}) -> {'()' if results == 'nil' else results}"


def limits(text, unit=" pages"):
    found = dict(re.findall(r"(\w+)=(\d+)", text))
    most = f" to {found['max']}" if "max" in found else " or more"
    flags = ", shared" * ("shared" in text) + ", 64 bits" * ("i64" in text)
    return f"{found['initial']}{most}{unit}{flags}"


def producers(content):
    """wasm-objdump does not show these. They are the length of each text and the text."""
    at = content.rfind(b"\x09producers")
    if at == -1:
        return []
    at += 10

    def text():
        nonlocal at
        size = content[at]
        at += 1 + size
        return content[at - size : at].decode()

    lines = []
    at += 1
    for _ in range(content[at - 1]):
        field = text()
        at += 1
        lines.append(f"Made with, {field}: " + ", ".join(f"{text()} {text()}".strip() for _ in range(content[at - 1])))
    return lines


if __name__ == "__main__":
    common.main(reference)
