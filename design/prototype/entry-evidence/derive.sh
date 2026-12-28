#!/bin/sh
# Lossless 1:1 crops in physical pixels. Only the overview is scaled.
set -eu
cd "$(dirname "$0")/proof"
for state in before after; do
  convert "$state/desktop.png" -crop 960x288+848+640 +repage -strip "$state/detail.png"
done
montage before/desktop.png after/desktop.png before/small.png after/small.png \
  -background '#eeeae5' -tile 2x2 -geometry '620x390+6+6' -gravity center -strip overview.png
sha256sum before/*.png after/*.png flow/*.png overview.png > SHA256SUMS
