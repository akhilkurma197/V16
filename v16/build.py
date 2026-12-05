"""Compile the C++ engine into a shared library: python -m v16.build

Uses the compiler from the `ziglang` pip package, so no separate C++ toolchain is
needed. Set CXX to use another compiler, for example CXX=g++.
"""

import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SUFFIX = {"win32": ".dll", "darwin": ".dylib"}.get(sys.platform, ".so")
LIBRARY = ROOT / "engine" / "build" / f"v16{SUFFIX}"


def build() -> None:
    LIBRARY.parent.mkdir(exist_ok=True)
    # A running simulator keeps the library open. Windows lets it be renamed then, not replaced: the simulator goes on
    # with the old one until it is started again. Old ones that nobody uses any more are removed.
    for old in LIBRARY.parent.glob(f"v16.old*{SUFFIX}"):
        try:
            old.unlink()
        except OSError:
            pass
    if LIBRARY.exists():
        try:
            LIBRARY.unlink()
        except OSError:
            LIBRARY.rename(LIBRARY.with_name(f"v16.old{int(time.time())}{SUFFIX}"))
    compiler = [os.environ["CXX"]] if os.environ.get("CXX") else [sys.executable, "-m", "ziglang", "c++"]
    sources = [str(ROOT / "engine" / name) for name in ("cpu.cpp", "capi.cpp", "netlist.cpp", "circuits.cpp", "hardware.cpp", "hwapi.cpp")]
    command = [*compiler, "-std=c++17", "-O2", "-Wall", "-Wextra", "-shared", *sources, "-o", str(LIBRARY)]
    if sys.platform != "win32":
        command.insert(-2, "-fPIC")
    subprocess.run(command, check=True)
    print(f"Built {LIBRARY.relative_to(ROOT)}")


if __name__ == "__main__":
    build()
