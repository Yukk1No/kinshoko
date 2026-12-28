"""Compare two completed runs, without starting the app or touching the workspace."""
import hashlib
import json
from pathlib import Path
import struct
import sys


# Fixed expectations from the synthetic baseline. No command arguments or session data are stored.
FIXTURE = "e56edfaabff816c83c8f3ba4c233106149c5cde59f293ad87349683c6237fac1"
FLOWS = {
    "desktop": (28, "6d74986600d594a57abe33c55a02daff07c13b6eb7bb0f512ba820bd008b2c67"),
    "group": (11, "f5630ba5c76e1457d772aa69abe406fa8a597f6e6fd960ec7e48e2602d0ddcd8"),
    "narrow": (20, "6997aa0a6bba487f59ebf4bceabc27146fa82c207a9382bb697966be47972a3d"),
    "reads": (19, "6a63e8f50bd1bc7cc848618f2d7aa1a5f6f8f2d025a2ed2f6fb3402b08416261"),
    "more_entries": (16, "1aad94ff91d9a98c958aaae773a9c23d540127ef6a13f5af6f0ca8444acf9572"),
    "common_states": (4, "9c3e387070076a8c6bef4fe4647d4cbbce9a331892f5589350166a89cd498f55"),
    "english": (3, "eebc48293f9a47e97e5336f659a9dc035575236b3d2d3479899c1b4c1592f10c"),
    "isolated_empty": (1, "ffdb96a9a7593aa004959af159d9055fd2c5c29e1481cb63fd509269e630cec2"),
}


def check_flow(label, calls, saved):
    data = json.dumps([calls, saved], sort_keys=True, separators=(",", ":")).encode()
    assert (len(calls), hashlib.sha256(data).hexdigest()) == FLOWS[label], label


def load(folder):
    shots = {}
    for file in sorted(folder.glob("*.png")):
        data = file.read_bytes()
        assert data[:8] == b"\x89PNG\r\n\x1a\n"
        size = struct.unpack(">II", data[16:24])
        shots[file.stem] = size
        if not file.stem.endswith("-detail"):
            number = int(file.stem[:2])
            expected = (2560, 1600) if number <= 10 else (2000, 1240) if number == 20 else (1280, 960)
            assert size == expected, file
    return shots


def compare(root):
    originals = load(root / "before")
    updates = load(root / "after")
    assert hashlib.sha256((Path(__file__).parent / "fixture.js").read_bytes()).hexdigest() == FIXTURE
    assert len(originals) == 28 and len(updates) == 12 and updates.keys() <= originals.keys()
    assert all(originals[k] == updates[k] for k in updates if k != "14-empty-detail")
    print("Full paired screenshots:", sum(not key.endswith("-detail") for key in updates))
    print("PNG sizes and fixture match. Review visual differences manually.")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without -O")
    compare(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent)
