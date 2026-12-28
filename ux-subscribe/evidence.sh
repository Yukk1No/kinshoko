#!/usr/bin/env bash
# 只截取原图区域。总览为独立原始截图按编号缩小排版，未重绘界面。
set -eu
mkdir -p detail
convert png/04-selected.png -crop 1440x500+122+112 +repage detail/04-pages.png
convert png/04-selected.png -crop 564x195+730+1380 +repage detail/04-dock.png
convert png/05-mouse.png -crop 740x264+635+1316 +repage detail/05-dock.png
convert png/06-focus.png -crop 560x256+733+1326 +repage detail/06-focus.png
convert png/10-destination.png -crop 1016x548+770+525 +repage detail/10-dialog.png
convert png/11-saved.png -crop 624x876+1920+99 +repage detail/11-receipt.png
convert png/14-failed.png -crop 742x207+1138+1220 +repage detail/14-failure.png
montage -limit thread 2 -depth 8 -filter Box -font DejaVu-Sans -pointsize 19 -background '#eeeeee' -fill '#2c2844' -set label '%t' png/*.png -tile 4x -geometry '448x300+9+10' -depth 8 -define png:compression-level=2 overview.png
