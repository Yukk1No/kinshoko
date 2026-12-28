# 参考组与桌面 · 展开“更早”后，滚轮应留在名单里

**建议保留原型的一处改动。** 要找上个月那组参考图，先点左上角组名，再展开“更早”。在 640 × 480 夜间窗口，原名单会向右移 194 px，指针留在原地就落到成员图上。往下滚，变的是背后的桌面。原型让名单在标题下方收短，继续滚就能找到末行。

[原图总览](overview.html)（下载目录后直接打开） · [生产组件完整差异](production.patch) · [复现入口](run.cjs) · [改前记录](anchor-before/run.log) · [改后记录](anchor-after/run.log)

| 同一操作 | 原样 | 候选 |
| --- | --- | --- |
| 点击“更早” | [![原样展开，名单移到右边](anchor-before/night-2.png)](anchor-before/night-2.png) | [![原型展开，名单留在标题下](anchor-after/night-2.png)](anchor-after/night-2.png) |
| 指针不动，滚轮向下 230 px | [![原样滚到背后成员](anchor-before/night-3.png)](anchor-before/night-3.png) | [![原型名单滚到末行](anchor-after/night-3.png)](anchor-after/night-3.png) |
| 切组失败后重新展开 | [![右下提示被遮住](before/30b-error-open.png)](before/30b-error-open.png) | [![名单与错误均可读](after/30b-error-open.png)](after/30b-error-open.png) |

## 先从画师要做的事判断

初看[常规窗口](before/01-desk.png)，我会保留纸面和托盘。上方蓝色山林、下方褪色的海岸把两种状态分开，图本身比按钮醒目，行间有空隙，长组名省略后右侧箭头仍在。[窄窗](before/16-night.png)里第二排图只露出一部分，托盘标题依然在手边。我最先想确认的是能否找到昨天用过的组、知道点下去换哪一桌，以及在少了两张图时有把握地恢复可用的部分。

### 1　功能问题 · 名单挪走，滚轮落到另一层

1. 启动样例，点左侧“参考组”，在“雨后的车站与沿海公路｜黄昏逆光人物构图练习”标题下打开[名单](anchor-before/night-1.png)。此时收藏 1 组、最近 4 组、更早 4 组。
2. 点“更早”文字，指针停在窗口坐标 (100, 361)。展开后保留该位置，向下滚一次。图中看左栏第二排电线杆图的“移出”按钮，随后变成浅色海岸图左下的图钉。脚本还检查命中元素和两层的实际滚动量。**没有触发移出、钉住或切组**，误点是风险。
3. 对末行“留白”点右键，Esc 关子菜单，再按 Esc 收名单。焦点回标题。Enter 打开，Tab 到“更早”，空格展开，Tab 到“雾港”，Enter 只提交一次 `groupId=fog`。看[原样](anchor-before/night-4-key.png)和[候选](anchor-after/night-4-key.png)的高亮边框。

| 视窗与入口 | 展开后左上角，改前 → 改后 | 改前滚动，名单 / 成员 | 改后滚动，名单 / 成员 |
| --- | --- | --- | --- |
| 640 × 480 夜间，工作区 | (258, 13) → (64, 58) | 0 / 230 | 133 / 0 |
| 960 × 500 日间，[原样](anchor-before/short-2.png) / [候选](anchor-after/short-2.png) | (258, 13) → (64, 58) | 0 / 230 | 113 / 0 |
| 640 × 480 日间，未登记图库，[原样](anchor-before/no-library-3.png) / [候选](anchor-after/no-library-3.png) | (258, 13) → (64, 58) | 0 / 230 | 133 / 0 |
| 1280 × 800 日间，[原样局部](anchor-before/day-2.png) / [候选局部](anchor-after/day-2.png) | 均为 (64, 58) | 63 / 0 | 63 / 0 |

坐标和滚动量均为 CSS px，展开前各例左上角均为 (64, 58)。原图为两倍像素。对照只改变一个生产组件，未改变事件、数据或样式。

| 取舍 | 目测与决定 |
| --- | --- |
| 看得懂 | 候选胜。原样的“更早”换了横向位置，右下错误几乎只剩最后一个字。候选里旧组从按钮下方出现，错误仍能读完。当前组短条和键盘焦点框仍各有用途。 |
| 好操作 | 候选胜。指针不用追着名单走。640 窗口展开高度从 455 降至 410，少约一行，首屏只完整露出“雾港”。滚一次或继续 Tab 能到末行。底部导入按钮下沿都在 y=461。 |
| 图像美感 | 矮窗选候选。标题、名单、封面落在同一列，右侧夕阳、电杆和屋顶仍能连起来看。代价是展开时原组缩略图被盖在名单后方。常规窗持平，保持原有密度和层次。 |

**改动与撤回**　基线 [DeskGroupSwitcher.tsx 第 34 行](https://github.com/Yukk1No/kinshoko/blob/41a40afc7d9dd808114535515678c30e6657e065/src/desktop/DeskGroupSwitcher.tsx#L34) 只指定向下、起始边对齐、间隔和边距。Base UI 1.6.0 的 `utils/useAnchorPositioning.js` 第 86、171 行默认允许换到侧面。名单[展开后增加行](../../../src/desktop/DeskGroupList.tsx#L205)，高度触发换边。候选仅在 [DeskGroupSwitcher.tsx 第 35–42 行](../../../src/desktop/DeskGroupSwitcher.tsx#L35) 设 `collisionAvoidance={{ fallbackAxisSide: "none" }}`，保留上下避让。沿用 [原有高度限制](../../../src/ui/ui.css#L279)、[框内滚动和底行](../../../src/ui/scroll-area.css#L128)及 [264 px 宽度](../../../src/desktop/desk-groups.css#L408)。无需改公共浮层、侧栏或滚轮事件。删除清单为空。回退只需反向应用补丁，单独移走本证据目录不影响应用。

### 2　辨认困难 · 两个同日未命名组看起来完全相同

看[标题名单](before/02-switch.png)和[空桌面名单](before/12-home.png)“最近”最上面两行。都是绿色屋顶、12 月 28 日、3 张。相比之下，两个“水面”凭蓝色山林和橙色电杆就能分开。先点第二行 `early`，再看[当前短条](before/13-current.png)。用 Esc、Enter、两次 Tab 后，[第一行焦点框](before/14-choice.png)与第二行短条能分清，数字让位给更多操作。[按 Enter 后标题](before/15-chosen.png)依旧是“未命名”。写入身份核对正确，困惑发生在点之前。

建议只给同日重名的未命名行补已有的本地创建时分。两种名单共用 [DeskGroupList.tsx 第 124–139 行](../../../src/desktop/DeskGroupList.tsx#L124)，现在只显示日期，[读屏名称](../../../src/desktop/groupLabel.ts#L14)已有时间。若立项，只需以上名单组件与 [对应测试](../../../src/desktop/DeskGroupsPanel.test.tsx#L45)。保留常规单行、同分钟时的封面与原始 ID，不给组改名。核对两种名单、长日期、张数与更多操作不重叠。无文件需删除，撤回显示条件即可。这是需要确认的视觉取舍，本轮未实现。

### 3　恢复预期 · 两种缺图同样出现图钉

[移动盘缺失](before/05-drive.png)与[图已从图库删除](before/06-missing.png)都是斜纹警示，悬停才看出原因。右上角移出按钮、左下角图钉同时出现，后者容易让人预期一次点击即可恢复已删图。[盘恢复后](before/09-retry.png)，左格重新显示绿色屋顶，右格仍是斜纹。重试是重读，恢复上桌还要点图。属于操作预期上的疑点，没有证据说明成员丢失或删除策略有误。

建议另试只在已知 `imageMissing` 时省去左下图钉，保留原因、焦点、点击、移出和撤销。最小范围为 [MemberPlates.tsx 第 80–115 行](../../../src/desktop/MemberPlates.tsx#L80)和模块测试。警示与封印继续用 [MemberPicture.tsx 第 48–60 行](../../../src/desktop/MemberPicture.tsx#L48)。对照可用图、离线后接回、键盘焦点和部分成功，验证不改变请求和提示。只删这一种状态的预告图标，恢复原条件即可回退。本轮未动。

## 实际走过的路径

[原图总览](overview.html)按操作列出全部 **75 张**独立的两倍 PNG。逐张检查了实际画面。基线旅程 35 张，候选完整重跑并保留变化相关的 5 张。定位对照两侧各 14 张，补测读取与菜单保留 5 张基线和 2 张候选。合计 21 对同数据、同窗口、同操作，另有 33 张基线。下表两个张数依次表示“桌面上”和“不在桌面上”。

| 触发路径 | 看到的结果与核对点 |
| --- | --- |
| [01](before/01-desk.png) → [02](before/02-switch.png) → [03](before/03-older.png) → [04](before/04-fog.png) | 点当前组只收名单，未发切组命令。再开“更早”选雾港，收到 2 + 4。封面有图、锁、警示或留白，和[首张可见图规则](../../../src/desktop/DeskGroupList.tsx#L31)一致。 |
| [05](before/05-drive.png) → [06](before/06-missing.png) → [07](before/07-one.png) → [08](before/08-partial.png) | 悬停区分两个斜纹格，点可用的第 3 张，3 + 3。焦点到第 4 张。连按两次“全部钉上”，250 ms 样例响应期间只发一次请求，4 + 2。左栏两个警示格与右下角“有 2 张无法钉住”隔得远，须对照看。 |
| [09](before/09-retry.png) → [10](before/10-undo.png) → [11](before/11-restored.png) | 仅把虚构移动盘设为可读，点“重试”仍为 4 + 2。手动点第 4 张变为 5 + 1。点上方第 1 张核对提到最前的请求。移出第 2 张变 4 + 1，焦点到下一张。点击右下角撤销，按回执恢复成 5 + 1，原先缺的图照旧。撤销后焦点在采样时曾落到页面或尚在退出的提示上，未证明它会回到成员。 |
| [12](before/12-home.png) → [13](before/13-current.png) → [14](before/14-choice.png) → [15](before/15-chosen.png) | “新参考组”后桌面已空，旧组还在名单里。先用鼠标选 09:00 的组，再用键盘换到 11:50 的组。按 ID 校验，标题收回焦点。 |
| [16](before/16-night.png) → [17](before/17-night-list.png) → [18](before/18-night-older.png) → [19](before/19-blank.png) → [20](before/20-night-home.png) → [21](before/21-offdesk.png) → [22](before/22-all.png) | 最小窗口夜间，滚到末行“留白”，空组只写“还没有参考图。”。回空桌选蓝色封面的“水面”，0 + 3 时托盘的实底图钉很醒目，首次需悬停才知道作用于全部。Tab 三次后 Enter 恢复到 3 + 0，焦点落到第一张，右上出现移出。 |
| [23](before/23-empty.png) → [24](before/24-loading.png) → [25](before/25-error.png) → [26](before/26-read.png) → [27](before/27-days.png) | 分场景看首次使用、等待、拒绝与重试。首次使用有 P 键提示。读取暂挂时保留组名，正文空白，只有 `aria-busy`。首次读取失败在原位说明原因。重试成功后点日期按天查看，Esc 回日期，没有移走成员。 |
| [28](before/28-dense.png) → [29](before/29-dense-end.png) | 23 张混合比例，14 + 9。滚动 880 px，两区标题和托盘操作仍能找到。焦点、按钮和底部“新参考组”没有挤成一排。 |
| [30](before/30-switch-error.png) → [30b](before/30b-error-open.png) → [31](before/31-switch-repeat.png) → [31b](after/31b-current-fog.png) | Ctrl+2 进入侧栏。第一次选择雾港拒绝，原标题和成员保留。重选后实际切过去，当前短条移到“最近”的雾港，“更早”从 4 减到 3。右下角仍有旧错误，这是[错误提示需手动关闭](../../../src/ui/Toast.tsx#L79)的结果。未更改全局反馈。 |
| [32](before/32-home-error.png) → [33](before/33-late.png) | 空桌名单遇到相同拒绝，留在已展开的“更早”，可以直接重选。另一次在原组尚未读完时改选 `late`，放行旧响应后只见新成员。 |
| [34](recovery-before/34-list-error.png) → [35](recovery-before/35-pinned.png) → [36](recovery-before/36-tray.png) | 名单首次读不到，侧栏内显示“无法读写参考组”和重试，尚未发成员读取。重试后上下区各有一张不可用，只保留上方重试。恢复移动盘、点击重试，焦点回第 1 张，按钮随剩余缺图移至托盘。 |
| [37](recovery-after/37-unreadable.png) → [38](recovery-after/38-current-menu.png) | “山城”文件不可读，警示下方可读到原因。点击该行未发切组。当前组的三个菜单都能进入按天查看，返回或 Esc 后焦点回日期。未点移出或删除。 |

### 入口核对 · 已查 / 总数

计数按本次管理页内的动作和可独立触发的位置划分。相同数据在两种宿主下复用，未把每个按键与每个宿主交叉计为新入口。

| 范围 | 已查 / 总数 | 落点、身份与差异 |
| --- | --- | --- |
| 进入侧栏 | 2 / 2 | 图标轨点击与 [Ctrl+2](../../../src/keymap/registry.ts#L87)。快捷键只进侧栏。 |
| 挑组与切换 | 4 / 4 | [工作区](../../../src/workspace/WorkspaceSidebar.tsx#L97)和[未登记图库](../../../src/shell/EmptyWorkspace.tsx#L84)，各走[标题名单](../../../src/desktop/DeskGroupsPanel.tsx#L299)与[空桌名单](../../../src/desktop/DeskGroupsPanel.tsx#L243)。空桌用大封面，浮层用小封面，均经过 [pick](../../../src/desktop/DeskGroupsPanel.tsx#L157) 按组 ID 选择。当前组不重切。[未登记图库空桌原图](anchor-after/no-library-4-home.png) |
| 从组恢复或找到一张 | 3 / 3 | 托盘单张与桌面单张都带 `groupId + memberId`，全部钉上只带 `groupId`。见 [绑定处](../../../src/desktop/DeskGroupsPanel.tsx#L353)、[单张](../../../src/desktop/useDeskGroupActions.ts#L166)、[批量](../../../src/desktop/useDeskGroupActions.ts#L107)。 |
| 重试 | 4 / 4 | [读名单](../../../src/desktop/DeskGroupsPanel.tsx#L78)、[首次读成员](../../../src/desktop/DeskGroupPage.tsx#L111)、[上方缺图](../../../src/desktop/DeskGroupPage.tsx#L134)、[托盘缺图](../../../src/desktop/DeskGroupPage.tsx#L147)。前者重读名单，后三者[重读对应组视图](../../../src/desktop/desktopMirrors.ts#L39)。 |
| 按天查看 | 4 / 4 | 日期、标题下的更多、当前行的更多、当前行右键。[共享菜单项](../../../src/desktop/DeskGroupMenu.tsx#L47)仅在跨日的当前组出现。只查视图与返回。 |
| 新参考组 | 1 / 2 处直接调用 | 测了[侧栏底部](../../../src/desktop/DeskGroupsPanel.tsx#L365)。[图墙入口](../../../src/wall/useWallActions.tsx#L51)涉及加入与钉图，按范围排除。 |
| 单张移出与撤销 | 1 / 2 个位置 | 只从桌面上的图移出并按回执撤销。托盘的移出只检查悬停，未点击。两处都用 [MemberPlates](../../../src/desktop/MemberPlates.tsx#L107) 与 [removeMember](../../../src/desktop/useDeskGroupActions.ts#L135)。 |

**规则核对**　[核心名单](../../../crates/kinshoko-core/src/reference_groups/desk/lists.rs#L64)先取收藏，其余按新建时间排序，当前组或 30 天内用过的组放在最近。折叠不删除。命令端只读了[切组和清空桌面](../../../src-tauri/src/desktop/desk_commands.rs#L123)、[全部钉上与提到最前](../../../src-tauri/src/desktop/desk_commands.rs#L153)、[部分成功处理](../../../crates/kinshoko-core/src/reference_groups/desk/reopen.rs#L68)。页面中参考组的独立性和钉窗边界遵循 [ADR 0002](../../../docs/adr/0002-independent-reference-groups.md)、[ADR 0013](../../../docs/adr/0013-native-pin-windows-wgpu.md) 与[参考组流程](../../ui-system/interaction-flows/reference-groups.md)。

## 基线与复现

- 仓库 `Yukk1No/kinshoko`。执行 `git fetch origin main` 后，原工作区 HEAD 和 `origin/main` 同为 `41a40afc7d9dd808114535515678c30e6657e065`（合并 #1538，package 1.3.0）。从该提交开独立工作树 `proto/astra-boards-1229`。开工时专属远端分支不存在，未见占用该组件的在审改动。两个频道由协调端确认。仅在指定原型分支交付。
- [入口](main.tsx)直接挂载生产 `App`、`RuntimeProvider`、`TipProvider`，加载 `src/styles.css`。复用仓内 [Vite 配置](../main-window-material/vite.config.ts)和[样例桥](../main-window-material/backend.ts)，使用 `variant=now&deep&bar=0`，没有原型覆盖样式。改前运行时只对唯一有差异的源文件执行 `git show <基线>:src/desktop/DeskGroupSwitcher.tsx`，改后直接读工作树。两侧使用相同测试代码与样例，无需来回切换 Git 文件。
- [样例响应](desk.ts)以生成的 TypeScript 类型为准，刷新即重置。常规组为长名收藏 1 组，最近 4 组（两组未命名、两组水面），更早 4 组（雾港、衣纹、旧街、留白）。雾港第 4 张为虚构的 R 盘离线，第 5 张为图已删除。另有 23 张密集组、未登记图库、空名单、慢响应、切组拒绝、旧响应晚到、损坏条目等独立场景。只有补测名单加了第十组“山城”。[几何风景](studies.cjs)只响应缩略图 URL，面板、遮罩、图标、文字与布局全部来自 React。没有使用真实图库、账号或网络图片。
- 本次为 Codex Cloud，Node 24.22.3、Vite 8.3.3、React 19.3.0、Playwright 1.62.1、系统 Chromium 156.0.8078.79，简体中文、Asia/Shanghai，样例时刻为 2026 年 12 月 28 日中午 12 点。CSS 视窗 1280 × 800、960 × 500、[支持下限 640 × 480](../../../src-tauri/tauri.conf.json#L20)。DPR 2，原始全窗分别为 2560 × 1600、1920 × 1000、1280 × 960。局部用 Playwright 原生 clip，例如 02 为 (40, 0, 340, 560)，05 为 (0, 0, 550, 800)，day 系列为 (0, 0, 384, 580)。图片都未经拼接、绘制标记或二次缩放。
- [运行器](run.cjs)仅监听 `127.0.0.1:43629`，先检查空闲，再用 `ss` 校验端口和本进程 PID。只开一个无头浏览器和独立临时 profile，页面禁止访问其他来源。每次顺序运行，日志保留 PID、视窗、焦点、控制台和命令。退出时关闭浏览器、Vite，再核对进程、清除临时 profile 并检查端口。重跑会覆盖相应子目录。

### 在本分支的独立云端工作树复跑

先核对前端脚本。本次只用 `npm ci --ignore-scripts --no-audit --no-fund` 安装锁定依赖，Playwright 由云端环境提供。需要可解析的 `playwright`、`/usr/bin/chromium`、中文字体、`ss`、`ps` 和上文基线 Git 对象。从仓库根目录依次运行，保持同一窗口参数。

```sh
node design/prototype/ux-boards/run.cjs before --anchor --check
```

这条是先写的失败检查，在原样上预期退出 1，末尾有 3 次位置改变和 3 次滚轮未命中。保存基线证据时可省略 `--check`，同样记录偏移。以下各条均预期退出 0。

```sh
node design/prototype/ux-boards/run.cjs after --anchor --check
node design/prototype/ux-boards/run.cjs before
node design/prototype/ux-boards/run.cjs after
node design/prototype/ux-boards/run.cjs before --recovery
node design/prototype/ux-boards/run.cjs after --recovery
npm run check -- src/desktop/DeskGroupsPanel src/desktop/deskGroups.styles src/desktop/plateRows src/desktop/DeskLayout
git apply --reverse --check design/prototype/ux-boards/production.patch
```

| 脚本 | 原样记录 | 候选记录 |
| --- | --- | --- |
| [固定指针滚轮与键盘](anchor.cjs) | [结果](anchor-before/run.log) · [控制台](anchor-before/console.log) | [结果](anchor-after/run.log) · [控制台](anchor-after/console.log) |
| [完整流转](journey.cjs) | [结果](before/run.log) · [控制台](before/console.log) | [结果](after/run.log) · [控制台](after/console.log) |
| [首次读取、双区重试、菜单](recovery.cjs) | [结果](recovery-before/run.log) · [控制台](recovery-before/console.log) | [结果](recovery-after/run.log) · [控制台](recovery-after/console.log) |

- 候选的四组定位断言都通过。两侧完整旅程和补测都通过，补测无意外写入。模块 [71 / 71 测试](module-check.log)通过。组件 Biome 检查、以原型入口和改动组件为根的 TypeScript 检查、补丁反向校验通过。impeccable 的检测结果为空，选优仍以逐张观察和交互结果为准。
- 未登记的业务 IPC 为 0。桥记录的 `plugin:event|listen`、`unlisten`、`emit` 由 Tauri 样例事件接管，`plugin:window|is_maximized` 由原型固定答 false。基线捕获了 9 次 `ResizeObserver loop completed with undelivered notifications.`（定位 6、主旅程 3），候选本轮为 0，均无 Playwright pageerror。保留这一现象，不单独推断故障原因。
- 初次定位器自动居中曾露出右边折叠的详情栏。切组重选和嵌套菜单改为用可见坐标命中测试再点，标题左沿均为 64 px。未将早期偏移、调试期选择器歧义或人工注入的拒绝计为产品缺陷。

### 边界

没有在 Windows 上核验 Tauri、WebView2 131、钉窗实际显示或置顶、隐藏、跨屏位置、重启后的恢复、磁盘读写和真实色彩。没有测试图墙加入、原生排布、截图文件、组包导入导出、重命名、改收藏、删除整组、批量移出、真实安全模式切换、英语和高对比度。未运行 Rust、打包、全仓检查或仓库 CDP 批测。未更改持久化、删除策略、业务命令、共享样式、基础控件、顶层交互或 V1.4 找图。没有正式 PR 或 Board 写入。以上为合成数据的界面检查，未做真实用户访谈。
