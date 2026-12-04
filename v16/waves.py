"""Waveforms: the recorded clock cycles of the hardware model, searching in them, and VCD files.

A recording is a list of steps as `Hardware.replay` returns them, one for each instruction. VCD
(IEEE 1364, section 18) is the format other waveform viewers such as GTKWave read.
"""

from collections.abc import Iterator

from .hardware import circuit

CLOCK_HZ = 2_400_000


def _time(cycle: int) -> int:
    """Picoseconds from power-on until clock cycle `cycle` begins. The first cycle is number 1."""
    return round((cycle - 1) * 10**12 / CLOCK_HZ)


def _value(cycle: dict, kind: str, index: int) -> int | None:
    """What a channel shows during a cycle, or None when it has no meaning then."""
    if kind == "register":
        return cycle["before"][index]
    if kind == "port":
        return cycle["ports"][index]
    if kind in ("address", "data"):
        return cycle[kind] if cycle["access"] else None
    if kind == "memory":                                                     # words stored at one address
        return cycle["data"] if cycle["access"] == 2 and cycle["address"] == index and not cycle["wait"] else None
    raise ValueError("there is no such channel")


def changes(steps: list[dict], kind: str, index: int, previous: int | None = None) -> Iterator[tuple[int, int]]:
    """Positions (step, cycle in it) where a channel changes.

    A register changes on the edge that ends a cycle, so that cycle is reported. Any other channel
    is reported in the first cycle with its new value, and a memory word in every cycle that stores it.
    """
    for s, step in enumerate(steps):
        for c, cycle in enumerate(step["cycles"]):
            value = _value(cycle, kind, index)
            if kind == "register":
                if cycle["after"][index] != value:
                    yield s, c
            elif kind == "memory":
                if value is not None:
                    yield s, c
            elif value != previous and (s or c):
                yield s, c
            previous = value


def channels(structure: dict) -> list[tuple[str, str, int, str, int]]:
    """Every signal that is recorded: (scope, name, width, kind, index)."""
    out = [("bus", "address", 16, "address", 0), ("bus", "data", 16, "data", 0)]
    out += [("registers", name, 16, "register", i) for i, name in enumerate(structure["registers"])]
    at = 0
    for part in structure["parts"]:
        c = circuit(part["circuit"])
        for port in c["in"] + c["out"]:
            out.append((part["name"], port["name"].rstrip("_"), len(port["nodes"]), "port", at))
            at += 1
    return out


def _identifier(n: int) -> str:
    """Short names made of printable characters, as the format wants."""
    out = ""
    while True:
        out += chr(33 + n % 94)
        n //= 94
        if not n:
            return out


def vcd(structure: dict, steps: list[dict]) -> str:
    """The recording as a value change dump. Registers change on the rising edge that begins a cycle."""
    signals = channels(structure)
    lines = ["$version V16 hardware model $end", f"$comment clock {CLOCK_HZ} Hz, rising edge at the start of each cycle $end",
             "$timescale 1 ps $end", "$scope module v16 $end", "$var wire 1 ! clock $end"]
    scope = ""
    for n, (where, name, width, _, _) in enumerate(signals, 1):
        if where != scope:
            lines += ["$upscope $end"] * bool(scope) + [f"$scope module {where} $end"]
            scope = where
        kind = "reg" if where == "registers" else "wire"
        lines.append(f"$var {kind} {width} {_identifier(n)} {name}{f' [{width - 1}:0]' if width > 1 else ''} $end")
    lines += ["$upscope $end", "$upscope $end", "$enddefinitions $end"]

    shown: list[int | None | str] = [""] * len(signals)

    def update(values: list[int | None]) -> None:
        for n, (value, (_, _, width, _, _)) in enumerate(zip(values, signals)):
            if value == shown[n]:
                continue
            shown[n] = value
            text = "z" if value is None else f"{value:b}"
            lines.append(f"{text}{_identifier(n + 1)}" if width == 1 else f"b{text} {_identifier(n + 1)}")

    last = None
    for step in steps:
        for cycle in step["cycles"]:
            values = [_value(cycle, kind, index) for _, _, _, kind, index in signals]
            for number in range(cycle["number"], cycle["number"] + cycle["repeat"]):
                lines += [f"#{_time(number)}", "1!"]
                update(values)
                lines += [f"#{(_time(number) + _time(number + 1)) // 2}", "0!"]
            last = cycle
    if last:                                                                 # the edge that ends the recording
        lines += [f"#{_time(last['number'] + last['repeat'])}", "1!"]
        update([last["after"][index] if kind == "register" else shown[n]
                for n, (_, _, _, kind, index) in enumerate(signals)])
    return "\n".join(lines) + "\n"
