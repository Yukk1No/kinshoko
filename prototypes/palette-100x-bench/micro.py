"""Independent sRGB lane. Pipe transport is included in wall, never counted as Rust CPU."""
import io
import hashlib
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import local
from PIL import Image

exe = Path(sys.argv[1]).resolve() / "micro/main"
root = Path(sys.argv[2])
clock = time.perf_counter_ns
sha = lambda b: hashlib.sha256(b).digest()
state = local()
children = []


def work(path, variant):
    if not hasattr(state, "child"):
        state.child = subprocess.Popen([exe], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        children.append(state.child)
    proc = state.child
    t = clock()
    data = path.read_bytes()
    read = clock()-t
    t = clock()
    key = sha(data)
    assert sha(data) == key
    identity = clock()-t
    t = clock()
    image = Image.open(io.BytesIO(data))
    if variant == "draft":
        image.draft("RGB", (480, 270))
    image.load()
    decode = clock()-t
    if variant == "thumbnail":
        image = image.resize((384,216),Image.Resampling.LANCZOS)
    # DCT -> 480x270 isn't an integer multiple of 192. Use 160x90 in this proxy.
    step = image.width // (160 if variant == "draft" else 48 if variant == "tiny" else 192)
    proc.stdin.write(struct.pack("<IIII",*image.size,step,int(variant != "base")))
    proc.stdin.write(image.tobytes())
    proc.stdin.flush()
    card, sample, kernel = struct.unpack("<48sQQ",proc.stdout.read(64))
    return key, card, (read,identity,decode,sample,kernel)


def compare(name,pairs):
    result = subprocess.run([exe,name],input=b"".join(a+b for a,b in pairs),check=True,
                            stdout=subprocess.PIPE)
    print(result.stdout.decode().strip(),flush=True)


def bench(paths,workers,variant,batch=16):
    with tempfile.TemporaryDirectory() as d, sqlite3.connect(Path(d)/"device.sqlite") as db:
        db.executescript("""pragma journal_mode=MEMORY; pragma cache_spill=off;
        create table palette(sha blob primary key,card blob not null,proof blob not null,
        written_ms integer not null) without rowid;
        create index palette_expiry on palette(written_ms);""")
        rows = []
        write = 0
        start = clock()
        with ThreadPoolExecutor(workers) as pool:
            for i in range(0,len(paths),batch):
                part = list(pool.map(lambda p:work(p,variant),paths[i:i+batch]))
                t = clock()
                with db:
                    db.execute("begin immediate")
                    db.executemany("insert into palette values(?,?,?,?)",
                                   [(k,c,sha(b"kinshoko/original/colour-sample/v1/v2"+k+c),
                                     time.time_ns()//1000000) for k,c,_ in part])
                write += clock()-t
                rows.extend(part)
        elapsed = clock()-start
        times = [sum(a)/1e6 for a in zip(*(row[2] for row in rows))]
        t = clock()
        for k,c,_ in rows:
            got, proof = db.execute("select card,proof from palette where sha=?",(k,)).fetchone()
            assert got==c and proof==sha(b"kinshoko/original/colour-sample/v1/v2"+k+got)
        hot = clock()-t
        print("MICRO",paths[0].name,len(paths),workers,variant,batch,
              *(round(v,4) for v in [elapsed/1e6,*times,write/1e6,hot/1e6]),flush=True)
        return [c for _,c,_ in rows]


def wall(n):
    return [root/f"wall{i}.{'png' if i%5==0 else 'jpg'}" for i in range(n)]


if __name__ == "__main__":
    try:
        for ext in ["jpg","png"]:
            paths = sorted(root.glob(f"large[0-7].{ext}"))
            ref = bench(paths,1,"base")
            for mode in ["fast","draft","tiny","thumbnail"]:
                if mode=="draft" and ext=="png":
                    continue
                compare(ext+mode,list(zip(ref,bench(paths,1,mode))))
        for n in [1,100,1000]:
            paths = wall(n)
            ref = bench(paths,1,"base")
            assert ref == bench(paths,4,"fast")
            if n == 100:
                for mode in ["thumbnail","tiny"]:
                    compare(mode,list(zip(ref,bench(paths,1,mode))))
    finally:
        for p in children:
            p.stdin.close()
            p.wait()
