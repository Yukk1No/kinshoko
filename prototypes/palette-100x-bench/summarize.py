"""Read quality() output, emit compact stage evidence. Times are milliseconds."""
import csv
import sys
from statistics import median
from pathlib import Path

groups = {}
fields = "bytes full codec linear sample kernel pixels accent shrink kernel_ref fast grid_resize grid_kernel t192 t384".split()
records = []
for line in Path(sys.argv[1]).read_text().splitlines():
    if "QUALITY " in line:
        print(line)
    if "IMAGE " not in line:
        continue
    name, *parts = line.split("IMAGE ")[1].split()
    row = dict(part.split("=") for part in parts)
    group = name[-3:] if name.startswith("large") else ("wall" if name.startswith("wall") else "gate")
    records.append([group, name] + [row[f] for f in fields])
    groups.setdefault(group, []).append({k:float(v) for k,v in row.items()})
with open(sys.argv[2], "w", newline="") as output:
    writer = csv.writer(output,lineterminator="\n")
    writer.writerow(["group","file",*fields])
    writer.writerows(records)
for group, rows in groups.items():
    print(group, len(rows))
    for key in fields:
        values = [row[key] for row in rows]
        print(key,round(sum(values),3),round(median(values),3))
    print("paired reuse median",median(r["shrink"]+r["fast"] for r in rows))
    print("downsample48 median",median(r["grid_resize"]+r["grid_kernel"] for r in rows))
