#!/usr/bin/env bash
# 只裁原图、生成对照索引，原图保持 Playwright 的 2× PNG。
set -eu
cd "$(dirname "$0")"
mkdir -p detail
export MAGICK_THREAD_LIMIT=2
crop() {
    magick "png/$1.png" -crop "$2" +repage -strip -depth 8 "detail/$3.png"
}
crop A02-light-mouse 770x245+620+1310 01-lost
crop B03-light-tab 570x234+728+1328 02-focus
crop B05-light-destination 1030x548+765+526 03-destination
crop B06-light-saved 1456x512+125+137 04-pages
crop B06-light-saved 604x218+1933+713 05-receipt
crop B11-dark-small-error 888x290+374+652 06-error
crop B13-dark-small-retry 1120x282+132+654 07-retry

font=$(fc-match -f '%{file}' "Noto Sans CJK SC")
frames=()
frame() {
    frames+=("(" "png/$1.png" -set label "${1:0:3}   $2" ")")
}
frame A01-light-selected "修复前  ·  日间选中两页"
frame A02-light-mouse "单击后托盘关闭"
frame B01-light-selected "修复后  ·  日间选中两页"
frame B02-light-mouse "单击打开「收进哪里」"
frame A03-light-tab "修复前  ·  Tab 聚焦收图"
frame A04-light-enter "回车后丢失选区"
frame B03-light-tab "修复后  ·  Tab 聚焦收图"
frame B04-light-enter "回车打开确认框"
frame A05-light-small-selected "修复前  ·  小窗选中两页"
frame A06-light-small-elsewhere "收到别处时丢失选区"
frame B07-light-small-selected "修复后  ·  小窗选中两页"
frame B08-light-small-elsewhere "收到别处时打开确认框"
frame A07-dark-small-selected "修复前  ·  夜间小窗"
frame A08-dark-small-mouse "已记住位置也未发出请求"
frame B10-dark-small-selected "修复后  ·  夜间小窗"
frame B11-dark-small-error "发出请求，模拟断网后仍选中"
frame A09-dark-tab "修复前  ·  夜间聚焦收图"
frame A10-dark-enter "回车后托盘关闭"
frame B14-dark-tab "修复后  ·  夜间聚焦收图"
frame B15-dark-enter "回车收进已记住的位置"
frame B05-light-destination "私人收藏  /  质感"
frame B06-light-saved "所选已收 2 / 2 页"
frame B12-dark-small-busy "重试中，两个收图按钮禁用"
frame B13-dark-small-retry "重试成功，底栏变为再收一次"
magick montage -font "$font" -pointsize 21 -background '#f5f2ec' -fill '#302b46' \
    "${frames[@]}" -tile 4x -geometry '458x290+9+10' -gravity center \
    -depth 8 -strip -define png:compression-level=3 overview.png
