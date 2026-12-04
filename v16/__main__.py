"""Assemble and run a program in the terminal: python -m v16 programs/02_loop_sum.asm"""

import argparse
from pathlib import Path

from .assembler import assemble
from .engine import Machine

parser = argparse.ArgumentParser(prog="python -m v16", description=__doc__)
parser.add_argument("file", type=Path)
parser.add_argument("--listing", action="store_true", help="print the machine code")
args = parser.parse_args()

program = assemble(args.file.read_text(encoding="utf-8"))
for error in program.errors:
    print(f"{args.file}:{error.line}:{error.start + 1}: {error.message}")
if program.errors:
    raise SystemExit(1)
if args.listing:
    for row in program.rows:
        code = " ".join(f"{w:04X}" for w in row.words[:2]) + (" ..." if len(row.words) > 2 else "")
        print(f"{row.address:04X}  {code:<14} {row.source}")
    print()

machine = Machine()
machine.load(program)
stop = machine.run()
state = machine.state()
print(f"Stopped: {stop} {state['fault_name']}".rstrip())
print("  ".join(f"R{i}={v}" for i, v in enumerate(state["r"])))
print(f"{state['instructions']} instructions, {state['cycles']} cycles")
checks = machine.check_expectations()
for c in checks:
    print(f"{'ok  ' if c['ok'] else 'FAIL'} {c['name']} = {c['actual']} (expected {c['expected']})")
raise SystemExit(0 if stop == "halted" and all(c["ok"] for c in checks) else 1)
