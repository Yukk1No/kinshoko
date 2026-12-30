# Palette bench · bf21cfbd

Run from the repository root. Needs git history for the pinned base, tar, Rust 1.100, Python 3.12 with NumPy and Pillow. No input from an artist library. The archive must be a new directory. Use a fresh temporary directory for every trial. The working tree's production files are never edited.

```bash
set -eu
p="$PWD/prototypes/palette-100x-bench"
tmp=$(mktemp -d)
export INPUTS="$tmp/images"
python "$p/inventory.py"
python "$p/fixtures.py" "$INPUTS"
python "$p/prepare.py" "$tmp/tree"
python "$p/guards.py" "$tmp/tree"
python "$p/kernel.py" "$tmp/tree"
python "$p/micro.py" "$tmp/tree" "$INPUTS"
python "$p/scale.py" "$tmp/tree" "$INPUTS"
python "$p/transactions.py" "$tmp/tree" "$INPUTS"
cd "$tmp/tree"
cargo test --locked --release -p kinshoko-core --test measure quality -- --exact --nocapture > "$tmp/stages.log"
python "$p/summarize.py" "$tmp/stages.log" "$tmp/stages.csv"
cargo test --locked --release -p kinshoko-core --test measure -- --nocapture --test-threads=1
cargo test --locked --release -p kinshoko-core --lib library::palette fidelity::render::sample -- --test-threads=1
```

The last command intentionally tests lossy variants against unchanged expectations. Inspect named failures. To run the original suite alone, omit guards.py. The quality test uses the same native source in the full Cargo build. The recorded extraction-only run used a smaller Rust test crate at opt-level 2, thin LTO, with only meter, fidelity and library/palette from the instrumented archive. It omitted gate::prepare and the library import types, and called library::palette::compare on INPUTS. Different optimizations and CPU contention affect absolute time. No WorkspaceSession numbers are claimed from that run.

* measure.rs appends tests to the fixture from palette_fill.rs in the disposable tree. Run serially because counters are process-global. TASK measures initial start and run separately with an empty notice callback. FILL clears only the temporary device table, retains the warm session, calls fill_palettes directly, and checks read_palettes against the first run. PACK includes thumbnail access and extraction. REOPEN uses a fresh session. No GUI or event transport.
* Stage times are milliseconds. linear includes codec. kernel includes pixels and accent. original includes input and hash1. publish includes write and gate work. Lock counters measure acquisition including uncontended overhead, not all OS locks. Worker sums overlap. quality.txt lists hit count, lost, gained, nonempty baseline queries, same first hit, baseline top-five slots, shared slots, identical ordered lists.
* micro.py is a separate proxy restricted to the generated opaque input dimensions. It uses a pipe to the compiled Rust kernel. MICRO columns after file, n, workers, mode and batch are elapsed, read, two hashes, decode, sample, kernel, write, readback (ms). Readback is outside elapsed. The Pillow thumbnail includes generation and draft uses 160×90 for integer-ratio sampling. Prefer native stages.csv for comparing image paths. Never mix cards from either experiment into a real cache.
* transactions.py isolates SQLite write batches, then SELECT and proof checks. Keys are synthetic. jpeg.txt holds each full/draft median in milliseconds. No sample image bytes or database files are tracked.
