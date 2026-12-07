"""The worst case of V16 Racing (docs/RACING.md, section 2): six cars, hard rivals, the test driver in the pack, 900 steps.

Exact busy cycles of each step (simulate() to next_step()), how far the start of a step falls behind 80,000 cycles x its
number, and fingerprints of every published state and of the motion of the cars alone (place left out).

    python tests/bench_racing.py name           all three tracks, dry and rain
    python tests/bench_racing.py one name       Neon City in rain
"""
import sys, hashlib, json, statistics
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from racing import *
def run(track=1, weather=1, level=2, steps=900, skill=1.15):
    r = Race(mode=CIRCUIT, track=track, weather=weather, laps=3, level=level)
    m, s = r.machine, r.symbols
    sim, nxt = s["F_SIMULATE"], s["F_NEXT_STEP"]
    m.set_breakpoints({sim, nxt})
    busy, starts, h, mo, q = [], [], hashlib.sha256(), hashlib.sha256(), hashlib.sha256()
    def to(pc):
        while True:
            if m.run_cycles(400_000) == "breakpoint" and m.state()["pc"] == pc: return m.state()["cycles"]
    for k in range(steps):
        r.drive(skill)                     # keys from the state published by the step before
        t0 = to(sim); starts.append(t0)
        busy.append(to(nxt) - t0)
        w = r.state; h.update(bytes(str(w), "ascii")); q.update(bytes(str(w[:52] + w[64:]), "ascii"))
        mo.update(bytes(str([{k: v for k, v in r.car(i, w).items() if k != "place"} for i in range(6)]), "ascii"))
    m.set_breakpoints(set())
    b = sorted(busy)
    lag = [(t - starts[0]) - 80000 * k for k, t in enumerate(starts)]
    return dict(track=track, weather=weather, mean=round(statistics.mean(busy)), p50=b[len(b)//2], p99=b[int(len(b)*.99)], max=b[-1],
                over=sum(x > 80000 for x in busy), lag_ms=round(max(lag) / 2400, 1),
                hurt=max(r.car(i)["hurt"] for i in range(6)), digest=h.hexdigest()[:16], motion=mo.hexdigest()[:16], quiet=q.hexdigest()[:16])
if __name__ == "__main__" and len(sys.argv) == 2:
    tag = sys.argv[1]
    for tr in range(3):
        for wet in (0, 1):
            print(tag, json.dumps(run(tr, wet)), flush=True)

def one():
    print(sys.argv[2], json.dumps(run(1, 1)), flush=True)
if len(sys.argv) == 3: one()
