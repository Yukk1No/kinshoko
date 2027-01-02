# 任务栏小图标的右键菜单

![平时](shots/normal-desktop.jpg)

![右键、选一项、收起和显示钉图、点别处关掉](shots/open-to-close.gif)

这里的图都来自 Windows 上真实运行的窗口。应用是 debug 构建，从真实的小图标右键打开。只有“任务栏在四边”那四张用的是同一份菜单代码的示例程序，见“没有验证的”。

## 为什么这样设计

画师右键小图标时，正在别的软件里画画，主窗口多半没开。这时要的是三件事：截一张图、把剪贴板里的图钉到桌面、把挡住画布的钉图先收起来。做完就回去画。所以：

- **三件桌面上的事放在一起，贴着任务栏。** 右键时指针就在小图标上，这一组离它最近。组内按做事的先后排：截图、钉住剪贴板、收起钉图。任务栏在屏幕上方时两组对调，这一组仍然贴着任务栏。
- **“打开 Kinshoko”在另一头，带书签标。** 左键单击小图标也能打开，菜单里不用占最近的位置。
- **“退出”放在这一行的末尾，字小一号，颜色淡一档。** 它离指针最远，不会在找别的项时误点。它原来占一整行，还要多一条分隔线。
- **收起和显示是同一行，写明有几张。** 收起时写“收起钉图 3”，收起后写“显示钉图 3”，图标的箭头也反过来。点之前就知道会动几张图。
- **现在做不了的事直接写原因。** 没有图片时，这一行写“剪贴板没有图片”；没有钉图时写“桌面上没有钉图”。行的位置不变，手的记忆不会乱。
- **订阅有新图才多一行。** 数字用强调色，别的数字只用灰色，所以一眼看到的是新东西。
- **快捷键靠右对齐，用灰色。** 它的用处是让人下次不必再开菜单。改过快捷键，这里跟着变；快捷键被占用时不写。

“间距太小”的原因是系统菜单的行高约 22，字和字挤在一起。这里一行高 40，字 14，图标 20，面板宽 264、四周留 6。平时五项的总高是 189，有订阅新图时是 229，没有因为变宽松而变成一长条。

### 外观

- 纸色、墨色、强调色、圆角和字体都取自主界面：日间是纸和樱色，夜间是墨蓝和金色，中文是思源黑体，英文和数字是 Inter。跟随 Windows 的应用颜色，也有高对比度的配色。
- 面板离任务栏 12，横向对准小图标。小图标太靠边时面板往里移，不出屏幕。
- 指到一项时，底色和图标一起变成强调色，图标轻轻动一下。键盘选中时另加一圈描边。
- 出现用 150 毫秒，从任务栏一侧移 8 个单位；第一帧已经看得清，不用等动画。关掉用 90 毫秒。选中一项时立刻消失，不会被截进图里。系统关了动画就没有动画。

### 操作

- 上下键、Home、End、Tab 移动，第一行用左右键在“打开”和“退出”之间切换，回车或空格选中，按首字母跳到那一项，Esc 关掉。用键盘打开时，第一项已经选中。
- 点别处就关掉，点在钉图上也一样（钉图不抢焦点，所以菜单另外留意鼠标按键）。再次右键小图标会重新打开。菜单开着时按了全局快捷键也会关掉，因为菜单里的状态可能已经变了。
- 读屏能读到每一项的名称、快捷键、能不能用，以及现在在哪一项。
- 菜单开着时，小图标自己的名称提示不出现。截图时发现系统会把它盖在菜单上。

## 用什么画的

一个自己画的 Windows 窗口：分层窗口（`UpdateLayeredWindow`），Direct2D 在内存里画，DirectWrite 排字。不用网页，也不占显卡。菜单关掉后窗口、字体和画布全部释放。

| 放在哪 | 管什么 |
| --- | --- |
| `crates/tray-menu/` | 整个菜单：排布、位置、画法、配色、动效、键盘、读屏。不认识 Kinshoko 的业务 |
| `src-tauri/src/desktop/tray/look.rs` | 把 `model::rows` 的结果换成菜单的内容：哪个图标、哪一组、快捷键怎么写 |
| `src-tauri/src/desktop/tray.rs` | 取小图标的位置和当前状态，打开菜单，执行选中的项 |

试过或想过、没有用的：

- **系统菜单自绘**（`MF_OWNERDRAW`）：行能自己画，外框、边距和圆角改不了，阴影和选中效果也对不上。
- **网页窗口**：好画，但要么常驻一个网页进程，要么每次右键等它启动。
- **在菜单里显示剪贴板的缩略图**：读图会让绘画软件当场把整张图交出来，大图要等，还会占住剪贴板。只问“有没有图片”不会。
- **亚克力透明底**：纸在主界面里就不透明，字压在画面上也更难读。

字体是从应用自带的字体里抽出的一小份，共约 100 KB，中文只有菜单用到的字。改了菜单的中文，要把新字加进 `crates/tray-menu/assets/han.txt` 再跑 `subset.py`；漏了会有测试报出来。别的语言和缺的字用系统字体补。

## 实测

@@MEASURE@@

## 图

放大的单张是原始像素的 PNG，带桌面的整图存成 JPG。

| 情形 | 单张 | 整个桌面 |
| --- | --- | --- |
| 平时 | [normal](shots/normal.png) | [normal-desktop](shots/normal-desktop.jpg) |
| 指到截图 | [hover-capture](shots/hover-capture.png) | |
| 指到收起钉图 | [hover](shots/hover.png) | [hover-desktop](shots/hover-desktop.jpg) |
| 指到退出 | [hover-quit](shots/hover-quit.png) | |
| 没有钉图，剪贴板没有图片 | [empty](shots/empty.png) | [empty-desktop](shots/empty-desktop.jpg) |
| 钉图已收起 | [hidden](shots/hidden.png) | [hidden-desktop](shots/hidden-desktop.jpg) |
| 订阅有新图 | [news](shots/news.png) | [news-desktop](shots/news-desktop.jpg) |
| 夜间 | [night](shots/night.png) | [night-desktop](shots/night-desktop.jpg) |
| 英文 | [english](shots/english.png) | [english-desktop](shots/english-desktop.jpg) |
| 键盘选中 | [keyboard](shots/keyboard.png) | |
| 只用键盘打开（Win+B，再按菜单键） | [keyboard-only](shots/keyboard-only.png) | |
| 缩放 125% | [day-125](shots/day-125.png)、[night-125](shots/night-125.png) | |
| 缩放 150% | [day-150](shots/day-150.png)、[night-150](shots/night-150.png) | [day-150-desktop](shots/day-150-desktop.jpg) |
| 缩放 175% | [day-175](shots/day-175.png)、[night-175](shots/night-175.png) | [night-175-desktop](shots/night-175-desktop.jpg) |
| 任务栏在左、上、右、下 | | [左](shots/edge-left.jpg)、[上](shots/edge-top.jpg)、[右](shots/edge-right.jpg)、[下](shots/edge-bottom.jpg) |

短录屏：[open-to-close.mp4](shots/open-to-close.mp4)，缩放 150%。桌面上的画和钉图取自 Pepper&Carrot，出处见 [capture/art/CREDITS.md](capture/art/CREDITS.md)。

## 没有验证的

- **缩放 200%**：出图的机器在 1920×1080 下最大只能到 175%，也换不到更高的分辨率。200% 只有排布和位置的单元测试。
- **多块屏幕**：机器只有一块。副屏、左侧屏（负坐标）和两屏缩放不同时，只测过位置的计算。
- **Windows 11 家庭版和专业版**：出图用的是 Windows Server 2025（和 Windows 11 24H2 同一代界面）；四边任务栏用的是 Windows Server 2022（和 Windows 10 同一代），因为 Windows 11 只允许任务栏在下方。四边那几张是示例程序，不是整个应用。
- **读屏软件**：查过系统无障碍接口里的名称、快捷键和焦点，没有听过“讲述人”实际怎么读。
- **高对比度**：写了配色，没有看过真图。
- **数位笔**：没有试过菜单开着时用笔点钉图或画布，菜单会不会关。
- **正式构建**：时间和内存都来自 debug 构建，云端虚拟机，没有独立显卡。
- **订阅新图的数量**：出图的机器没有登录订阅，数字由环境变量 `KINSHOKO_TRAY_NEWS` 给出，只在 debug 构建里有效。

## 并回去

1. 保留 `crates/tray-menu/`、`look.rs`、`tray.rs` 和根目录 `Cargo.toml` 的改动。`feat/v14-tray-menu` 到 `cde6761` 的修复已经合在里面，菜单用的是那边的 `popup.rs`：一次只开一个，退出时先关菜单。
2. 删掉 `.github/workflows/tray-menu-proto.yml`、`tray.rs` 里的 `KINSHOKO_TRAY_NEWS`，以及 `tray.rs`、`look.rs` 里打印耗时的两行。
3. `docs/prototypes/v14-tray-menu-native/` 是否保留由维护者决定；`capture/` 只给这次出图用。
