# SELECT-1229　哪些页会被收进来

[先盲看](shots/blind.png)　[独立答案](ANSWER.md)　[三版总览](shots/overview.png)　[最初判断](BASELINE.md)　[复现](REPLAY.md)　[原始记录](run.log)

**原样全景能靠外框认出来，单看勾不可靠。** 最明显的是日间选第一张再按 Tab。第二张只有焦点，两张却都有粉系外框和勾。建议先试 T，右上空圈表示还可以选，只有已选才画勾。更优先的独立问题是订阅托盘底部的收图按钮可能在按下时就消失。视觉改动无法修复这个问题。

## 按画师的动作核对

基线为 git fetch origin main 的 cd56545a64506e8a0d66035246401f47e9446e27，17:53 UTC 再查 main 相同。初始 work 为 6c55a298、干净，唯一工作树。远端查不到指定分支后新建 proto/astra-select-1229。GitHub 只读检索当时 5 个开放 PR 的标题未见同题，未查逐文件锁。没有 Vercel CLI，Board 未核验。只有本会话，persistent 已启用，无法核验具体模型。impeccable 用禁止下载的探测模式未获得引擎上下文，直接读 PRODUCT.md，根目录没有 DESIGN.md，按 polish 和 craft-floor 做现状、分级、实拍与回归。先写 BASELINE.md，再读 [#1535 原文](https://github.com/Yukk1No/kinshoko/pull/1535)、规范与历史。

使用真实 App variant=now，桌面 1280×800，最小 640×480（tauri.conf.json），补充 900×580 和 1100×620。Linux 无头 Chromium 156，中文，DPR 2，应用缩放 100%。一个新 profile，一个浏览器串行。24 张确定性合成湖景，第一排依次是浅天空、夜山、红色晚霞、青绿天空。L1 图片 p1 至 p4 的完整 ID 有 -900x900 后缀。图集第一摞为这四页。订阅作品 701 同图同序，整件已在 pixiv 收藏，只有源页 1（人读第 2 页）已进 L1。所有结果只到模拟 IPC。没有真实保存、登录、联网取图或原生钉窗。

**场景 3/3。直接调用 CardCheck 的生产文件实跑 3/4**，WallCard、PixivWallCard、PixivStack，未跑 CaptureTile。按下表列出的选择与提交路径实跑 **7/9**，含复现失败的入口，不把它计作成功。分母限于本次对照，不代表全产品。

|入口|实际结果与差异|
|---|---|
|普通墙勾选后点钉住|三版都按墙序请求 L1 的 p1、p3。点击角标不打开大图。|
|图集左上张数展开，选两页后点钉住|三版最小窗同样请求 p1、p3。滚出第一张后仍保留。|
|合起的图集和下一格 Ctrl 多选后按 P|T 请求封面 p1 和 p5。图集并非所有操作都取四页。按 imageSets.ts:28–39，整理、删除等展开各页，钉图取封面。未执行删除。|
|图集 Shift 范围、Ctrl 去掉中间页后按 P|T 选区 p1、p3，焦点在刚取消的 p2。按 P 实际只请求 p2，选区同时转成 p2。移开指针复测相同。Ctrl+A 在托盘选满四页，Esc 清空。|
|订阅托盘 Dock 鼠标收图|M 已选 2 页。按下后托盘消失，释放时命中“我的收藏”所在位置，未见收图 IPC，也没有证据表明执行了收藏。|
|同一按钮 Enter|M 先将焦点定位到按钮，再由 Playwright 发 Enter。日志中 keydown 时 4 页仍在，随后 pointerdown，结束 0 个托盘页，未提交。真实 Tab 走卡片另见 tab 图。|
|订阅第 3 页右键收进图库|M、Q、T 均取得同一结果。确认工作参考、未归类。work.id=701，kind=pages，pages=[0,2]，again=false。第 2 页原已收，第 4 页未选。|
|订阅详情栏按页收图|未实跑。|
|订阅查看器单页收图|未实跑。|

## 逐图观察

|2× 实拍|原样|加号|空圈|
|---|---|---|---|
|日间墙|[M](shots/M-wall.png)|[Q](shots/Q-wall.png)|[T](shots/T-wall.png)|
|第一张已选，Tab 到第二张|[M](shots/M-tab.png)|[Q](shots/Q-tab.png)|[T](shots/T-tab.png)|
|夜间订阅|[M](shots/M-feed.png)|[Q](shots/Q-feed.png)|[T](shots/T-feed.png)|
|四页原始局部|[M](shots/M-detail.png)|[Q](shots/Q-detail.png)|[T](shots/T-detail.png)|
|浏览器去色|[M](shots/M-gray.png)|[Q](shots/Q-gray.png)|[T](shots/T-gray.png)|
|最小窗图集|[M](shots/M-small.png)|[Q](shots/Q-small.png)|[T](shots/T-small.png)|

每张都用 view_image 看过。墙 scrollTop 0、订阅 14、窄图集 498。Q 日间初拍偏了 12，已回到 0 重拍。窄窗 T 的滚动条尚可见，三版图像位置一致。局部由浏览器直接 clip。盲看和总览是浏览器引用原始 PNG 的两张页面截图，网页中可点原图。盲看只放代号，未做真人测试。

- [移开](shots/rest.png) → [悬停](shots/hover.png) → [首选](shots/first.png) → [焦点](shots/focus.png)。第二张暗图上白勾醒目。第一张已选后移开，其余角标隐去。Tab 后两道框几乎相接。Space 改为只选第二张，重复仍是第二张。此时只看边框或勾容易把两页都算上。
- **M** 全景外框给出的数量与 Dock 吻合。日间下排重复白勾，夜间第 4 页深底浅勾也像完成状态。去色时尚有外框与明暗。**Q** 横竖笔画很容易认，键盘焦点处能看出还可加选，整墙却像每张都有添加操作，订阅尤其容易联想到立即入库。**T** 闭合圆和折线在去色时仍有区别，右上与左下书脊不会互换含义。缺点是圆底里又有一圈，密集时偏重，初见可能理解成单选。窄窗三版只看得到第 3 页的完整选中态，右下浮控件挤到下一页的选择角附近，不能靠换图形找回屏外内容。
- 我的取舍是理解结果 T 优先，动作提示 Q 更强，点击难度按实测尺寸相同，画面上偏好 T 的空心留白。没有测量认知速度或误点率。[封面](shots/cover.png) 左上 4、左下 1/4、右下心形各司其职。托盘中书脊才是该页已收。第 2 页深色林木上的小书脊容易漏看。[长标题确认](shots/destination.png) 能看清作品和目的地，但没有列出所选页号。
- [加载](shots/pending.png) 为切页初段，[空结果](shots/empty.png) 单独重进空数据后出现搜画师。第一次放行请求仍显示正在读取，未当作空结果。T 在 900×580 再点第 3 页取消、补选，模拟返回 failed=2，[失败](shots/failure.png) 右下报错且两页仍选中。再次右键收图沿用目的地，仍提交 [0,2]，[恢复](shots/recovered.png) 前三页左下都有书脊，仅 1、3 有勾。原失败提示短时仍在文字记录里。未验证部分失败、撤销真实写入、过期登录、慢回复跨页、安全模式切换。
- [快捷键前](shots/key-target.png) 鼠标移开后 p2 的焦点没有明显提示。此时右上只解释选区，无法保证 P 使用该选区。详见 run.log 最后两组 pin_reference。

## 改动优先级与撤回

1. **功能问题，另案处理。** 订阅应在收图前保持页身份。src/pixiv/usePixivTray.ts:27,149 把 .pw-dock 列为外部区域。compass/CompassDock.tsx:334,380 将页选择栏放在其中。src/wall/core/useWallInteractions.ts:264–291 在捕获期关闭并裁剪选区，早于 src/ui/Dock.tsx:219 的 click。顶部捕获日志也显示按钮在 pointerdown 分发时已脱离 Dock。右键正常，有别于样例缺回复。建议只在订阅调用侧区分页选择栏和导航栏，先写真实按下、松开和 Enter 回归，验证恰好一次提交、取消和导航关闭。没有改动顶层交互。
2. **视觉困惑，本分支只试这一项。** src/ui/CardMarks.tsx:68–69,97–110 共用 checked，替换原无条件 CHECK_ICON。src/ui/CardMarks.test.tsx:58–70 验证按钮身份、语义和图形差异。测试能识别两态相同，无法判定哪个图形更易懂。src/wall/WallCard.tsx:272、pixiv/PixivWallCard.tsx:122、pixiv/PixivStack.tsx:195 共用，截图栏和回收站也会受视觉影响，发布前需补看。没有改样式、事件、快捷键或文案。撤回 2057eb45 即可移除实现和测试，另删 design/prototype/select-1229 整个取证目录即可清理实验，不留开关。
3. **可预判性风险。** 图集 P 的焦点优先符合 src/wall/Wall.tsx:496–501、wallInteractions.ts:47–61 和 core/useWallInteractions.ts:304–314 的选择规则。建议先核对是否要提示作用对象，回归焦点内、外及误取消，不改变键义。订阅页号转换见 PixivWall.tsx:132–145,170–183 与 useCollect.ts:54。图集、多选页和整件收藏不可混算。

## 约束与实测范围

对照 design/ui-system 的 corner-marks、image-sets、visual-and-motion、icons、interface-text-rules 和提交 12e45df6、f914f057、75df818c。#1535 保留 88% 纸面、22/28 px、高光和最窄封面的让位规则。三版实测右上按钮 22×22、距上和右 8、图形 12。未选走 --mark-flat 和 --ink-3，已选走 --accent、--on-accent 和专用顶部高光，日间 RGB 224/118/143、夜间 227/179/79。src/ui/card-marks.css:51–84,161–182 的浮起、动作隐藏和强调色未改。没有重测 #1535 的多字体、96×40 和非整数缩放矩阵。

前端定向先红 1/4，Q、T 各 21/21。T 的 typecheck、Biome、命令名核对与扩展定向 106/106 通过（包含此前用例，不相加）。全量 npm run check 会纳入 scripts 下 CDP，按委托未跑。无 Rust、打包或 Windows WebView2 验证。连接仅本地 Vite 127.0.0.1:14629 PID 1116，浏览器 PID 1183。早期缺 desk_reference_groups、artist_directory_read、artist_directory_sync、subscription_old_images，补齐后取比较图。没有记录到 pageerror。首次等待全部动画曾阻塞，恢复同一 Playwright 连接后改用帧同步。浏览器已关、临时 profile 删除、端口释放，两个已退出的 Chromium 子进程 1202、1204 由 PID 1 待回收。
