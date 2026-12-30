# 画师卡布局：2× 改前 / 改后

改前是 `origin/main` `bf21cfb`，改后是 `fix/pixiv-artist-card-layout`。两边都是真实的 `PixivHome`，用同一份样本数据在云端 Chromium 里截的；画和头像是生成的示意图，不是真实作品。没有在 Windows 的 WebView2 里截。

- `page-before.png` / `page-after.png`：整页
- `01-day.png`：日间，未订阅、已订阅、长画师名、未关注、检查失败、没有作品、图库已移除
- `02-night.png`：夜间，含 160 px 窄卡
- `03-narrow.png`：160 px 窄卡
- `04-states.png`：悬停、键盘焦点、正在订阅、订阅完成、多选
- `05-english.png`：英文
- `06-search-list.png`：全站搜索的画师卡、列表模式
