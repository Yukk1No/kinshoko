# 选择标记 T · 云端实拍

选第一张后按 Tab，第二张也有焦点框。改后只有第一张带勾，第二张显示空圈。同样的分工也适用于订阅里的已入库页。

## 先看同一页

| 场景 | 修改前 | 修改后 | 观察位置 |
| --- | --- | --- | --- |
| Tab 到第 2 张 | [原样](before/keyboard.png) | [T](after/keyboard.png) | 第一张已选，第二张只有键盘焦点 |
| 订阅 4 页选 2 页 | [原样](before/pages.png) | [T](after/pages.png) | 第 2 页左下有图库标记，右上是选择控件 |
| 窄窗两列 | [原样](before/feed-640-dark.png) | [T](after/feed-640-dark.png) | 左列第 1、3 页选中，右列第 2、4 页未选 |

## 记录范围

- 正式基线 `48b4ac36dcae361c90c71d71d8790c1907ab4ee6`。从已拉取的 `origin/main` 建独立工作树，分支 `fix/card-check-circle-select-1229`。正式提交 `b856a5417b087e0830de96dc64cfd0afa48e71b7`。
- 原型父提交 `25c3819923c2d717231fe346a8620b2997b689bb`。旧目录 55 份文件原样保留。复用 [合成画](../art.js) 与 [样例后端](../fixture.js)，[补充数据](extra.js) 仅供截图历史、回收站和命令记录使用。画面由正式工作树的 `design/prototype/main-window-material/main.tsx` 挂载真实 App，`variant=now&bar=0`。取证不改组件、DOM 外观或 CSS。
- 24 张画使用同一生成器、种子和调色盘，前四张为亮天、深夜、红色晚霞和浅绿天空。1–4 同属一组。作品 701 只有第 2 页在 L1，作品已点心形。706 也已收藏并在库中。所有缩略图在云端回环地址拦截，外网请求阻断。无真图库、个人账号、外部图或真实写入。
- Playwright 驱动云端 Linux 无头 Chromium 156.0.8078.79。浏览器缩放 100%，DPR 2，1280×800 与 640×480 的整窗文件分别为 2560×1600 与 1280×960。局部图直接由 Playwright 的 clip 取出，坐标和 PNG 尺寸见 [逐帧记录](run.jsonl)。默认中文，补测英文。日间、夜间各一组。截图时关闭有限时长的动画，未做动画手感测试。
- 原样与 T 均用Playwright 的鼠标与键盘输入。每个新场景整页载入。普通墙和桌面图集滚动 0，订阅托盘滚动 14，窄窗图集滚动 498 和 560 CSS px。通过 `:focus-visible`、焦点 ID 与截图一起区分按 Tab、点选和悬停。

## 逐图观察

下表每行都是两张直接原图。描述来自逐张看图，识别难易是判断，未经真人测试。英语画面里的图库名来自中文样例数据。


| 场景 | 原样 | T | 图中位置与判断 |
| --- | --- | --- | --- |
| rest | [前](before/rest.png) | [后](after/rest.png) | 日间移开鼠标，亮图与夜景右上都干净。 |
| hover | [前](before/hover.png) | [后](after/hover.png) | 鼠标指向夜景，右上白纸原来就带勾，改后可看到空圈。左边亮图仍不露标记。 |
| hover-mark | [前](before/hover-mark.png) | [后](after/hover-mark.png) | 移入按钮，墨色加深。空圈与纸边形成两道圆，比原勾更显眼，位置未跳动。 |
| first | [前](before/first.png) | [后](after/first.png) | 首选后移开，只有左图的粉色勾和外框常驻。 |
| keyboard | [前](before/keyboard.png) | [后](after/keyboard.png) | Tab 到第二张后，两张都有外框。右上原先两个勾，现在一勾一圈。 |
| english-keyboard | [前](before/english-keyboard.png) | [后](after/english-keyboard.png) | 英文夜间焦点框与已选框颜色接近，第二张的空圈提供了额外线索。 |
| library-1280-light | [前](before/library-1280-light.png) | [后](after/library-1280-light.png) | 第一行 1、3 有粉色框，原来每张都画勾。改后其余各张的白底空圈排得很密，船和山没有被盖住。 |
| library-1280-dark | [前](before/library-1280-dark.png) | [后](after/library-1280-dark.png) | 亮天、红山上都是金色勾。夜景上的暗纸贴近背景，空圈靠浅色线条辨认，弱于日间。 |
| library-640-light | [前](before/library-640-light.png) | [后](after/library-640-light.png) | 一列，只见第一张全图与第二张上缘。原样露出两勾，改后第二张是圈。第三张在视区外，底栏只能说明共两张。 |
| library-640-dark | [前](before/library-640-dark.png) | [后](after/library-640-dark.png) | 第二张的空圈紧邻右下的图片大小按钮，两枚深色圆底仍可分开。 |
| set-cover | [前](before/set-cover.png) | [后](after/set-cover.png) | 叠纸左上显示 4，悬停时右上出现选择标记，两个点击区分开。 |
| set-1280-light | [前](before/set-1280-light.png) | [后](after/set-1280-light.png) | 上排托盘四张并排。深色第二页上白纸最显眼，原勾易让人误以为已选，空圈保留了相同的留白。 |
| set-1280-dark | [前](before/set-1280-dark.png) | [后](after/set-1280-dark.png) | 两张已选仍有金色外沿。第 2、4 页露出灰紫空圈，底栏后方还能看到下排一枚淡淡的标记。 |
| set-640-light | [前](before/set-640-light.png) | [后](after/set-640-light.png) | 滚动 498，第三页完整，右下浮钮遮住部分第四页角标。 |
| set-640-dark | [前](before/set-640-dark.png) | [后](after/set-640-dark.png) | 同一位置，深色浮钮盖住第四页右上，大部分符号看不到。 |
| set-rows-640-light | [前](before/set-rows-640-light.png) | [后](after/set-rows-640-light.png) | 滚动 560，两枚角标露全，能比较已选第三页和未选第四页。 |
| set-rows-640-dark | [前](before/set-rows-640-dark.png) | [后](after/set-rows-640-dark.png) | 金色勾与暗纸空圈分别压在红色晚霞图和浅绿色天际的上角，主体没有增加遮挡。 |
| work-cover | [前](before/work-cover.png) | [后](after/work-cover.png) | 订阅封面未选时悬停，左上 4、左下 1/4、右下箭头与心形同屏。空圈留在右上，未挤占动作。 |
| works | [前](before/works.png) | [后](after/works.png) | 整作 701 和 706 选中，收藏心形、已收标记仍和选择分处三角。 |
| feed-1280-light | [前](before/feed-1280-light.png) | [后](after/feed-1280-light.png) | 白纸落在暗夜第二页，左下已有图库标记。底栏仍为已选 2 页。 |
| feed-1280-dark | [前](before/feed-1280-dark.png) | [后](after/feed-1280-dark.png) | 托盘中两勾两圈，外框和底栏数量可互证。下排其他作品的心形和图库标记仍在原位。 |
| pages | [前](before/pages.png) | [后](after/pages.png) | 从左到右，四个勾变为勾、圈、勾、圈。只有第 2 页左下已入库，右上的圈明确它没有被选中。 |
| feed-640-light | [前](before/feed-640-light.png) | [后](after/feed-640-light.png) | 换为两列，左列两页选中。下排部分被底栏覆盖，四枚右上角标仍可见。 |
| feed-640-dark | [前](before/feed-640-dark.png) | [后](after/feed-640-dark.png) | 深夜页右上暗纸空圈比金色勾弱，左下图库图标仍清楚。右侧滚动条有短暂差别。 |
| trash | [前](before/trash.png) | [后](after/trash.png) | 顶部回收站操作栏下，第 1、3 张有强调外框，图形与普通图库相同。 |
| captures | [前](before/captures.png) | [后](after/captures.png) | 第 1、3 张仍是金色勾。第 2 张变为空圈，底栏仍覆盖第 4 张上缘。 |
| failed-pages | [前](before/failed-pages.png) | [后](after/failed-pages.png) | 模拟失败后，只有第 2 页左下有图库标记，第 1、3 页仍带金色勾，选区可直接再用。 |
| retried-pages | [前](before/retried-pages.png) | [后](after/retried-pages.png) | 重试后第 1、2、3 页左下都有图库图标，第 2、4 页右上仍为空圈。成功收图和这次选中可以分开看。 |

## 入口和实际命令

以正式提交中直接渲染 `<CardCheck` 的非测试文件为分母，实测 **4/4**。分开看下表七种画面，实测 **7/7**。核心三类画面各两种窗口、两种主题，**12/12**。这些数只代表走过的入口，包含复现到问题的路径。没有遍历所有菜单和操作组合。

| 调用处 | 实际画面 | 走过的操作 |
| --- | --- | --- |
| [WallCard:272](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/wall/WallCard.tsx#L272) | 普通图库、图集封面、展开后的页、回收站 | 角标选取与取消、托盘选页、普通图库和图集点击底栏钉住，回收站只选不删 |
| [PixivWallCard:122](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/pixiv/PixivWallCard.tsx#L122) | 订阅作品 | 看封面，按右上角选择整作 701、706，未收整作 |
| [PixivStack:195](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/pixiv/PixivStack.tsx#L195) | 订阅托盘页 | 选页、取消和恢复、底栏、右键收进图库、取消目标、模拟失败后重试 |
| [CaptureTile:116](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/desktop/CaptureTile.tsx#L116) | 截图历史 | 选两张，在样例数据上删除再撤销 |

在 [run.jsonl](run.jsonl) 查 `action`、`dock`、`collectView` 和 `undo`。以下操作改前改后结果相同。命令由真实前端发至样例 IPC，后端返回值由脚本提供。

1. **普通图库和图集**。依次点第 1、3 张右上角，鼠标移开，点击底栏「钉住 2 张」。前后两个版本各完成八组，均发两次 `pin_reference`，库为 `L1`，依次为 `p1-900x900`、`p3-900x900`。收合图集只测封面选择与取消，未推断整组操作的范围。
2. **键盘和鼠标**。点第 1 张角标后 Tab 到第 2 张，焦点为 `p2-900x900` 且 `:focus-visible` 为真，选择只有第 1 张。此处按 Space 后只选第 2 张，再按仍只有第 2 张。早期日志中两个带 adds、removes 的步骤名描述尝试目的，已在 `note` 更正，以实录 ID 为准。图集从 1 Shift 点 3 选满前三页，Ctrl 点击 2 去掉中间页。另测 Ctrl+A 选满四页，Esc 清空。
3. **订阅**。展开 701，选择第 1、3 页，取消第 3 页后只剩第 1 页，再点恢复两页。第 3 页右键选「收进图库」，在目标窗 Esc，不发收图命令。再从右键选择「工作参考」，第一次模拟两页均失败，右键重新执行同一操作后成功。两次 `subscription_collect` 均为作品 701，`selection={kind:"pages",pages:[0,2],again:false}`，`destination={libraryId:"L1",folderId:null}`。页序从零起，第 2 页原有、第 4 页未选，都没有送出。样例新增页从 `[]` 变为 `[0,2]`，[useCollect:174–207](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/pixiv/useCollect.ts#L174-L207) 的刷新后可见第 1、3 页左下也出现图库图标。立即读取时上次「2 页未能收进图库」提示仍在，另一次重试回执已成功。未量提示消失时间。
4. **可撤销动作**。截图侧栏用 `delete_captures` 移去 p1、p3，剩 p2、p4。点「撤销」发 `undo_delete_captures`，四项按原顺序恢复。这里只验证截图历史的撤销。订阅失败后采用重新执行，未声称收图可撤销。

### 与图形无关的既有行为

- **订阅底栏会收起托盘**。两个版本在 701 选 1、3 后，用鼠标点击底栏「收进图库」，托盘页归零，选区回到 `following:701`，没有目标窗，也没有发出 `subscription_collect`。见 [usePixivTray:27](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/pixiv/usePixivTray.ts#L27)、[149](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/pixiv/usePixivTray.ts#L149) 的 `.pw-dock` 与 [useWallInteractions:284–291](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/wall/core/useWallInteractions.ts#L284-L291) 的捕获阶段。此结果仅针对这里的基线和改后提交，未测试其他分支。
- **P 会作用于焦点页**。图集按上述方式 Ctrl 去掉第 2 页后，第 1、3 页仍选中，焦点在第 2 页。按 P 只发 `pin_reference` 给 p2，选择也移到 p2。见 [useWallInteractions:304–314](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/wall/core/useWallInteractions.ts#L304-L314)。与点击「钉住 2 张」结果不同。两条路径均未改动。
- **遮挡**。在 640×480 图集滚动到 498 CSS px，第四页角标中心落在右下浮钮下，原样与改后都点不到该中心。滚至 560 后可以看清。此处保留原有布局。

## 变更与核验

- [CardMarks.tsx:68–110](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/ui/CardMarks.tsx#L68-L110) 依 `checked` 选用已有线性图标 Check 或 Circle，文件与 [T 原件](../T/CardMarks.tsx) 的 Git blob 均为 `2dd9d3d5a9a33540747d60d06d2ec88d8da77a5e`。保留 [#1535](https://github.com/Yukk1No/kinshoko/pull/1535) 的 88% 圆纸底、边光、高光、投影和现有令牌。未改 CSS、显隐、焦点、事件、快捷键、文案、选择范围、IPC 或依赖。[角标规则](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/design/ui-system/corner-marks.md#L8-L19) 只同步右上标记的两种图形与称谓。撤回单个业务提交即可恢复原状，无数据迁移。
- [事先写下的测试范围](boundary.md) 与 [用例](https://github.com/Yukk1No/kinshoko/blob/b856a5417b087e0830de96dc64cfd0afa48e71b7/src/ui/CardMarks.test.tsx#L34-L49)。按 checkbox 名称和 checked 状态找按钮，验证未选、选中、取消三个时点各只有一枚对应的装饰 SVG。图形身份用渲染后 Kubai 类名辨认。不会发现第三方保持同名却改了路径、CSS 对比度、真实命中或后端问题。
- `npm run check -- src/ui/CardMarks.test.tsx` 在原样上 [失败 1、通过 3](red-resumed.log)，未选实际是 Check。在小改后 [通过 4/4](validation.log)。首轮 [绿测记录](green.log) 内部退出 0，外层包装命令返回 1，已直接重跑原命令确认退出 0。保留中断前的 [初版断言](red-initial.log) 与 [定稿断言](red.log) 回执。
- 扩展到 12 个文件的定向检查通过 **158/158**，包括上述四项。两处 TSX 的 Biome 检查通过。见 [命令与原始输出](validation.log)。`git diff --check HEAD^ HEAD` 通过，正式分支仅含上述三份文件。

```sh
npm run check -- src/ui/CardMarks.test.tsx src/ui/card-marks.styles.test.ts src/ui/icons.guard.test.ts src/ui/selectionModel.test.ts src/wall/Wall.marks.test.tsx src/wall/Wall.click.test.tsx src/wall/Wall.stack.test.tsx src/wall/Wall.stack-whole.test.tsx src/pixiv/PixivCardCorners.test.tsx src/pixiv/PixivTray.test.tsx src/pixiv/PixivCollect.test.tsx src/desktop/CaptureHistoryPanel.actions.test.tsx --maxWorkers=2
npm run lint -- src/ui/CardMarks.tsx src/ui/CardMarks.test.tsx
```

## 像素、状态与异常

[原图比对](compare.py) 只读取 PNG，验证 SHA-256 和尺寸。前后每对的缩略图路径及加载宽度、DPR、视窗、裁取范围、主题、语言、滚动、悬停、焦点和选区相同。每张局部图记录的是整个视窗中的控件状态，像素比较只计算落进截图的部分。共逐张看过 28 对及另外 3 张诊断图。

- [逐图像素表](comparison.tsv) 和 [异常坐标及计数](comparison.txt) 中共有 320 对视窗标记，含重复、遮挡和隐藏状态。按钮 22×22 CSS px，距上、右各 8 px，图标 12×12，线宽 2。对比记录中除图形身份外的全部字段，包含颜色、阴影、透明度、中心命中、指针事件、名称、`aria-checked`、`tabIndex=-1` 及图标 `aria-hidden=true`，未发现差异。两版各有 37 个已选、145 个显示且中心可命中的未选、11 个显示但中心未命中的未选、127 个隐藏且禁指针的标记。这里只抽查中心点，不声称整圈逐点命中。
- 28 对中，已选按钮内变化 0 像素。静止和只选第 1 张两对整幅完全相同。20 对没有任何图形框外差异。另 8 对有 18,116 个框外差异像素，其中右缘短暂滚动条占 5,544 个（`feed-640-dark`、`set-1280-dark`）。其余在图库、图集、截图底栏或图片大小浮钮，位置与下方有未选图标的半透明模糊区吻合，见 `src/ui/ui-dock.css:12`、`src/wall/wall-floats.css:56`。所有原图保留这些差异。
- 上次中断前已在同一正式基线拍好 20 张。恢复时在新的单一无头浏览器中按相同操作逐张重跑，19 张字节相同，另 1 张 [夜间窄窗订阅复拍](repeat/feed-640-dark.png) 仅右侧滚动条 924 像素有别。补拍 8 张原样。两次启动各自生成的 24 张画 SHA-256 一一相同。改后的 [封面](diagnostics/set-cover.png) 和 [截图侧栏](diagnostics/captures.png) 首次实拍，背后图库恢复了 12 CSS px 滚动，前者构图上移，后者侧栏内容仍一致。两张保留在 diagnostics，归零重拍后才纳入 28 对。日志按同名最后一条 `metrics` 配对。
- 原样早期拦截整页 HTML 时 Vite 热更新连接有 4 条控制台错误，含回环 WebSocket 受阻。改为只拦截入口模块后未再出现。热更新给入口附加时间戳，第一次改后尝试未命中样例路由，驱动出现 IndexError，尚未保存改后图。已在同一浏览器中匹配该参数，增加样例数据断言并重跑。以上属取证脚本故障。记录中页面异常、HTTP 错误、外部资源拦截事件、缺图、未模拟 IPC 警告各为 0。样例有意返回两页失败，不计产品故障。

## 在独立云端目录复现

本次用 Node 24.22.3、Vite 8.3.3、Python Playwright 1.62.0、psutil 7.2.2、Pillow 13.0.0、NumPy 2.3.5 和 `/usr/bin/chromium`。需已具备前端依赖。让 `E` 指向原型分支本目录绝对路径，保留上一级两份样例文件，`OUT` 指向独立空目录，避免覆盖本记录。

1. 在基线版本业务根目录确认端口空闲，再运行下列服务器。另一个终端用 `ss -ltnp 'sport = :14630'` 核对回环地址、PID 和工作路径。如被占用，两条命令改用同一空闲端口，不终止其他服务。

```sh
node node_modules/vite/bin/vite.js --config design/prototype/main-window-material/vite.config.ts --host 127.0.0.1 --port 14630 --strictPort
```

2. 在云端终端运行 `python -B -i "$E/capture.py" "$OUT" 14630`。交互环境先输入 `suite('before')`。等其返回且页已离开应用后，保持同一个浏览器，改由业务提交提供同一 Vite 地址（可在独占终端按 q 结束基线服务器，从另备的业务版本根目录启动同一命令）。确认版本和监听归属，再依次输入 `suite('after')`、`stop()` 和 `exit()`。遇到异常也应执行后两步。取证入口只加载 `variant=now&bar=0`，图由本地合成器提供。见 [驱动](capture.py)、[串行输入](flows.py)、[状态记录](metrics.js)。
3. 退出自有 Vite 并核验端口释放、临时目录消失。运行 `python -B "$E/compare.py" "$OUT"`，标准输出为逐图表，标准错误流给出额外坐标和汇总。省略 OUT 时可直接核对交付原图。复跑不需要模拟中断或诊断性错位，系统字体及滚动条消退时刻可能影响像素。
4. [实际清理记录](cleanup.json) 中本次 Vite 4349、Python 4378、Chromium 4397 及跟踪子进程均已退出，端口 14630 已释放。先前 Vite 3272 和驱动 3588 也未运行。两次临时 profile 目录均已回收。旧 Chromium 的 3606、3624、3627、3715 已退出，仍是由 PID 1 接管的 Z 状态，未向它们或其他进程发送信号。

## 未验证

未在 Windows WebView2、Chromium 131、原生钉窗、真实账号、真实图库或远端收图上验证。没有真人测试。没有覆盖触屏、非整数缩放、全部菜单、封印与不可用项、空墙与加载过程、部分成功、撤销过期、超密卡片或每种本地化。未跑全量检查、scripts 下的 CDP 检查、Rust 或打包。这里的判断限于实测场景和定向检查，不能替代 CI。
