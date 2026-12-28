#!/usr/bin/env bash
# Argument is the disposable directory printed by replay.sh, NOT a checkout.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "${1:?pass the isolated directory from replay.sh}"
test ! -e .git
test -f results/lock.sha256
sha256sum -c results/lock.sha256
cmp "$here/astra_flow.rs" crates/kinshoko-core/examples/astra_flow.rs
test ! -e crates/kinshoko-core/examples/astra_extra.rs || cmp "$here/astra_extra.rs" crates/kinshoko-core/examples/astra_extra.rs
cp "$here/astra_extra.rs" crates/kinshoko-core/examples/
export CARGO_PROFILE_RELEASE_LTO=false
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
cargo build --locked --release -j4 -p kinshoko-core --example astra_extra
"$CARGO_TARGET_DIR/release/examples/astra_extra" | tee results/extra.log
sha256sum -c results/lock.sha256
