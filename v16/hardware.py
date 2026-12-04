"""Python binding for the gate-level hardware model (engine/hwapi.cpp)."""

import ctypes as C
import json
from functools import lru_cache

from .engine import STATUS, Machine, lib

u16, u64 = C.c_uint16, C.c_uint64
_bench, _text, _ints, _words = C.c_void_p, C.c_char_p, C.POINTER(C.c_int), C.POINTER(u64)
for _name, (_result, _arguments) in {
    "hw_create": (_bench, []), "hw_destroy": (None, [_bench]), "hw_describe": (_text, [_bench]),
    "hw_replay": (_text, [_bench, C.c_void_p, C.c_int, C.c_int]),
    "hw_lockstep": (u64, [_bench, C.c_void_p, u64]), "hw_difference": (_text, [_bench]),
    "hw_alone": (_text, [_bench, C.c_void_p, u64]), "hw_read": (C.c_int, [_bench, C.c_int]),
    "hw_coverage": (C.c_int, [_bench, C.c_void_p, C.c_int, C.c_int, _ints]),
    "hw_set_faults": (C.c_int, [_bench, _ints, C.c_int]),
    "hw_install_adder": (None, [_bench, C.c_int]),
    "hw_settle": (_text, [_bench, C.c_int, _words, C.c_int]),
    "circuit_names": (_text, []), "circuit_json": (_text, [_text]),
    "circuit_evaluate": (C.c_int, [_text, C.c_int, _words, _words]),
    "circuit_settle": (_text, [_text, _words, C.c_int]),
    "prove_adder": (u64, [_text, C.c_int, C.c_int, C.c_int]),
}.items():
    _function = getattr(lib, f"v16_{_name}")
    _function.restype, _function.argtypes = _result, _arguments


def circuit_names() -> list[str]:
    return lib.v16_circuit_names().decode().split()


@lru_cache
def circuit(name: str) -> dict:
    """Structure of a circuit: ports, gates, groups. Node = [type, a, b, group, label, depth]."""
    text = lib.v16_circuit_json(name.encode())
    if not text:
        raise KeyError(name)
    return json.loads(text)


def evaluate(name: str, rows: list[tuple[int, ...]]) -> list[tuple[int, ...]]:
    """Evaluate a circuit for many input sets; one integer per port."""
    info = circuit(name)
    ins, outs = len(info["in"]), len(info["out"])
    if any(len(row) != ins for row in rows):
        raise ValueError(f"{name} has {ins} input ports")
    inputs = (u64 * (len(rows) * ins))(*(value for row in rows for value in row))
    outputs = (u64 * (len(rows) * outs))()
    if not lib.v16_circuit_evaluate(name.encode(), len(rows), inputs, outputs):
        raise ValueError(f"{name} stores state and cannot be evaluated directly")
    values = list(outputs)
    return [tuple(values[i:i + outs]) for i in range(0, len(values), outs)]


def _flatten(ports: int, sets: list[list[int]]):
    if not sets or any(len(values) != ports for values in sets):
        raise ValueError(f"each input set needs {ports} values")
    return (u64 * (ports * len(sets)))(*(v for values in sets for v in values))


def settle(name: str, *sets: list[int]) -> dict:
    """Unit-delay simulation as a circuit's inputs step through `sets`.

    Returns every node's value after the first set ("start"), then the changes caused by
    each later set ("steps"), each change being [time in gate delays, node, value].
    """
    ports = len(circuit(name)["in"])
    return json.loads(lib.v16_circuit_settle(name.encode(), _flatten(ports, list(sets)), len(sets)))


def prove_adder(name: str, subtract: bool, b_from: int = 0, b_to: int = 0x10000) -> int:
    """Wrong answers over every A for each B in the range (0 when correct)."""
    return lib.v16_prove_adder(name.encode(), subtract, b_from, b_to)


class Hardware:
    """One hardware-level V16, with its own registers, memory, faults and adder."""

    def __init__(self):
        self._bench = lib.v16_hw_create()
        self._ports: list[int] = []      # input ports of each part

    def __del__(self):
        if getattr(self, "_bench", None):
            lib.v16_hw_destroy(self._bench)
            self._bench = None

    def describe(self) -> dict:
        return json.loads(lib.v16_hw_describe(self._bench))

    def replay(self, machine: Machine, count: int = 1, keep: int | None = None) -> list[dict]:
        """Execute the engine's latest instructions in hardware, oldest first. `keep` limits the reply to the oldest."""
        return json.loads(lib.v16_hw_replay(self._bench, machine._cpu, count, count if keep is None else keep))

    def lockstep(self, machine: Machine, limit: int = 1_000_000) -> tuple[int, str]:
        """Run hardware and engine side by side: (instructions that agreed, first difference)."""
        agreed = lib.v16_hw_lockstep(self._bench, machine._cpu, limit)
        return agreed, lib.v16_hw_difference(self._bench).decode()

    def alone(self, machine: Machine, limit: int) -> dict:
        """Let the hardware execute by itself from the engine's present state, right or wrong."""
        end = json.loads(lib.v16_hw_alone(self._bench, machine._cpu, limit))
        status = "never finishes an instruction" if end.pop("hung") else STATUS[end["status"]]
        return end | {"status": status}

    def read(self, address: int) -> int:
        return lib.v16_hw_read(self._bench, address)

    def coverage(self, machine: Machine, part: int, limit: int = 1000) -> list[tuple[int, int]]:
        """Try every single stuck wire of a part with the program that `machine` is about to run.

        For each node: how many instructions agreed before a fault at 0 and at 1 was noticed,
        -1 if it was not noticed within `limit` instructions, -2 for a constant.
        """
        nodes = len(circuit(self.describe()["parts"][part]["circuit"])["nodes"])
        found = (C.c_int * (nodes * 2))()
        lib.v16_hw_coverage(self._bench, machine._cpu, part, limit, found)
        return [(found[2 * i], found[2 * i + 1]) for i in range(nodes)]

    def set_faults(self, faults: list[tuple[int, int, bool]]) -> None:
        """Each fault is (part, node, value); part -1 is a register bit, node = register * 16 + bit."""
        flat = [int(x) for fault in faults for x in fault]
        if not lib.v16_hw_set_faults(self._bench, (C.c_int * len(flat))(*flat), len(faults)):
            raise ValueError("no such place for a fault")

    def use_lookahead_adder(self, on: bool) -> None:
        lib.v16_hw_install_adder(self._bench, on)

    def settle(self, part: int, *sets: list[int]) -> dict:
        """Like settle(), for one part of this machine with its faults and installed adder."""
        if not self._ports:
            self._ports = [len(circuit(p["circuit"])["in"]) for p in self.describe()["parts"]]
        if not 0 <= part < len(self._ports):
            raise IndexError("no such part")
        return json.loads(lib.v16_hw_settle(self._bench, part, _flatten(self._ports[part], list(sets)), len(sets)))
