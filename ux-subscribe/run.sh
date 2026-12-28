#!/usr/bin/env bash
# 在基线隔离副本的 ux-subscribe 目录中运行。需要 npm ci --ignore-scripts 及 Python Playwright、Chromium 和 ImageMagick。
set -eu
cd "$(dirname "$0")"
test -x ../node_modules/.bin/vite
test -z "$(ss -H -ltn 'sport = :14732')"
node server.mjs &
pid=$!
finish() {
 if kill -0 "$pid" 2>/dev/null; then kill -TERM "$pid"; fi
 wait "$pid" || :
 ss -ltnp 'sport = :14732'
}
trap finish EXIT
for i in {1..100}; do
 if ss -ltnp 'sport = :14732' | grep -F "pid=$pid,"; then break; fi
 kill -0 "$pid"
 sleep .1
done
ss -ltnp 'sport = :14732' | grep -F "pid=$pid,"
python -u walk.py
bash evidence.sh
