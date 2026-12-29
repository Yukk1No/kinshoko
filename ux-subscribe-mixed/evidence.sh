#!/usr/bin/env bash
# 只用 Playwright 的原始截图，保留原始 PNG 和原像素裁切。
set -eu
cd "$(dirname "$0")"
mkdir -p detail
export MAGICK_THREAD_LIMIT=2
font=$(fc-match -f '%{file}' 'Noto Sans CJK SC')
magick png/01-mixed.png -crop 1460x495+126+118 +repage -strip detail/01-selected.png
magick png/03-receipt.png -crop 1460x495+126+118 +repage -strip detail/03-collected.png
magick png/06-key-focus.png -crop 660x255+1005+1315 +repage -strip detail/06-exit.png
tmp=$(mktemp -d ./preview.XXXXXXXX)
trap 'rm -f "$tmp/a.png" "$tmp/b.png" "$tmp/c.png"; rmdir "$tmp"' EXIT
row() {
  file=$1
  geom=$2
  tile=$3
  shift 3
  frames=()
  while (( $# )); do
    frames+=("(" "png/$1.png" -set label "$2" ")")
    shift 2
  done
  magick montage -font "$font" -pointsize 23 -background '#f6f2ea' -fill '#302b46' \
    "${frames[@]}" -tile "$tile" -geometry "$geom" -gravity center -strip -depth 8 "$tmp/$file.png"
}
row a 600x375+10+10 3x1 01-mixed "01   第 2、4 页和另一件作品被选中" 02-prompt "02   确认收进私人收藏 / 质感" 03-receipt "03   未选的第 3 页也出现图库标记"
row b 910x569+10+10 2x1 04-mouse-before "04   鼠标退出前，托盘选中两页" 05-mouse-escape "05   点击退出后按 Esc，托盘仍在"
row c 910x569+10+10 2x1 06-key-focus "06   Tab 将焦点移到退出选择" 07-key-escape "07   回车退出后按 Esc，焦点留在 BODY"
magick "$tmp/a.png" "$tmp/b.png" "$tmp/c.png" -append -strip -depth 8 overview.png
