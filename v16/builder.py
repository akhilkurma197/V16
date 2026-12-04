"""The circuit builder: turns a drawing into a netlist, and compares that with what an adder must do.

The gates are evaluated by the same C++ simulator as those of the CPU. This file only puts them in
order, finds missing wires and loops, and knows the sums a half or full adder has to give.
"""

from dataclasses import dataclass
from functools import lru_cache
from itertools import product

from .hardware import Cell, Custom, Hardware, circuit, prove_adder, settle

INPUTS = {"half": ("A", "B"), "full": ("A", "B", "Cin")}
OUTPUTS = {"half": ("S", "C"), "full": ("S", "Cout")}
LIMIT = 40                     # gates

# The 16-bit check tries every A with these B, where long carries and borrows begin.
TRIED = [(0, 32), (0x5540, 0x5560), (0x7FF0, 0x8010), (0xFFE0, 0x10000)]
CASES = 2 * 0x10000 * sum(end - begin for begin, end in TRIED)

Wire = int | None              # 0, 1 (and 2) are the inputs, then one number for each gate. None is no wire


@dataclass(frozen=True)
class Drawing:
    stage: str                                        # "half" or "full"
    gates: tuple[tuple[str, Wire, Wire], ...]         # in any order
    outs: tuple[Wire, Wire]

    def wires(self, gate: int) -> tuple[Wire, ...]:
        kind, a, b = self.gates[gate]
        return (a,) if kind == "NOT" else (a, b)


def _order(drawing: Drawing) -> list[int]:
    """The gates that have a value: each after the ones it uses. Loops and missing wires keep a gate out."""
    inputs, order = len(INPUTS[drawing.stage]), []
    known = set(range(inputs))
    while True:
        ready = [g for g in range(len(drawing.gates)) if inputs + g not in known and all(w in known for w in drawing.wires(g))]
        if not ready:
            return order
        order += ready
        known.update(inputs + g for g in ready)


def _loop(drawing: Drawing) -> list[int]:
    """Gates that feed themselves."""
    inputs = len(INPUTS[drawing.stage])
    uses = {g: {w - inputs for w in drawing.wires(g) if w is not None and w >= inputs} for g in range(len(drawing.gates))}
    looped = []
    for start in uses:
        seen, todo = set(), set(uses[start])
        while todo:
            seen |= todo
            todo = {n for g in todo for n in uses[g]} - seen
        if start in seen:
            looped.append(start)
    return looped


def _cell(drawing: Drawing, order: list[int]) -> Cell:
    inputs = len(INPUTS[drawing.stage])
    place = {w: w for w in range(inputs)} | {inputs + g: inputs + i for i, g in enumerate(order)}
    gates = []
    for g in order:
        wires = [place[w] for w in drawing.wires(g)]
        gates.append((drawing.gates[g][0], wires[0], wires[-1]))
    s, carry = (place.get(w, 0) for w in drawing.outs)
    return Cell(inputs, tuple(gates), s, carry)


def check(drawing: Drawing) -> dict:
    """Every row of the truth table, with the value on each wire, and what still stops this from being an adder."""
    names, inputs = INPUTS[drawing.stage], len(INPUTS[drawing.stage])
    total = inputs + len(drawing.gates)
    if any(w is not None and not 0 <= w < total for g in range(len(drawing.gates)) for w in drawing.wires(g)) \
            or any(w is not None and not 0 <= w < total for w in drawing.outs):
        raise ValueError("A wire begins at a gate that does not exist")
    order, problems = _order(drawing), []

    if looped := _loop(drawing):
        problems.append({"text": "These gates feed each other in a loop, so they never settle on one answer", "gates": looped})
    for g in range(len(drawing.gates)):
        missing = sum(w is None for w in drawing.wires(g))
        if missing:
            kind = drawing.gates[g][0]
            problems.append({"text": f"{'A' if kind[0] == 'N' else 'An'} {kind} gate has "
                                     f"{'no wires' if missing == 2 else 'an input without a wire'}", "gates": [g]})
    for name, wire in zip(OUTPUTS[drawing.stage], drawing.outs):
        if wire is None:
            problems.append({"text": f"Nothing drives the output {name}", "gates": []})
        elif wire < inputs:
            problems.append({"text": f"The output {name} is only a wire from {names[wire]}. It needs a gate", "gates": []})
    if drawing.outs[0] is not None and drawing.outs[0] == drawing.outs[1]:
        problems.append({"text": "Both outputs come from the same gate", "gates": []})

    cell = _cell(drawing, order)
    sets = list(product((0, 1), repeat=inputs))
    own = Custom(cell)
    record = settle(own, sets[0], *sets)
    now, rows = list(record["start"]), []
    for values, step in zip(sets, record["steps"]):
        for _, node, value in step["changes"]:
            now[node] = value
        gates = [None] * len(drawing.gates)
        for i, g in enumerate(order):
            gates[g] = now[inputs + i]
        wires = [*values, *gates]
        rows.append({"in": values, "gates": gates, "out": [None if w is None else wires[w] for w in drawing.outs],
                     "want": [sum(values) & 1, sum(values) >> 1]})
    complete = not problems
    return {
        "inputs": names, "outputs": OUTPUTS[drawing.stage], "rows": rows, "problems": problems, "complete": complete,
        "correct": complete and all(r["out"] == r["want"] for r in rows),
        "gates": len(drawing.gates), "depth": longest(own) if complete else None,
    }


def full_adder(drawing: Drawing) -> Cell:
    """The netlist of a finished drawing, right or wrong."""
    result = check(drawing)
    if drawing.stage != "full" or not result["complete"]:
        raise ValueError(result["problems"][0]["text"] if result["problems"] else "The ALU needs a full adder")
    return _cell(drawing, _order(drawing))


def longest(which: str | Custom) -> int:
    """Gates in a row between an input and the slowest output."""
    c = circuit(which)
    return max(c["nodes"][n][5] for port in c["out"] for n in port["nodes"])


@lru_cache(maxsize=32)
def facts(adder: str | Cell) -> dict:
    """Size and speed of a 16-bit adder and of the ALU with it, and how many sums it gets wrong."""
    which = Custom(adder, sixteen=True) if isinstance(adder, Cell) else f"adder_{adder}"
    board = Hardware()
    board.install_adder(adder)
    info = board.describe()
    alu = next(c for c in info["circuits"] if c["name"] == "alu")
    return {
        "title": circuit(which)["title"], "circuit": circuit(which)["name"], "gates": circuit(which)["gates"], "depth": longest(which),
        "alu_gates": alu["gates"], "alu_depth": max(alu["nodes"][n][5] for port in alu["out"] for n in port["nodes"]),
        "tried": CASES, "wrong": sum(prove_adder(which, subtract, *part) for subtract in (False, True) for part in TRIED),
    }
