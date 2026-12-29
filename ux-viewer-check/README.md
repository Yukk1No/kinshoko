# 独立查看器标题复测

从图库、订阅和截图打开查看器，实际走通 **3/3** 个入口。改前、改后各检查 100 个状态。这里有 26 对整窗原图、12 张色卡实验图、8 张窄窗复拍，共 72 张 2× PNG。均为真实 App 的无头浏览器截图，按原图逐张看过。文中尺寸为 CSS 像素，色卡取样框单独标注设备像素。

- 改前取自 `origin/main` 的 `48b4ac36dcae361c90c71d71d8790c1907ab4ee6`。改后为 [业务提交 20b6e7b9](https://github.com/Yukk1No/kinshoko/commit/20b6e7b98d7a4c01e544dfd03799e96fb8600afa)，直接基于该主线提交，只有查看器的 4 个生产文件及 2 个测试。
- 对照 [原型 efdb09c4](https://github.com/Yukk1No/kinshoko/tree/efdb09c463f3920c1483cf858d554e2c3224cea6/ux-viewer)。6 个文件与获批版本逐字节相同。业务提交的 `git diff --full-index HEAD^ HEAD` 与[原始补丁](../ux-viewer/viewer.patch) 的 SHA-256 都是 `fd47a5200227a0a58635cae70cfc2c1e19cf414d594fa3ddb3be4197fd3b20e0`。本目录仅作复测，原目录未改。
- [逐对核验结果](proof.json)给出导航、图像、标题以外的像素差、各组回程、命令集合、色卡实验和源码摘要。每组 JSON 记录输入摘要、实际前端调用、关键状态和原图 SHA-256。只有样例数据，未接账号、真实图库或原生后端。

## 看图

先看顶栏左侧，再看正中的全墙顺序。长标题里最能区分相邻画面的页号原先在省略部分。现在即使作品名前半段相同，仍可以在翻页后直接核对当前页。位置、字号、纸面、导航和图像主体保持原样。中英切换只改界面语言，原始画名相同。

| 状态 | 简体中文 | 英文 | 肉眼核对 |
| --- | --- | --- | --- |
| 1280×800 订阅 | [前](before/work-1280-cn.png) · [后](after/work-1280-cn.png) | [前](before/work-1280-en.png) · [后](after/work-1280-en.png) | 左上保留第 2 页，中央仍为 5 / 6。 |
| 1280×800 可见两页 | [前](before/original-12-cn.png) · [后](after/original-12-cn.png) | [前](before/original-12-en.png) · [后](after/original-12-en.png) | 只有原作第 1、12 页可看。第二张显示第 12 页或 page 12，顺序仍为 2 / 2。 |
| 640×480 订阅 | [前](before/work-640-cn.png) · [后](after/work-640-cn.png) | [前](before/work-640-en.png) · [后](after/work-640-en.png) | 左侧保留作品名开头和页号。[末页](after/last-640-cn.png)随翻页换到第 3 页。 |
| 714×560 展开详情 | [前](before/details-714-cn.png) · [后](after/details-714-cn.png) | [前](before/details-714-en.png) · [后](after/details-714-en.png) | 原来只能看见“山…”，现在旁边还能读到页号，和右侧详情一致。 |
| 900×560 详情末页 | [前](before/end-900-cn.png) · [后](after/end-900-cn.png) | [前](before/end-900-en.png) · [后](after/end-900-en.png) | 左侧只留第 3 页或 page 3，无半个字或孤立标点。末张提示、6 / 6 和不可用的下一张按钮仍在原位。 |
| 714×620 图库详情 | [前](before/file-info-714-cn.png) · [后](after/file-info-714-cn.png) | [前](before/file-info-714-en.png) · [后](after/file-info-714-en.png) | 返回箭头右侧原来只能看到 `002.p` 和一点残笔，改后读全 `_p1002.png`。 |
| 970×620 图库详情 | [前](before/file-info-970-cn.png) · [后](after/file-info-970-cn.png) | [前](before/file-info-970-en.png) · [后](after/file-info-970-en.png) | 标题可用宽度从 40 增至 80，容纳宽 73.31 的尾缀。扩展名末尾完整。 |
| 986×620 图库详情 | [前](before/file-info-986-cn.png) · [后](after/file-info-986-cn.png) | 同宽也查了布局 | 原来前段还分到 2.41 像素，留下短竖笔。现在前段宽度为零。 |

[中文作品悬停](after/work-tip-cn.png)、[英文末页悬停](after/end-tip-en.png)、[英文文件名悬停](after/file-tip-en.png)都能看到完整原文。标题矩阵共 86 个状态，74 处标题可见，逐一核过无障碍树中的全文（忽略分段空白），其中 10 次真实鼠标悬停。其余 12 处遵循原有收起规则。例如 [640×480 展开订阅详情](after/details-640-cn.png)时，右侧详情给出页号，不在顶栏挤入第二份。没有改隐藏规则、提示组件或拖窗语义。

26 对常规截图中有 25 对在标题框外逐像素一致。首轮 640×480 详情有 72 个差异像素，分别落在右侧“看明度”和“在 pixiv 打开”两枚 SVG 的边缘（54、18）。色卡和画面主体相同。保留了[原始改前](before/details-640-cn.png)、[原始改后](after/details-640-cn.png)及[两次](repeat1/details-640-cn.png)[复拍](repeat2/details-640-cn.png)。用 [order.mjs](order.mjs) 固定指针、图、焦点、倍率、页序和操作顺序，结果如下。

| 640×480，24%，5 / 6 | 基线 | 改后 | 整窗差异像素 |
| --- | --- | --- | --- |
| 展开详情再缩窗 | [前](order/before/open-first.png) | [后](order/after/open-first.png) | 0 |
| 缩窗再展开详情 | [前](order/before/resize-first.png) | [后](order/after/resize-first.png) | 0 |
| 后一路再放大到 1040×680，缩回原宽 | [前](order/before/back-to-640.png) | [后](order/after/back-to-640.png) | 0 |

单在基线或改后，前两种操作顺序各能重现相同的 72 个像素差。第三种回到第一种结果。能确认差异可独立于标题出现，未定位浏览器内部的绘制原因。

## 两组色卡为什么不同

[旧脚本](../ux-viewer/flow.mjs)第 151–153、205–208 行等的是当时的动画及色卡外框。`src/library/usePalette.ts:25–49` 先异步读取缩略图。`src/library/stroke/strokePainter.ts:48–64` 在工作线程画色卡，`ColorStroke.tsx:81–93,181–193` 将位图贴到画布，收到绘制结果后才标记 `data-on`。`src/shell/inspector-specimen.css:106–120` 和 `src/styles/tokens.css:180–182` 让这一层以 `cubic-bezier(0.2, 0.8, 0.2, 1)` 从透明淡入 200 毫秒。外框可见时这段动画可能尚未开始。

**稳定帧。** 用 [palette.mjs](palette.mjs) 和 [steps.mjs](steps.mjs) 在各自的新浏览器配置中重走同一条路线。逐组核对相同的输入哈希、解码尺寸 2400×1600、倍率和指针。等 `canvas[data-on]` 出现，检查没有忙碌、悬停、焦点或未结束的过渡，计算透明度为 1。在独立画布副本读取 RGBA，跨帧及截图前后都相同。`measurement.json` 记录了 `transitionrun` 和 `transitionend`。取样框按左上角 x、y、宽、高列出，单位为 2× 原图像素。

| 图 | 条件与取样框 | 基线 A / B | 改后 | 结果 |
| --- | --- | --- | --- | --- |
| 07 订阅 | 夜间 1040×680，作品 43 第 2 页，5 / 6，55%，指针 (350,338)，框 (1472,356,560,96) | [A](palette/a/07-details.png) · [B](palette/b/07-details.png) | [最终](palette/final/07-details.png) | A 与 B 整窗相同。改后只在标题内有 1789 个像素不同，色卡差 0。 |
| 18 图库 | 日间 1440×900，p3，3 / 36，67%，指针 (692,411)，框 (2272,368,560,96) | [A](palette/a/18-info.png) · [B](palette/b/18-info.png) | [最终](palette/final/18-info.png) | A 与 B 整窗相同。改后只在标题内有 1030 个像素不同，色卡差 0。 |

**只改取帧时点。** [seek.mjs](seek.mjs) 全程运行在未改标题的基线上。估计旧图相对于纸底和稳定帧的 RGB 比例，选择相近的 60 Hz 帧。捕获原生 opacity 过渡后暂停它，调整 `currentTime`，截图后恢复到结束。未修改 CSS、颜色、画布内容或截图。下面是能重现旧图的时点，旧脚本没有记录实际取帧时戳。

| 图 | 原型旧图 | 基线重放 | 毫秒 / 计算透明度 | 与相应旧图的色卡差 |
| --- | --- | --- | --- | --- |
| 07 前 | [旧](../ux-viewer/before/07-details.png) | [重放](palette/seek/07-details-before.png) | 66.67 / 0.858149 | 0 |
| 07 后 | [旧](../ux-viewer/after/07-details.png) | [重放](palette/seek/07-details-after.png) | 116.67 / 0.967941 | 0 |
| 18 前 | [旧](../ux-viewer/before/18-info.png) | [重放](palette/seek/18-info-before.png) | 83.33 / 0.912195 | 0 |
| 18 后 | [旧](../ux-viewer/after/18-info.png) | [重放](palette/seek/18-info-after.png) | 50.00 / 0.767284 | 0 |

07 两次旧截图相差 42,477 个色卡像素，18 相差 40,128 个。保持原有标题，仅在淡入过程取不同帧即可逐像素重现四块旧色卡。两次稳定复验也排除了本次标题调整使这两个样本最终颜色改变的情况。色卡实现未动。

## 入口与回程

1. **图库**。双击 p1，鼠标点两次下一张，进入 p2 所在图集的 p3，按 I 展开详情，切换宽度，再点左上返回。焦点落在图集封面 p2。另从滚动后的 p18 进入，Tab 到返回按钮，第一次 Esc 收起提示，第二次 Esc 退出。焦点回到 p18，墙的滚动位置前后均为 208。
2. **订阅**。双击作品 43，再双击托盘第 2 格。滚轮放大，左右翻页后倍率恢复 76%，等待控制层淡出，缩到 640，按 I 展开详情，切到第 3 页，再按右键验证末页不前进。关详情并按 Esc，回到第 3 格 `following:43:p2`。作品 42 另测只显示原作第 1、12 页的情况，左右来回，回程为 `following:42:p1`。
3. **截图**。从截图格按空格打开，1 切原尺寸，H 翻转，I 与右方向键不引入导航或详情，H、0 还原，空格退回同格。缩到 640×480，打开后用 Ctrl+B 收栏，Esc 回到截图入口。[常规](after/capture-1280.png)和[窄窗](after/capture-640.png)都保留原时间标题。

**失败与撤销。** 在 1000×620 给图库原图和订阅原图各返回一次无效样例 PNG。[提示](after/library-error.png)出现后点重试成功，图库迟到的 p2 错误未盖住 p3。故障是主动注入的。另用内存样例删除 p1，观看 p2 时从 [1 / 35](after/trash-undo.png) 点撤销恢复至 2 / 36，再点上一张回到 p1 的 1 / 36。两版都只发出一次删除和一次恢复。另案记录中，点击撤销后焦点在 BODY，初探直接按左键没有回到 p1，正式复测验证了顶栏上一张能回去。未改焦点或撤销逻辑。

[矩阵](matrix.mjs)和[键鼠流程](flow.mjs)实际走应用发出的样例 IPC。包括 `double_click`、`workspace_browse`、`image`、`subscription_browse`、`subscription_collected`、`capture_history`、`change_setting` 及 `workspace_edit_sources`。41 个不同命令见 [proof.json](proof.json)。各组的 `calls` 列出命令名、读取图片参数与撤销动作。正式取证没有页面异常、缺失的模拟 IPC、站外请求或控制台告警与错误（不统计 debug / info）。未验证 Windows WebView2、原生拖窗、真实图库读写、物理输入设备或 Chromium 131 实机。

## 实现、验证和回退

- `src/pixiv/PixivViewer.tsx:107–114,170–176` 从 `sourcePage + 1` 取原作页号，复用 `subscriptions:browse.pageCard` 的中英译文。分隔标点随画名省略，译文不以画名开头就沿用整句。`src/viewer/ViewerShell.tsx:16,72` 传递标题类型。
- `src/viewer/ViewerBar.tsx:91–95,178–181,209–222` 优先保留长文件名的 `_p` 加 1–5 位数字和原扩展名。其余沿用末三字符加扩展名的逻辑。全文供悬停和辅助技术读取。全墙计数仍取列表位置。未扩展到任意长度后缀。
- `src/viewer/viewer.css:352–384` 在标题需要保留尾段时最多借用原留白中的 40 像素，紧处保留 16，末页提示旁仍为 8。末页与文件名分别在 5.5em、8em 以下收起前段，避免只露半字。没有改按钮、图像、取色或共享样式。
- 先在基线上加入文件名测试，`ViewerBar.test.tsx` 20 过 1 失败，只分出 `002.png`。单加作品测试时 `PixivViewer.transition.test.tsx` 12 过 1 失败，找不到页号段。只修文件名后 21/21 通过，补齐标题实现后两文件 34/34 通过。扩大到下列定向检查共 404/404 通过。类型、六文件 Biome、命令名及差异空白检查通过。未在 Cloud 跑全量、Rust、打包或仓库 CDP 套件。
- 复测脚本调试时曾遇到截图入口等待条件不符、过渡尚未开始、直接重复读画布产生警告。已按实际淡入状态等待，改用过渡事件和独立画布副本。一次顺序对照组合命令退出 1，单独重跑基线脚本退出 0，三张图哈希一致。以上均与产品缺陷分开记录。
- 回退只需撤销业务提交 `20b6e7b98d7a4c01e544dfd03799e96fb8600afa`。无存储或协议变化，原型和本目录不随业务提交进入主线。

```sh
npm run check -- src/viewer/ src/pixiv/PixivViewer src/pixiv/pixivViewerSource src/pixiv/DirectWorkViewer src/pixiv/usePixivViewing src/App.viewer src/App.workspace-viewer-revision src/desktop/CaptureHistoryPanel src/workspace/useViewerStep src/ui/noEllipsis.styles src/keymap/keydown.guard src/i18n/interfaceText.guard.test.ts src/i18n/subscriptions.en.test.tsx --maxWorkers=2
```

## 重放

Linux，Node 24.22.3，Vite 8.3.3，Playwright 1.62.1，Chromium 156.0.8078.79 无头，DPR 2。用 [fixture.jsx](../ux-viewer/fixture.jsx) 和 [art.mjs](../ux-viewer/art.mjs) 的本地合成图。L1 有 36 张，p2–4 为图集。作品 42、43 各 3 页。额外的 [cases.txt](cases.txt) 只给稀疏页和内存撤销场景。Vite 只替换样例入口，渲染真实 `variant=now` App。

先在证据副本中保留 `ux-viewer-check` 与相邻的 `ux-viewer`，脚本会在副本里重写测量结果。另备改前和改后两个干净的业务工作树，对应上方两个 SHA。它们都需能从 Git 读到主线基线与原型对象，按锁文件提供前端依赖，Node 能解析 Playwright，系统有 `chromium`、`ss` 和 `ps`。在两棵业务树根目录各执行一次下列命令，把 `E` 指向同一个可写的证据副本。基线取 `P=before`，业务版取 `P=after`。不要并行运行。[runtime.mjs](runtime.mjs) 检查实际源码哈希、空闲回环端口 14639、监听 PID 和新建的临时浏览器配置，退出时关闭并检查端口、进程和配置。

```sh
E=../evidence/ux-viewer-check
P=before
node "$E/matrix.mjs" "$P" file
node "$E/matrix.mjs" "$P" sub
node "$E/matrix.mjs" "$P" sparse
node "$E/flow.mjs" "$P" capture
node "$E/flow.mjs" "$P" errors
node "$E/flow.mjs" "$P" undo
node "$E/flow.mjs" "$P" return
node "$E/order.mjs" "$P"
```

仅基线执行以下三条。

```sh
node "$E/palette.mjs" before a
node "$E/palette.mjs" before b
node "$E/palette.mjs" before seek
```

仅业务版执行以下三条。

```sh
node "$E/palette.mjs" after final
node "$E/matrix.mjs" after sub repeat1
node "$E/matrix.mjs" after sub repeat2
```

用 Python 3.10+、Pillow 和 NumPy 运行 `python3 "$E/verify.py"`。也可以不重拍，直接对本目录执行 `python3 verify.py` 核验存档。脚本核对原图、状态、布局、像素和旧图重放结果。跨系统字体或渲染版本变化可能改变像素，保留当前证据供同条件比对。
