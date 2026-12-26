"""Compares with msgunfmt, which comes with GNU gettext."""

import re
import subprocess

import common


def reference(path):
    run = subprocess.run(["msgunfmt", "--no-wrap", "--force-po", path], capture_output=True)
    if run.returncode:
        raise ValueError(run.stderr.decode())
    if not run.stdout:
        return []
    charset = re.search(rb"charset=([\w.:-]+)", run.stdout)
    return run.stdout.decode(charset[1].decode() if charset else "utf-8", "replace").removesuffix("\n").split("\n")


if __name__ == "__main__":
    common.main(reference)
