"""Validate the checked-in evidence and line budgets without building the application."""
import csv
from pathlib import Path
import subprocess
import sys
from collections import Counter

here = Path(__file__).resolve().parent
root = here.parents[1]
plan = (root / "docs/v1.3.2/palette-100x-perf-and-slim-plan.md").read_text()
inventory = subprocess.check_output([sys.executable,here / "inventory.py"],cwd=root,text=True)
assert inventory.splitlines()[-1] == "total 4512 5636"
rows = [line.split("|") for line in plan.splitlines() if line.startswith("| `")]
assert len(rows)==26
assert [sum(int(row[i]) for row in rows) for i in (2,3,4)]==[4512,3860,2256]
for line,row in zip(inventory.splitlines(),rows[:-1]):
    path,n,_ = line.split()
    assert path.removeprefix("crates/kinshoko-core/src/")==row[1].strip(" `")
    assert int(n)==int(row[2])
with (here/"stages.csv").open() as stream:
    stages=list(csv.DictReader(stream))
assert Counter(r["group"] for r in stages)=={"gate":38,"wall":64,"jpg":8,"png":8}
for group in ["jpg","png","wall"]:
    times=[r for r in stages if r["group"]==group]
    total=sum(float(r["full"]) for r in times)
    assert f"{total:.2f}" in plan
    for field in ["t192","t384"]:
        assert f"{total/sum(float(r[field]) for r in times):.2f}×" in plan
assert "reuse n=118 exact=118" in (here/"quality.txt").read_text()
failed=[l for l in (here/"guards.txt").read_text().splitlines() if l.endswith(" FAILED")]
assert Counter(line.split("::")[2] for line in failed)=={"thumb192":3,"thumb384":3,"grid48":3}
for row in (here/"scale.txt").read_text().splitlines():
    assert f"{float(row.split()[6])/1000:.3f}" in plan
print("OK: inventory, budgets, stage totals, guard failures and scaling")
