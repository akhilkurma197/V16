"""The archive program: what goes in comes out, and the format is what its source says (read here by a second program)."""

import random

from computer import TERMINAL, Computer


def read_archive(words):
    """name -> contents, written from the description at the top of apps/os/pack.vc."""
    assert words[:2] == [0x4152, 1]
    at, files = 2, {}
    while words[at]:
        n = words[at]
        name = "".join(map(chr, words[at + 1:at + 1 + n]))
        size, want = words[at + 1 + n:at + 3 + n]
        at += n + 3
        out = []
        while len(out) < size:
            head, most = words[at], min(2048, size - len(out))
            part = words[at + 1:at + 1 + (head & 0x7FFF)]
            at += 1 + (head & 0x7FFF)
            if head & 0x8000:
                out += part
                continue
            bits = iter("".join(f"{w:016b}" for w in part))
            take = lambda k: int("".join(next(bits) for _ in range(k)), 2)
            piece = []
            while len(piece) < most:
                if not take(1):
                    piece.append(take(8))
                elif not take(1):
                    piece.append(take(16))
                else:
                    d, k = take(11) + 1, take(5) + 3
                    for _ in range(k):
                        piece.append(piece[-d])
            assert len(piece) == most
            out += piece
        total = 0
        for w in out:
            total = (total * 2 + (total >> 15) + w) & 0xFFFF
        assert total == want
        files[name] = out
    assert at == len(words) - 1
    return files


def terminal(c, command, most=200):
    c.command("cls")
    c.command(command)
    for _ in range(most):
        if c.text().endswith(">") and c.running == "TERMINAL.APP":
            return c.text()
        c.run(500)
    raise AssertionError(c.text())


def computer(files):
    c = Computer()
    disk = c.disk
    for path, words in files.items():
        disk.put(path, words)
    c = Computer(disk.words)
    c.open(TERMINAL)
    return c


def test_a_folder_goes_in_and_comes_out():
    r = random.Random(4)
    text = "".join(r.choice(["the ", "processor ", "adds ", "a ", "word\n"]) for _ in range(900))
    files = {
        "/DATA/T/TEXT.TXT": [ord(x) for x in text], "/DATA/T/NOISE.DAT": [r.randrange(65536) for _ in range(2500)],
        "/DATA/T/ZERO.DAT": [0] * 5000, "/DATA/T/EMPTY.DAT": [], "/DATA/T/ONE.DAT": [0xFFFF], "/DATA/T/TWO.DAT": [7, 7],
        "/DATA/T/IN/DEEP.DAT": [i * i & 0xFFFF for i in range(2048)], "/DATA/T/IN/MIX.DAT": [r.choice([1, 2, 300]) for _ in range(2049)],
    }
    disk = Computer().disk
    disk.make("/DATA/T", 1), disk.make("/DATA/T/IN", 1)
    for path, words in files.items():
        disk.put(path, words)
    c = Computer(disk.words)
    c.open(TERMINAL)
    said = terminal(c, "pack /data/t all")
    assert "8 files, words" in said
    words = c.content("/ALL.ARC")
    assert read_archive(words) == {p.removeprefix("/DATA/T/"): w for p, w in files.items()}
    assert len(words) < 0.5 * sum(map(len, files.values()))
    assert "8 files\n" in terminal(c, "pack list all") + "\n"
    c.command("cd /temp")
    assert "8 files taken out" in terminal(c, "pack out /all back")
    for path, w in files.items():
        assert c.content(path.replace("/DATA/T", "/TEMP/BACK")) == w, path
    assert "8 left out" in terminal(c, "pack out /all back")                  # nothing is overwritten
    assert c.disk.check() == []


def test_a_program_still_runs_after_packing():
    c = computer({})
    terminal(c, "pack /programs/games/snake.app s")
    path = "/PROGRAMS/GAMES/SNAKE.APP"
    assert read_archive(c.content("/S.ARC"))["SNAKE.APP"] == c.content(path)
    terminal(c, "pack out s.arc /temp")
    assert c.content("/TEMP/SNAKE.APP") == c.content(path)
    c.open("/TEMP/SNAKE.APP")
    assert c.running == "SNAKE.APP"


def test_damage_is_found():
    c = computer({"/DATA/A.TXT": [65 + i % 7 * (i % 3) for i in range(600)], "/DATA/B.DAT": [i * 77 & 0xFFFF for i in range(100)]})
    terminal(c, "pack /data/a.txt a")
    good = c.content("/A.ARC")
    for at in range(0, len(good), 3):
        for bad in ([*good[:at], good[at] ^ 1 << at % 16, *good[at + 1:]], good[:at]):
            if at % 6 and len(good) > 60 and at > 18:
                continue
            c = computer({"/BAD.ARC": bad})
            said = terminal(c, "pack out bad /temp/x")
            out = c.disk.find("/TEMP/X/A.TXT")
            assert "damaged" in said or "no archive" in said or "newer" in said or not out, (at, said)
            assert c.disk.check() == [] and c.processes["crash"]["count"] == 0


def test_messages():
    c = computer({})
    assert "PACK LIST" in terminal(c, "pack")
    assert "no such file" in terminal(c, "pack /nothing x")
    assert "no such archive" in terminal(c, "pack list x")
    assert "This is no archive" in terminal(c, "pack list /documents/welcome.txt")
