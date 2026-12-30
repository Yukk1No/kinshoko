"""Page budget only. Empty in-memory SQLite databases, no library access."""
import random
import sqlite3


def measure(feature, length, layout):
    rng = random.Random(14)
    with sqlite3.connect(":memory:") as db:
        db.execute("PRAGMA page_size=4096")
        db.execute(
            "CREATE TABLE cache(sha BLOB PRIMARY KEY, payload BLOB NOT NULL, "
            "proof BLOB NOT NULL, written_ms INTEGER NOT NULL)" + layout
        )
        db.execute("CREATE INDEX expiry ON cache(written_ms)")
        for start, end in [(0, 50_000), (50_000, 200_000)]:
            db.executemany(
                "INSERT INTO cache VALUES (?,zeroblob(?),zeroblob(32),?)",
                ((rng.randbytes(32), length, 1_800_000_000_000 + i // 16)
                 for i in range(start, end)),
            )
            db.commit()
            pages = db.execute("PRAGMA page_count").fetchone()[0]
            print(feature, layout.strip() or "rowid", end, length, pages * 4096)
    db.close()


if __name__ == "__main__":
    print("sqlite", sqlite3.sqlite_version)
    for kind, size in [("source", 3202), ("spatial", 80)]:
        for suffix in [" WITHOUT ROWID", ""]:
            measure(kind, size, suffix)
