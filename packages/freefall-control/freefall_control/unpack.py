"""Unpacks what Jini downloads for its voice. The tar that comes with older Windows does not know bzip2."""

from __future__ import annotations

import bz2
import os
import tarfile
from collections.abc import Callable


def unpack(file: str, folder: str, say: Callable[[float], None] = lambda _: None) -> None:
    size, told = os.path.getsize(file) or 1, 0.0

    class Counting:
        """Says how far it is, going by what has been read of the packed file."""

        def __init__(self, f):
            self.f = f

        def read(self, n: int = -1) -> bytes:
            nonlocal told
            part = self.f.tell() / size
            if part - told >= 0.02:
                told = part
                say(part)
            return self.f.read(n)

    os.makedirs(folder, exist_ok=True)
    with open(file, "rb") as raw, bz2.BZ2File(Counting(raw)) as plain, tarfile.open(fileobj=plain, mode="r|") as t:
        # "data" keeps every file inside the folder and leaves links to other places out.
        t.extractall(folder, filter="data")
