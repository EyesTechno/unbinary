"""Compares with odfpy: `pip install odfpy`."""

import common
from opendocument import Text, find, load, pages


def reference(path):
    document = load(path)
    body = find(document.body, "office:text")
    yield from Text(body).blocks(body)
    yield from pages(document)
    yield from common.zip_parts(path)


if __name__ == "__main__":
    common.main(reference)
