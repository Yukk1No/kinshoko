"""Run in this directory. Check each sample, recompute nearest ranks, show tails."""
import csv
import subprocess
import sys
from pathlib import Path

expected = {"red": (84107, 56034), "pair": (36079, 23975),
            "gray": (1320, 883), "wide": (60261, 40116), "strings": (None, 56034)}


def check(root):
    raw, strings = (root / n for n in ("raw.csv", "strings.csv"))
    summary = subprocess.check_output([sys.executable, "summary.py", raw, strings])
    assert summary == (root / "summary.txt").read_bytes(), root
    groups = {}
    for path in [raw, strings]:
        with path.open() as file:
            for row in csv.DictReader(file):
                key = row.get("query", "strings")
                group = groups.setdefault(key, [])
                assert int(row["iteration"]) == len(group)
                assert row["phase"] == ("warm" if len(group) < 5 else "sample")
                assert (int(row["hits"]) if "hits" in row else None,
                        int(row["visible"])) == expected[key]
                times = {k[:-3]: int(v) for k, v in row.items() if k.endswith("_ns")}
                assert min(times.values()) > 0
                assert times["total"] == sum(v for k, v in times.items()
                                              if k not in ("total", "stream", "chunk"))
                group.append(times)
    assert groups.keys() == expected.keys()
    for name, group in groups.items():
        assert len(group) == 36
        data = sorted(enumerate(group[5:], 5), key=lambda pair: pair[1]["total"])
        print(root, name, "p50/p95/max ms", *(f"{data[i][1]['total']/1e6:.4f}"
                                           for i in [15, 29, 30]))
        if name == "strings":
            for i, t in data[-2:]:
                print("  iteration", i, "map/join/collect ns", t["map"], t["scan_join"], t["collect"])


if __name__ == "__main__":
    for folder in sys.argv[1:] or ["loaded", ".", "quiet", "release"]:
        check(Path(folder))
