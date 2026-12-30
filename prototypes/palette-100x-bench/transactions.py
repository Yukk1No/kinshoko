"""Isolate batch size in SQLite. Never open a real device file."""
import sqlite3
import sys
import tempfile
import threading
import time
from pathlib import Path
from statistics import median
import micro

table = """CREATE TABLE palette (
    sha BLOB PRIMARY KEY, card BLOB NOT NULL, proof BLOB NOT NULL, written_ms INTEGER NOT NULL
) WITHOUT ROWID"""
expiry = "CREATE INDEX palette_expiry ON palette(written_ms)"
prefix = b"kinshoko/original/colour-sample/v1/v2"
clock = time.perf_counter
card = micro.work(micro.wall(1)[0], "base")[1]
for proc in micro.children:
    proc.stdin.close()
    proc.wait()
# Synthetic keys to hold card size and content constant. Do not publish.
keys = [micro.sha(i.to_bytes(4, "little")) for i in range(1000)]


def connect(path):
    db = sqlite3.connect(path, timeout=0.1)
    db.executescript("pragma journal_mode=memory; pragma cache_spill=off;")
    return db


def write(db, batch):
    start = clock()
    for i in range(0, len(keys), batch):
        with db:
            db.execute("begin immediate")
            assert set(db.execute("select sql from sqlite_schema")) == {(table,), (expiry,)}
            now = time.time_ns()//1000000
            db.executemany("insert or replace into palette values(?,?,?,?)",
                           [(k, card, micro.sha(prefix+k+card), now) for k in keys[i:i+batch]])
    return 1000*(clock()-start)


def timed_read(db):
    start = clock()
    with db:
        db.execute("begin deferred")
        for k in keys:
            c, p = db.execute("select card,proof from palette where sha=?", (k,)).fetchone()
            assert len(c)==48 and micro.sha(prefix+k+c)==p
    return 1000*(clock()-start)


with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp)/"sim.sqlite"
    db = connect(path)
    db.executescript(table+";"+expiry)
    print(sqlite3.sqlite_version)
    for batch in [1, 16, 64, 512]:
        times = []
        reads = []
        for _ in range(5):
            with db:
                db.execute("delete from palette")
            times.append(write(db,batch))
            reads.append(timed_read(db))
        print(batch, round(median(times),3), round(median(reads),3),flush=True)

    ready = threading.Event()

    def occupy():
        other = connect(path)
        other.execute("begin immediate")
        ready.set()
        time.sleep(0.03)
        other.rollback()
        other.close()

    thread = threading.Thread(target=occupy)
    thread.start()
    ready.wait()
    start = clock()
    db.execute("begin immediate")
    print("begin under 30ms injected contention", round(1000*(clock()-start),3))
    db.rollback()
    thread.join()
    db.close()
