"""Check the gate-level adders on every possible input: python -m v16.prove

Both adders, adding and subtracting, for all 65,536 values of A and of B: 17 billion
cases. Each is compared with integer arithmetic for the sum, carry out and carry into bit 15.
"""

import time

from .hardware import circuit, prove_adder


def main() -> None:
    wrong, start = 0, time.perf_counter()
    for name in ("adder_ripple", "adder_lookahead"):
        for subtract in (False, True):
            bad = sum(prove_adder(name, subtract, b, b + 0x1000) for b in range(0, 0x10000, 0x1000))
            wrong += bad
            print(f"{circuit(name)['title']}, {'A - B' if subtract else 'A + B'}: {2**32:,} cases, {bad:,} wrong", flush=True)
    print(f"Finished in {time.perf_counter() - start:.0f} s")
    raise SystemExit(1 if wrong else 0)


if __name__ == "__main__":
    main()
