import csv, math, sys
from pathlib import Path
for path in map(Path,sys.argv[1:]):
    rows=list(csv.DictReader(path.open()))
    for query in dict.fromkeys(r.get("query","strings") for r in rows):
        group=[r for r in rows if r.get("query","strings")==query]
        assert len(group)==36 and sum(r["phase"]=="warm" for r in group)==5
        data=[r for r in group if r["phase"]=="sample"]
        assert len(data)==31
        print(query, "hits",data[0].get("hits","-"),"visible",data[0]["visible"])
        for key in data[0]:
            if key.endswith("_ns"):
                samples=sorted(int(r[key])/1e6 for r in data)
                print(key[:-3],*(f"{samples[math.ceil(p*len(samples))-1]:.4f}" for p in (.5,.95)))
