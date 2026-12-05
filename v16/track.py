"""Race tracks. A text file in apps/tracks says where the road goes; this makes the table of points the V16 reads from its disk.

The table holds the shape of the road and nothing else. How fast a corner can be taken, where the best line is and
who drives there are worked out by the processor (apps/os/racing.vc). docs/RACING.md describes the format.

    title: Harbour             up to 16 characters
    theme: 0                   what the laptop draws beside the road: 0 coast, 1 city, 2 mountains
    x y height half left right zone     metres: centre line, its height, half the width of the road, and the
                                        distances from the centre to the barriers. The last point leads to the first.
"""

import math

MAGIC, HEAD, SIZE, MOST = 0x5452, 32, 8, 400
SPACING = 8.0                                             # metres between two points
STEP = 8                                                  # subdivisions, when the length is measured


def _spline(p0, p1, p2, p3, t):
    """A smooth curve from p1 to p2 (Catmull-Rom)."""
    return [0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)
            for a, b, c, d in zip(p0, p1, p2, p3)]


def points(text: str) -> tuple[dict[str, str], list[list[float]]]:
    """What the file says: its first lines, and points at equal distances along the road."""
    head, rows = {}, []
    for line in text.splitlines():
        line = line.partition("#")[0].strip()
        if ":" in line:
            key, _, value = line.partition(":")
            head[key.strip()] = value.strip()
        elif line:
            rows.append([float(v) for v in line.split()])
    n, fine = len(rows), []
    for i in range(n):
        around = [rows[(i + k) % n] for k in (-1, 0, 1, 2)]
        for k in range(64):
            p = _spline(*around, k / 64)
            p[3:6] = [a + (b - a) * k / 64 for a, b in zip(rows[i][3:6], rows[(i + 1) % n][3:6])]
            p[6] = rows[i][6]
            fine.append(p)
    fine.append(fine[0])
    along = [0.0]
    for a, b in zip(fine, fine[1:]):
        along.append(along[-1] + math.dist(a[:2], b[:2]))
    count = round(along[-1] / SPACING)
    if count > MOST:
        raise ValueError(f"{head.get('title')}: {along[-1]:.0f} m is longer than {MOST * SPACING:.0f} m")
    out, at = [], 0
    for i in range(count):
        want = along[-1] * i / count
        while along[at + 1] <= want:
            at += 1
        t = (want - along[at]) / (along[at + 1] - along[at])
        out.append([a + (b - a) * t for a, b in zip(fine[at], fine[at + 1])][:6] + [fine[at][6]])
    return head, out


def table(text: str) -> list[int]:
    head, road = points(text)
    n = len(road)
    words = [MAGIC, n, n // 3, 2 * n // 3, int(head["theme"]), n * int(SPACING), 0, 0]
    title = head["title"][:16]
    words += [ord(c) for c in title.ljust(17, "\0")]
    words += [0] * (HEAD - len(words))
    for i, (x, y, z, half, left, right, zone) in enumerate(road):
        before, after = road[i - 1], road[(i + 1) % n]
        heading = math.atan2(after[1] - before[1], after[0] - before[0]) / math.tau
        words += [v & 0xFFFF for v in (round(16 * x), round(16 * y), round(16 * z), round(65536 * heading), round(16 * half), round(16 * left), round(16 * right), int(zone))]
    return words
