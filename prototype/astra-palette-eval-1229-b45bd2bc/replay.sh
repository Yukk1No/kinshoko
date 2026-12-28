#!/usr/bin/env bash
# Run from the repository root. Only the temporary archive is edited.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
base=cd56545a64506e8a0d66035246401f47e9446e27
work=$(mktemp -d)
echo "isolated run in $work"
git archive "$base" | tar -x -C "$work"
cd "$work"
export CARGO_PROFILE_RELEASE_LTO=false
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$work/target}"
mkdir -p crates/kinshoko-core/examples results
cp "$here"/astra_{scan,flow}.rs crates/kinshoko-core/examples/
# Add a fixture constructor to this disposable copy only, no changes to production functions.
cat "$here/fixture.rs" >>crates/kinshoko-core/src/library/palette/mod.rs
sha256sum Cargo.lock >results/lock.sha256
rustc --version
cargo --version
cargo build --locked --release -j4 -p kinshoko-core --example astra_scan --example astra_flow
sha256sum -c results/lock.sha256
cd results
bin="$CARGO_TARGET_DIR/release/examples"
"$bin/astra_flow" >flow.log 2>&1
"$bin/astra_scan" strings.csv >raw.csv 2>scan.log
python3 "$here/summary.py" raw.csv strings.csv | tee summary.txt
cat scan.log flow.log
