#!/usr/bin/env bash
set -euo pipefail
E=$(cd "$(dirname "$0")" && pwd)
D=$(mktemp -d)
echo "$D"
git archive cd56545a64506e8a0d66035246401f47e9446e27 crates/kinshoko-core/src/{library/palette,fidelity/profiles.rs} | tar -x -C "$D"
cd "$D"
P=crates/kinshoko-core/src
cp "$P"/library/palette/{query,oklab,codec}.rs .
# Keep exact declarations and functions. Only omit the unrelated extraction path.
{
echo '#![allow(dead_code,unused_imports)]'
echo 'mod fidelity {pub mod profiles {'
sed -n '8,22p' "$P/fidelity/profiles.rs"
echo '}}'
echo 'mod palette {'
sed -e '/^\/\/!/d' -e '/^mod extract;/d' -e '/^use crate::fidelity/d' -e '/^\/\/\/ 从原图字节算出色卡/,/^}$/d' "$P/library/palette/mod.rs" | sed -E 's/^mod (query|oklab|codec);/#[path="..\/\1.rs"] mod \1;/'
cat "$E/fixture.rs"
echo '}'
sed 's/kinshoko_core::library::/crate::palette::/' "$E/astra_scan.rs"
} >main.rs
mkdir palette
rustc --edition=2024 -C opt-level=3 -C codegen-units=16 main.rs -o probe
if [[ "${1:-}" == --compile-only ]]; then exit 0; fi
./probe strings.csv >raw.csv 2>scan.log
python3 "$E/summary.py" raw.csv strings.csv | tee summary.txt
