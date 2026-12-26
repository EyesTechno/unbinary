"""Compares with the tarfile and gzip modules of Python."""

import gzip
import hashlib
import io
import tarfile

import common


def reference(path):
    with open(path, "rb") as file:
        content = file.read()
    if content[:2] == b"\x1f\x8b":
        content = gzip.decompress(content)
    try:
        file = tarfile.open(fileobj=io.BytesIO(content), mode="r:")
    except tarfile.ReadError:
        if b"\0" not in content:
            try:
                return content.decode().replace("\r\n", "\n").removesuffix("\n").split("\n")
            except UnicodeDecodeError:
                pass
        return [f"Content: {short(content)}"]
    lines = ["== Files"]
    if comment := file.pax_headers.get("comment"):
        lines.append(f"Comment: {comment}")
    members = [(name(item.name), item) for item in file.getmembers()]
    for path, item in sorted(members, key=lambda pair: pair[0].encode("utf-16-be")):
        if item.isdir():
            path, what = path.rstrip("/"), "folder"
        elif item.issym() or item.islnk():
            what = f"{'link to' if item.issym() else 'same file as'} {name(item.linkname)}"
        elif item.ischr() or item.isblk() or item.isfifo():
            what = "pipe" if item.isfifo() else "character device" if item.ischr() else "block device"
        else:
            what = short(file.extractfile(item).read())
        lines.append(f"{path} {item.mode & 0o7777:03o} {what}")
    return lines


def name(text):
    return text.encode("utf-8", "surrogateescape").decode("utf-8", "replace")


def short(content):
    return f"{len(content)} bytes {hashlib.sha256(content).hexdigest()[:16]}"


if __name__ == "__main__":
    common.main(reference)
