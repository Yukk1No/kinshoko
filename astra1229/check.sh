#!/bin/bash
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/.."
tmp=$(mktemp -d "$here/.check-XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
cp -R src scripts/check.mjs package.json tsconfig.json vite.config.ts "$tmp/"
mkdir "$tmp/scripts"
cp --parents crates/kinshoko-core/tests/fixtures/command-errors.json src-tauri/tauri.conf.json "$tmp/"
mv "$tmp/check.mjs" "$tmp/scripts/"
ln -s "$PWD/node_modules" "$tmp/node_modules"
cp "$here/source/search/SearchBox.summary.test.tsx" "$tmp/src/search/"
if [ "${1:-}" = red ];then
 cd "$tmp"
 npm run check -- SearchBox.summary
else
 cp -R "$here/source/." "$tmp/src/"
 cd "$tmp"
 npm run check -- src/search/ --maxWorkers=2
 npm run typecheck
fi
