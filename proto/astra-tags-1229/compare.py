"""Compare two completed runs, without starting the app or touching the workspace."""
import hashlib
import json
from pathlib import Path
import struct
import sys


def load(folder):
    events = json.loads((folder / "events.json").read_text())
    assert events[-1][0] == "PASS", folder
    assert ["profile removed", True] in events
    assert not [e for e in events if e[0] in ("http", "pageerror") or e[:2] == ["console", "error"]]
    vite = next(row for row in events if row[0] == "Vite")
    browser = next(row for row in events if row[0] == "headless")
    assert vite[2] == [["127.0.0.1", vite[1]]]
    assert ["Vite closed", vite[1], []] in events
    assert ["browser closed", browser[1]] in events
    records = json.loads((folder / "evidence.json").read_text())
    flows = {r["label"]: r for r in records if "calls" in r}
    frames = {r["label"]: r["info"] for r in records if "info" in r}
    assert all(not flow["missing"] for flow in flows.values())
    assert {r[1] for r in events if r[0] == "captured"} <= frames.keys()
    shots = {}
    for file in sorted(folder.glob("*.png")):
        data = file.read_bytes()
        assert data[:8] == b"\x89PNG\r\n\x1a\n"
        size = struct.unpack(">II", data[16:24])
        shots[file.stem] = size
        if not file.stem.endswith("-detail"):
            info = frames[file.stem]
            assert size == (info["width"] * 2, info["height"] * 2)
    fixture = next(row[1] for row in events if row[0] == "fixture")
    return flows, frames, shots, fixture


def compare(root):
    first, original, originals, before_fixture = load(root / "before")
    second, changed, updates, after_fixture = load(root / "after")
    assert before_fixture == after_fixture == hashlib.sha256((Path(__file__).parent / "fixture.js").read_bytes()).hexdigest()
    assert len(first) == 7 and first.keys() == second.keys()
    assert original.keys() == changed.keys() and len(original) == 26
    for key in first:
        # This includes every tracked request, its full arguments and its injected fault.
        assert first[key]["calls"] == second[key]["calls"], key
        assert first[key]["saved"] == second[key]["saved"], key
        print(key, len(first[key]["calls"]), "requests matched, including draft writes")
    for key, info in original.items():
        for field in ("width", "height", "theme", "title", "options"):
            assert info[field] == changed[key][field], (key, field)
    assert len(originals) == 28 and len(updates) == 12 and updates.keys() <= originals.keys()
    print("Full paired screenshots:", sum(not key.endswith("-detail") for key in updates))
    print("Tracked IPC per run:", sum(len(flow["calls"]) for flow in first.values()))
    print("PASS. Focus traces and visual differences require human review.")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without -O")
    compare(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent)
