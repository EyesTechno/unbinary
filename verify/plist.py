"""Compares with plutil, which comes with macOS, and with plistlib from Python."""

import plistlib
import subprocess

import common


def reference(path):
    run = subprocess.run(["plutil", "-convert", "xml1", "-o", "-", path], capture_output=True)
    if run.returncode:
        raise ValueError(run.stderr.decode() or run.stdout.decode())
    with open(path, "rb") as file:
        same_as_plistlib(plistlib.loads(run.stdout), plistlib.load(file))
    return run.stdout.decode().removesuffix("\n").split("\n")


def same_as_plistlib(a, b):
    """plutil and plistlib have to agree too. XML dates have no fractions and turn UIDs into dictionaries."""
    if isinstance(b, plistlib.UID):
        b = {"CF$UID": b.data}
    if isinstance(b, dict):
        assert a.keys() == b.keys()
        for key in b:
            same_as_plistlib(a[key], b[key])
    elif isinstance(b, list):
        assert len(a) == len(b)
        for one, other in zip(a, b):
            same_as_plistlib(one, other)
    elif hasattr(b, "year"):
        assert a == b.replace(microsecond=0)
    else:
        assert a == b or a != a, f"plutil says {a!r:.80} and plistlib {b!r:.80}"


if __name__ == "__main__":
    common.main(reference)
