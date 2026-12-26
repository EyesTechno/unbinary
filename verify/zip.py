"""Compares with the zipfile module of Python."""

import common


def reference(path):
    # The first line is empty, to separate the parts of a document from its text.
    return list(common.zip_parts(path))[1:]


if __name__ == "__main__":
    common.main(reference)
