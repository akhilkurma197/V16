"""A V16 computer with its system, driven as a person would: keys, mouse and the front panel."""

import re
from functools import lru_cache

from v16 import system
from v16.engine import Machine

KEYS = {"<up>": 1, "<down>": 2, "<left>": 3, "<right>": 4, "<home>": 6, "<end>": 7, "<back>": 8, "<tab>": 9, "<enter>": 10,
        "<pgup>": 11, "<pgdn>": 12, "<esc>": 27, "<del>": 127, "<ctrl-c>": 131, "<ctrl-l>": 140, "<ctrl-r>": 146, "<ctrl-u>": 149}
TERMINAL = "/SYSTEM/BIN/TERMINAL.APP"


@lru_cache(64)
def app(source: str) -> system.App:
    built = system.build(source, "TEST")
    assert built.program.ok, [(e.line, e.message) for e in built.program.errors]
    return built


class Computer:
    def __init__(self, words=None, programs: dict[str, str] = {}, history: bool = False, boot: bool = True):
        disk = system.FileSystem(list(words or system.original()))
        for path, source in programs.items():
            disk.put(path, app(source).words)
        self.machine = Machine(history=history)
        system.insert(self.machine, disk.words)
        system.boot(self.machine, 50_000, 9_834)               # 13:53:20 on 4 December 2026
        if boot:
            self.run(1500)
            assert self.machine.devices()["post"] == system.READY, self.text()

    def run(self, ms: float) -> None:
        self.machine.run_cycles(int(ms * 2400))

    @property
    def disk(self) -> system.FileSystem:
        return system.FileSystem(system.taken_out(self.machine))

    @property
    def processes(self) -> dict:
        return system.processes(self.machine)

    @property
    def running(self) -> str | None:
        p = self.processes
        return next((self.disk.entry(r["file"]).name for r in p["list"] if r["number"] == p["current"]), None)

    def open(self, path: str, ms: float = 500) -> None:
        self.machine.request(system.OPEN << 12 | self.disk.find(path).number)
        self.run(ms)

    def focus(self, process: int, ms: float = 500) -> None:
        self.machine.request(system.FOCUS << 12 | process)
        self.run(ms)

    def close(self, process: int, ms: float = 500) -> None:
        self.machine.request(system.CLOSE << 12 | process)
        self.run(ms)

    def sleep(self, ms: float = 500) -> None:
        self.machine.request(system.SLEEP << 12)
        self.run(ms)

    def type(self, text: str, ms: float = 35) -> None:
        for key in re.findall(r"<[\w-]+>|.", text, re.S):
            code = KEYS.get(key) or ord(key)
            self.machine.press(code)
            self.run(ms)
            self.machine.release(code)

    def command(self, text: str, ms: float = 600) -> None:
        self.type(text + "<enter>")
        self.run(ms)

    def click(self, x: int, y: int, ms: float = 60) -> None:
        self.machine.mouse("move", x, y)
        self.machine.mouse("press", x, y, 1)
        self.run(ms)
        self.machine.mouse("release", x, y, 1)
        self.run(ms)

    def text(self) -> str:
        d = self.machine.devices()
        return "\n".join(system.screen(self.machine, d["surface"], d["show_row"])).rstrip()

    def content(self, path: str) -> list[int] | None:
        e = self.disk.find(path)
        return e and self.disk.content(e)


class Open(Computer):
    """A computer on which one program is open. `self["name"]` is a variable of that program, `self.array(name, n)` several words."""

    def __init__(self, path: str, document: str = "", wait: float = 600, **more):
        super().__init__(**more)
        self.path = path
        self.symbols = system.programs()[path].program.symbols
        self.open(document or path, wait)

    def __getitem__(self, name: str) -> int:
        return self.array(name, 1)[0]

    def array(self, name: str, n: int) -> list[int]:
        return [v - 65536 if v & 0x8000 else v for v in self.machine.read(self.symbols[f"G_{name.upper()}"], n)]

    def string(self, name: str, at: int = 0) -> str:
        words = self.machine.read(self.symbols[f"G_{name.upper()}"] + 2 * at, 64)
        return "".join(map(chr, words[:words.index(0)]))

    def dots(self):
        d = self.machine.devices()
        return self.machine.dots(d["surface"], d["show_row"], 192)
