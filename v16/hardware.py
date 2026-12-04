"""Python binding for the gate-level hardware model (engine/hwapi.cpp)."""

import ctypes as C
import json
from dataclasses import dataclass
from functools import lru_cache

from .engine import STATUS, Machine, lib

u16, u64 = C.c_uint16, C.c_uint64
_bench, _text, _ints, _words, _circuit = C.c_void_p, C.c_char_p, C.POINTER(C.c_int), C.POINTER(u64), C.c_void_p
for _name, (_result, _arguments) in {
    "hw_create": (_bench, []), "hw_destroy": (None, [_bench]), "hw_describe": (_text, [_bench]),
    "hw_replay": (_text, [_bench, C.c_void_p, C.c_int, C.c_int]),
    "hw_lockstep": (u64, [_bench, C.c_void_p, u64]), "hw_difference": (_text, [_bench]),
    "hw_alone": (_text, [_bench, C.c_void_p, u64]), "hw_read": (C.c_int, [_bench, C.c_int]),
    "hw_coverage": (C.c_int, [_bench, C.c_void_p, C.c_int, C.c_int, _ints]),
    "hw_set_faults": (C.c_int, [_bench, _ints, C.c_int]),
    "hw_install_adder": (C.c_int, [_bench, C.c_int, _ints, C.c_int, C.c_int, C.c_int]),
    "hw_settle": (_text, [_bench, C.c_int, _words, C.c_int]),
    "circuit_names": (_text, []), "circuit_find": (_circuit, [_text]),
    "circuit_create": (_circuit, [C.c_int, _ints, C.c_int, C.c_int, C.c_int, C.c_int]), "circuit_destroy": (None, [_circuit]),
    "circuit_json": (_text, [_circuit]),
    "circuit_evaluate": (C.c_int, [_circuit, C.c_int, _words, _words]),
    "circuit_settle": (_text, [_circuit, _words, C.c_int]),
    "prove_adder": (u64, [_circuit, C.c_int, C.c_int, C.c_int]),
}.items():
    _function = getattr(lib, f"v16_{_name}")
    _function.restype, _function.argtypes = _result, _arguments


def circuit_names() -> list[str]:
    return lib.v16_circuit_names().decode().split()


GATES = {"NOT": 4, "AND": 5, "OR": 6, "XOR": 7, "NAND": 8, "NOR": 9, "XNOR": 10}      # enum Gate, engine/netlist.hpp


@dataclass(frozen=True)
class Cell:
    """A half or full adder made of gates (type, a, b), each after the gates it uses.

    Nodes 0 and 1 are A and B, node 2 of a full adder is Cin, and the gates drive the nodes after them.
    """
    inputs: int
    gates: tuple[tuple[str, int, int], ...]
    sum: int
    carry: int

    def arguments(self):
        flat = [x for type_, a, b in self.gates for x in (GATES[type_], a, b)]
        return (C.c_int * len(flat))(*flat), len(self.gates), self.sum, self.carry


class Custom:
    """A circuit that is not in the library: a cell, or a 16-bit adder made of sixteen copies of it."""

    def __init__(self, cell: Cell, sixteen: bool = False):
        self.pointer = lib.v16_circuit_create(cell.inputs, *cell.arguments(), sixteen)
        if not self.pointer:
            raise ValueError("that is not a circuit of gates in order")
        self.info = json.loads(lib.v16_circuit_json(self.pointer))

    def __del__(self):
        if getattr(self, "pointer", None):
            lib.v16_circuit_destroy(self.pointer)
            self.pointer = None


def _pointer(which: str | Custom):
    found = which.pointer if isinstance(which, Custom) else lib.v16_circuit_find(which.encode())
    if not found:
        raise KeyError(which)
    return found


@lru_cache
def _library_circuit(name: str) -> dict:
    return json.loads(lib.v16_circuit_json(_pointer(name)))


def circuit(which: str | Custom) -> dict:
    """Structure of a circuit: ports, gates, groups. Node = [type, a, b, group, label, depth]."""
    return which.info if isinstance(which, Custom) else _library_circuit(which)


def evaluate(name: str | Custom, rows: list[tuple[int, ...]]) -> list[tuple[int, ...]]:
    """Evaluate a circuit for many input sets; one integer per port."""
    info = circuit(name)
    ins, outs = len(info["in"]), len(info["out"])
    if any(len(row) != ins for row in rows):
        raise ValueError(f"{name} has {ins} input ports")
    inputs = (u64 * (len(rows) * ins))(*(value for row in rows for value in row))
    outputs = (u64 * (len(rows) * outs))()
    if not lib.v16_circuit_evaluate(_pointer(name), len(rows), inputs, outputs):
        raise ValueError(f"{name} stores state and cannot be evaluated directly")
    values = list(outputs)
    return [tuple(values[i:i + outs]) for i in range(0, len(values), outs)]


def _flatten(ports: int, sets: list[list[int]]):
    if not sets or any(len(values) != ports for values in sets):
        raise ValueError(f"each input set needs {ports} values")
    return (u64 * (ports * len(sets)))(*(v for values in sets for v in values))


def settle(name: str | Custom, *sets: list[int]) -> dict:
    """Unit-delay simulation as a circuit's inputs step through `sets`.

    Returns every node's value after the first set ("start"), then the changes caused by
    each later set ("steps"), each change being [time in gate delays, node, value].
    """
    ports = len(circuit(name)["in"])
    return json.loads(lib.v16_circuit_settle(_pointer(name), _flatten(ports, list(sets)), len(sets)))


def prove_adder(name: str | Custom, subtract: bool, b_from: int = 0, b_to: int = 0x10000) -> int:
    """Wrong answers over every A for each B in the range (0 when correct)."""
    return lib.v16_prove_adder(_pointer(name), subtract, b_from, b_to)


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
        info = self.describe()
        nodes = next(len(c["nodes"]) for c in info["circuits"] if c["name"] == info["parts"][part]["circuit"])
        found = (C.c_int * (nodes * 2))()
        lib.v16_hw_coverage(self._bench, machine._cpu, part, limit, found)
        return [(found[2 * i], found[2 * i + 1]) for i in range(nodes)]

    def set_faults(self, faults: list[tuple[int, int, bool]]) -> None:
        """Each fault is (part, node, value); part -1 is a register bit, node = register * 16 + bit."""
        flat = [int(x) for fault in faults for x in fault]
        if not lib.v16_hw_set_faults(self._bench, (C.c_int * len(flat))(*flat), len(faults)):
            raise ValueError("no such place for a fault")

    def install_adder(self, adder: str | Cell) -> None:
        """Put another adder into the ALU: "ripple", "lookahead", or sixteen copies of a full adder.

        The wires of the ALU are new ones, so faults in the old ones are gone.
        """
        own = isinstance(adder, Cell)
        if own and adder.inputs != 3:
            raise ValueError("the ALU needs full adders")
        kind, arguments = (2, adder.arguments()) if own else (("ripple", "lookahead").index(adder), (None, 0, 0, 0))
        if not lib.v16_hw_install_adder(self._bench, kind, *arguments):
            raise ValueError("that is not a circuit of gates in order")

    def settle(self, part: int, *sets: list[int]) -> dict:
        """Like settle(), for one part of this machine with its faults and installed adder."""
        if not self._ports:
            self._ports = [len(circuit(p["circuit"])["in"]) for p in self.describe()["parts"]]
        if not 0 <= part < len(self._ports):
            raise IndexError("no such part")
        return json.loads(lib.v16_hw_settle(self._bench, part, _flatten(self._ports[part], list(sets)), len(sets)))
