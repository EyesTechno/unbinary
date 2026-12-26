"""Compares with odfpy: `pip install odfpy`."""

import common
from opendocument import Text, find, load, pages
from opendocument_formats import Formats
from properties import zip_parts


def reference(path):
    document = load(path)
    body = find(document.body, "office:text")
    yield from Text(body).blocks(body)
    yield from pages(document)
    lines = list(Formats(path).document())
    if lines:
        yield from ["", "== Formats", *lines]
    yield from zip_parts(path)


if __name__ == "__main__":
    common.main(reference)
