# 档位、层级与共用类

这份文件是写样式时取数值的地方：字号、圆角、控件高度、层级、不可用、半透明面板、动效各有哪几档，共用类有哪些，样式写在哪个文件里。颜色令牌见 [tokens.md](tokens.md)。

数值的唯一来源是 `src/styles/tokens.css` 与合成材质的 `src/styles/tokens-materials.css`（分工见 [tokens.md](tokens.md)）。这里只写有哪几档、各用在哪里；两边对不上时以令牌文件为准，并在同一个 PR 里改这份文件。

## 字号

只有三档：16、13、12 px。

| 档 | 用在哪里 |
| --- | --- |
| 16 | 页面与对话框标题、侧栏标题、详情文件名、画师头像首字（列表除外）、滚动条位置气泡 |
| 13 | 正文、控件文字、菜单行 |
| 12 | 分组名、说明、角标、快捷键提示 |

菜单行与下拉候选都是 13 px，菜单标题与分组名共用 `.k-section-label`（12 px），没有字号例外。

## 字重

界面只用 400（常规，含 `normal`）、500（中等）、600（半粗）。`@font-face` 中的范围描述可变字体支持的字重。详情文件名和标题用 16 px、600 字重、24 px 行高，与行尾按钮对齐。

## 圆角

都在 4 px 网格上，由外向内排：内圆角 = 外圆角 − 内边距，最小 4。

| 令牌 | 值 | 典型用处 |
| --- | --- | --- |
| `--r-xs` | 4 | 最内层的小块 |
| `--r-s` | 8 | 菜单项、分段项、开关 |
| `--r` | 12 | 主窗口的输入框、按钮、面板、浮层 |
| `--r-l` | 16 | 轻提示、通知卡 |
| `--r-xl` | 20 | dock 与它的托盘、拖入提示 |
| `--r-2xl` | 32 | 对话框 |
| `--r-pill` | 999 | 胶囊、圆形 |

玻璃岛的外圆角看里面装什么：装 32 px 方形按钮、分段或窗口控件的岛（订阅页顶行的 `.pw-top-island`）取 `--r`，内边距 4，里面的件取 `--r-s`（12 − 4，同心）；只装圆形控件的（图片大小浮岛、状态胶囊）取 `--r-pill`。

### 纸感层的同心阶梯

对话框、设置页里的分组面、分段与选择浮层用一组更紧的同心圆角（[tokens.md](tokens.md)“纸感表面”）。这组是 4 px 网格的例外：外层 14、内边距 3 与 5 都不在网格上，为的是让每一层的内圆角正好等于外圆角减内边距，视觉上同心。

| 令牌 | 值 | 用处 |
| --- | --- | --- |
| `--r-group` | 14 | 无外框的分组面（`--paper-1`）：设置组、勾选列表、对象摘要 |
| `--r-ctl` | 10 | 分组面里的控件与分段槽、纸面上的字段（`--field-radius`） |
| `--r-ctl-in` | 7 | 分段槽里的滑块（10 − 3 内边距）、选择浮层的行（12 − 5） |
| `--picker-pad` | 5 | 选择浮层的内边距（外圆角取 `--r`，12） |

`src/ui/popupWizard.guard.test.ts` 检查这两组差值：`--r` − `--picker-pad` = `--r-ctl-in`，分段槽 `--r-ctl` 减它的 3 px 内边距 = `--r-ctl-in`。

三组同心关系不要混用：

| 部件 | 外圆角 | 内边距 | 里面的圆角 |
| --- | --- | --- | --- |
| 菜单、下拉、气泡（`.k-popup`） | 12 | 6 | 8（例外，不按差值算） |
| 选择浮层（`.k-picker`） | 12 | 5 | 7 |
| 普通分段（`.k-seg`） | 12 | 4 | 8 |
| 纸感分段（`.k-seg.is-paper`） | 10 | 3 | 7 |

## 控件高度

| 令牌 | 值 | 用在哪里 |
| --- | --- | --- |
| `--h-xs` | 24 | 区头、折叠区头里与 12 px 字并排的小动作（`.k-btn.is-xs`、`.k-icon-btn.is-sm`）；行尾的 `⋯` |
| `--h-sm` | 28 | 紧凑的按钮、分段项 |
| `--h` | 32 | 按钮、输入框、下拉、设置里的查找框 |
| `--h-lg` | 40 | 顶栏查找框、顶栏导入按钮 |

按钮、图标按钮、输入框、下拉、分段项、dock 项、图标轨按钮的高度只取这四档；例外是纸感分段的一段 26（槽内边距 3，整条正好 32）。图标按钮的 `.is-sm` 是 24（`--h-xs`），比文字按钮的 `.is-sm`（28）小一档：它和 12 px 字、侧栏行里的张数并排。胶囊（22）、标签（26 / 28）、侧栏行（30）、角标不是控件，不在此列。

## 画师头像

| 尺寸 | 用在哪里 |
| --- | --- |
| 54 | 单画师页卷首（1 px `--line` 细边线） |
| 50 | 目录卡与全站搜索卡（压住作品左下角 14 px，外圈 3 px 卡片纸面色描边环） |
| 30 | 目录列表 |

首字在 54 与 50 px 里用 16 px，在 30 px 里用 13 px。规则见 [components.md](components.md#画师名牌)。

## 页面骨架高度

| 令牌 | 值 | 用在哪里 |
| --- | --- | --- |
| `--page-topbar-h` | 56 | 页面顶栏；侧栏、详情栏与启动画面的同高头部也对齐它 |
| `--page-subbar-h` | 48 | 顶栏下面可选的次栏；没有次栏的页面不占这一行 |

这两个值只写在 `PageFrame` 与需要对齐顶栏的窗口框架里，功能样式不再写 56 / 48 px。

单画师页卷首名片最小高度为 80 px，容器宽度不超过 359 px 时为 108 px。按钮换行时名片随内容增高，作品墙从名片下方开始。

## 对话框间距

| 令牌 | px | 用途 |
| --- | ---: | --- |
| `--dialog-gap` | 16 | 组与组之间：标题组、正文里的每一组、底栏 |
| `--dialog-gap-in` | 8 | 组里一项与一项之间：标题与说明、底栏按钮 |

组间是组内的 2 倍，由对话框外壳给（`src/ui/ui-dock.css`），各对话框不再自己写竖排间距。规则见 [layout-rules.md](layout-rules.md)。

## 右下角通知

| 令牌 | px | 用途 |
| --- | ---: | --- |
| `--notice-min-w` | 220 | 轻提示最小宽度，接近图片大小滑条浮岛 |
| `--notice-max-w` | 340 | 轻提示的最大宽度，通知卡的宽度 |
| `--notice-pad` | 8 | 通知内边距 |
| `--notice-gap` | 12 | 行首图标、文字与行末操作之间的间距 |

行首图标的底是一个浅槽：`--sunken` 底加 `--notice-icon-inset`（见 [tokens.md](tokens.md)“字段”）。

轻提示按内容在 `--notice-min-w` 到 `--notice-max-w` 之间伸缩，与通知卡同时在时拉到一样宽；通知卡总是最大宽度。可用空间更窄时随容器收窄。行末操作离右边和图标槽离左边都是 `--notice-pad`。用哪一种、怎么排见 [notifications.md](notifications.md)。

## 层级

10 以上的 `z-index` 只用下表的令牌，数值从下往上排。组件内部 1–9 的叠放不用令牌，留在组件自己的样式表里。

| 层 | 值 | 令牌 | 用在哪里 |
| --- | --- | --- | --- |
| 窄窗口浮出的详情面板 | 30 | `--z-pane-float` | `.inspector[data-float]`（`src/shell/inspector.css`） |
| 窄窗口顶栏下的临时侧栏 | 31 | `--z-sidebar-float` | `.sidebar-slot[data-float]`（`src/shell/sidebar.css`） |
| 界面特效层 | 38 | `--z-fx` | `.fx-layer`（`src/shell/seal-fx.css`） |
| 通知卡 | 50 | `--z-task` | `.k-notice-lane`（`src/ui/notice.css`） |
| 拖入提示 | 80 | `--z-drop` | `.k-drop-hint`（`src/ui/dialogs-tasks.css`） |
| 对话框与它的遮罩 | 91 | `--z-dialog` | `.k-backdrop`、`.k-dialog`（`src/ui/ui-dock.css`）。两者同层，按打开的先后叠放，后开的遮罩因此盖住先开的对话框 |
| 轻提示 | 93（每条 `100 − 序号` 叠在容器内） | `--z-toast` | `.k-toasts`（`src/ui/toast.css`） |
| 浮层（菜单、下拉、选择浮层、气泡、悬停提示） | 95 | `--z-popup` | `.k-positioner`（`src/ui/ui.css`） |
| 左栏拖文件夹的落点线 | 299 | `--z-drag-line` | `src/shell/sidebar.css` |
| 左栏拖着的那一张 | 300 | `--z-drag` | 同上 |
| 启动画面 | 1000 | `--z-splash` | `.startup-splash`（`src/shell/startup-splash.css`） |
| 菜单调试面板（只在开发时出现） | 9999 | `--z-debug` | `.k-menu-debug`（`src/ui/menu.css`） |

浮层高于对话框，所以对话框里的下拉能盖住对话框。轻提示夹在两者之间：对话框开着时仍看得见，并让到窗口顶部居中，不压底栏的按钮（见 [interaction-flows.md](interaction-flows.md#通知)）；它不盖住正在点选的菜单、下拉与选择浮层；提示自己的悬停说明是浮层，照样在它上面。轻提示的容器不接指针（`pointer-events: none`），只有看得见的卡片接。`src/styles/layers.styles.test.ts` 核对这几层的先后。新加一层时先找能不能落进已有的一层，确实不行再在表里插一行。

## 不可用

一个值：透明度 0.5，令牌 `--disabled-opacity`。`:disabled`、`[data-disabled]`、`[aria-disabled]` 的规则都用它，不按地方另调深浅。

## 半透明浮动面板

一种配方：底色 `--glass-bg`（`--surface` 的 86%），模糊 `--glass-blur`（`blur(18px) saturate(1.2)`）。

用它的：dock、dock 托盘、图片大小浮岛、订阅页顶行的玻璃岛、打标进度、轻提示、通知卡。顶行玻璃岛贴着窗沿常驻，投影用比 `--shadow-pop` 轻一档的 `--island-lift`。钉图上的墨色提示条（`src/desktop/capture.css`）只用模糊，底色仍是墨色。

菜单、下拉、可搜索下拉与气泡统一用 `.k-popup`：12 圆角、6 内边距、1 px `--pop-edge` 描边、`--paper-0` 底（`--surface` 的别名）、`--shadow-float` 双层投影，模糊取 `--popup-blur`（`blur(18px) saturate(135%)`）。这一外形与半透明浮动面板分开。

## 动效

时长与曲线不另写数值，只用下面这些。系统开启减弱动效时，样式里的时长令牌都归零（只留 `--t-calm`），脚本里的过渡读 `src/ui/reducedMotion.ts` 直接到终态。

**样式表令牌**（`tokens.css`）

| 令牌 | 值 | 用在哪里 |
| --- | --- | --- |
| `--t-fast` | 120 ms | 悬停、按下这类小的状态变化 |
| `--t` | 200 ms | 一般的状态变化；图标轨图标移出 |
| `--t-slow` | 260 ms | 指示块滑到新位置、面板开合 |
| `--t-pop` | 220 ms | 浮层进出 |
| `--t-icon` | 420 ms | 图标轨图标的悬停动作 |
| `--ease` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | 不带回弹的过渡 |
| `--spring` | `cubic-bezier(0.2, 0.9, 0.25, 1.05)` | 带一点回弹的过渡 |
| `--spring-island` | `linear(...)`（`arcSpring.island` 采样） | 右下角的后台进度胶囊、水彩盘与打不开时的说明，过头一点再落回 |
| `--spring-exit-settle` | `linear(...)`（`1 - e^(-7t)·cos(6t)` 采样） | 图片墙删除离场（Peel）后的空位弹簧收拢 |

**有名字的单项时长**（`tokens.css`，只用在登记的那一处）

| 令牌 | 值 | 用在哪里 |
| --- | --- | --- |
| `--t-progress` | 600 ms | 打标进度环的弧长变化（`src/wall/wall-floats.css`）；水彩盘一格上色（`src/colors/colors.css`） |
| `--t-wash` | 480 ms | 选色区展开时色谱从左往右化开（`src/colors/colors.css`） |
| `--t-indicator` | 360 ms | 左栏选中短条滑动（`src/library/useIndicatorSlide.ts`） |
| `--t-island` | 560 ms | 右下角的后台进度胶囊变形、进出（`src/ui/Island.tsx`、`src/wall/wall-floats.css`）；水彩盘各格落下、长满和收笔，顶栏打不开时的一格颜料与说明（`src/colors/colors.css`）；补完后图片墙自己换新时，其余的图让开（`src/workspace/LibraryWorkspace.tsx`） |
| `--t-fold` | 400 ms | 选色区往下展开，收起仍用 `--t-slow`（`src/colors/colors.css`） |
| `--t-stagger` | 18 ms | 侧栏目录展开时各行依次落下，每行晚这么多（`src/shell/sidebar.css`）；选色区展开时的试色、水彩盘的各格也按它错开（`src/colors/colors.css`） |
| `--t-toast` | 400 ms | 轻提示叠放与展开时的位移（`src/ui/toast.css`） |
| `--t-calm` | 150 ms | 减弱动效时留下的短淡入淡出，只有这一项不归零（图片页与订阅页互换，`src/shell/page-swap.css`） |
| `--t-splash` | 360 ms | 启动画面退场时标志与文字淡出（`src/shell/startup-splash.css`） |
| `--t-splash-hold` | 250 ms | 启动画面退场前标志多停的一会儿（同上） |
| `--t-exit-settle` | 520 ms | 图片墙删除离场（Peel）后空位弹簧收拢的时长（`src/wall/exit/`） |

**脚本里的过渡**都从 `src/ui/motion.ts` 引用，不另写数值：

| 名称 | 档位 | 用在哪里 |
| --- | --- | --- |
| `arcSpring` | snappy 260 ms、morph 420 ms、smooth 400 ms | dock、悬浮栏、图片大小浮岛、对话框高度、查看器飞入、订阅页画师岛随卷首名片展开收起 |
| `arcSpring.island` | 460 ms，比 morph 软一点 | 只给右下角的后台进度胶囊的宽度（`src/ui/Island.tsx`） |
| `spring` | fast 80、moderate 160、slow 240 ms，只用 moderate | `FluidList` 的悬停高亮 |

**例外**

- 级联菜单用 `src/ui/menu/timing.ts` 的时间常量与回弹（淡入 170、位移 360 ms），退场只淡出，不并入通用档位。
- 封印与释放演出、安全模式遮蔽是品牌不变项，数值不动：卡片遮蔽的过渡在 `src/wall/wall.css`，演出层 `.fx-*` 在 `src/shell/seal-fx.css`。
- 循环播放的动画（呼吸、转圈）有自己的周期。

## 共用类

界面上反复出现的东西用 `src/ui/` 里的共用类或组件，不在功能样式表里另写一份。

| 东西 | 类或组件 | 写在哪里 |
| --- | --- | --- |
| 按钮（普通、主要、危险） | `.k-btn`、`.k-btn.is-primary`、`.k-btn.is-danger`；尺寸 `.is-xs`（24）、`.is-sm`（28）、`.is-lg`（40） | `src/ui/ui.css` |
| 低强调按钮 | `.k-btn.is-quiet`（按钮行里的无底按钮，补救没做成的事加 `.is-warn` 警示语气，能撤销的清理加 `.is-danger` 安静危险）、`.k-link`（文字里的操作链接） | `src/ui/ui.css` |
| 能撤销的移出、删除（图标按钮） | `.k-icon-btn.is-danger`：平时同图标按钮，悬停、按下出 `--danger-soft` 底、`--danger-strong` 字 | `src/ui/dialogs-tasks.css` |
| 复选框、勾选列表 | `Checkbox`、`CheckItem`、`CheckList`（`.k-checkbox`、`.k-check-item`、`.k-checklist`），见 [checkbox.md](checkbox.md) | `src/ui/Checkbox.tsx`、`src/ui/ui.css` |
| 图标按钮 | `.k-icon-btn` | `src/ui/ui.css` |
| 控件里的单行文字 | `.k-label` | `src/ui/ui.css` |
| 输入框 | `.k-input` | `src/ui/fields.css` |
| 下拉、可搜索下拉 | `Select`、`Combobox`（`.k-select`、`.k-combo`） | `src/ui/` |
| 选择浮层 | `PickerPopover`；表单字段用 `PickerField`（`.k-picker`，字段外形同 `.k-select`） | `src/ui/paper-controls.css` |
| 浮层外壳 | `.k-positioner`、`.k-popup` | `src/ui/ui.css` |
| 菜单 | `Menu`（`src/ui/menu/`） | `src/ui/menu.css` |
| 分段控件 | 主窗口里普通的 `Segmented`（`.k-seg`）；纸面上纸感的 `SegmentedControl`、`Segmented` 加 `paper`（`.k-seg.is-paper`） | `src/ui/ui.css`、`src/ui/paper-controls.css` |
| 开关 | `Switch`（`.k-switch`） | `src/ui/` |
| 悬停提示 | `Tip`（`.k-tip`）与 Dock（`.k-dock-tip`）共用纸面、墨字、6 / 10 内边距 | `src/ui/ui-dock.css` |
| 右下角通知 | `useToast`、`NoticeCard`，见 [notifications.md](notifications.md) | `src/ui/notice.css`、`src/ui/toast.css` |
| 进度条 | `Progress`（`.k-progress`） | `src/ui/ui.css` |
| 对话框 | `.k-dialog`、`DialogHeight` | `src/ui/ui-dock.css` |
| 设置行 | `SettingsList`（`.k-set-row`），宽度与对齐见 [layout-rules.md](layout-rules.md)“设置行” | `src/settings/settings.css` |
| 折叠的少用内容（“详情”“进阶选项”） | `Disclosure`（`.k-more`）：原生 `details`，不用浏览器的三角；行首 12 px `ChevronRight`、`--ink-3`，展开时用 `--t` 转 90 度，开关最小高 24（`--h-xs`），展开的说明文字与开关的文字左对齐，字段与箭头左对齐 | `src/ui/Disclosure.tsx`、`src/settings/settings.css` |
| 分组托盘 | `.k-tray`（设置组、名单、勾选列表、带说明的单选共用） | `src/ui/ui-dock.css` |
| 名单 | `.k-list k-tray` 加 `.k-list-row`：行的排布在前者，底、圆角与行间细线都由托盘给，不单写 `.k-list` | `src/ui/ui-dock.css` |
| 带说明的单选 | `ChoiceGroup`（`.k-radio-cards`），见 [radio.md](radio.md) | `src/ui/ChoiceGroup.tsx`、`src/ui/dialogs.css` |
| 对象摘要 | `ObjectSummary`（`.k-object-summary`，见 [layout-rules.md](layout-rules.md)“短事实成块”） | `src/ui/dialogs.css` |
| 单独成条的风险提醒 | `RiskNote`（同上） | `src/ui/paper-controls.css` |
| 胶囊 | `.k-pill`（`.is-ok`、`.is-warn`、`.is-accent`、`.is-mine`）；没有语气的（如“默认”）和 `.k-token.is-surface`（显示名里的别名）落在托盘上时换 `--seg-track` 底加一圈 1 px `--pop-edge`，字仍是 `--ink-2` | `src/ui/ui-dock.css`、`src/ui/token.css` |
| 菜单行尾的快捷键 | `.k-kbd`（淡色小字，不画键帽） | `src/ui/ui.css` |
| 快捷键设置、悬停提示里的按键名 | `Keys`（`.k-keys`、`.k-key`，画键帽） | `src/ui/ui-dock.css` |
| 侧栏行 | `.k-row`（30 高，图标、名字、张数；选中是指示条） | `src/ui/row.css` |
| Dock | `Dock`（`.k-dock`） | `src/ui/ui-dock.css` |
| 计数角标 | `.k-badge`（图标按钮右上角的墨色数字，图标轨与 Dock 共用） | `src/ui/ui-dock.css` |
| 图片四角的标记 | `CardMarks`、`CardCheck`、`MediaCardFrame` 的 `corners`（`.k-mark` 22 高，动作条 `.k-mark-bar` 28 高、按钮 `.k-mark-act` 24），见 [corner-marks.md](corner-marks.md) | `src/ui/CardMarks.tsx`、`src/ui/card-marks.css` |
| 16 px 标题 | `.k-title`（页面、侧栏、对话框、设置页的标题；外边距与对齐由所在区域另写） | `src/ui/ui.css` |
| 12 px 分组名 | `.k-section-label`（菜单、字段、浮层里的分组名；菜单里加 `.is-menu` 与选项文字对齐） | `src/ui/ui.css` |
| 说明文字 | `.k-description`（12 / 18，次要墨色；段前间距加 `.is-spaced`；正文档加 `.is-body`，13 px、行高继承） | `src/ui/ui.css` |
| 报错文字 | `.k-error-text`（12 px，危险色，行高继承；底框加 `.is-boxed`，字段图标行加 `.is-field`） | `src/ui/ui.css` |
| 原因与重试 | `RetryNotice`（`.k-retry.is-inline` 横条、`.k-retry.is-block` 整块；不收 `className`） | `src/ui/RetryNotice.tsx`、`src/ui/paper-controls.css` |
| 空状态 | `EmptyState`（`.k-empty.is-page` 整页、`.k-empty.is-list` 列表内，段前间距用 `spaced`；标题必填，说明与操作可选） | `src/ui/EmptyState.tsx`、`src/ui/empty-state.css` |
| 标签块与块内操作 | `.k-token`（24 / 26 / 28 px、圆角与底色修饰类）、`.k-token-action`（16 / 18 / 20 px） | `src/ui/token.css` |
| 转圈 | `.k-spinner`（颜色继承，强调色加 `.is-accent`；尺寸沿用图标） | `src/ui/spinner.css` |

详情面板一级标签使用 `.is-inspector.is-primary-tag`：没有底和内边距，13 px 字与 20 px 名称行高；作者另加 `.is-title`，16 px、600、24 px 行高；一般标签最小 26 px、内边距 `4px 8px`、12 px 字与 18 px 名称行高。一级修饰类的优先级高于一般档，避免一般规则覆盖。

## 样式写在哪里

- **令牌**只写在 `src/styles/tokens.css` 与 `src/styles/tokens-materials.css`，其他样式表只写 `var(--token)`。
- **共用类**写在 `src/ui/` 的样式表里。
- **样式表跟着部件走。** 一个部件的规则写在一份样式表里，和它的组件放在同一个文件夹（如 `src/wall/wall.css`、`src/shell/sidebar.css`、`src/settings/settings.css`），只管那一块。`src/styles/` 只放 `tokens.css`、`tokens-materials.css` 与 `base.css`。
- 一个类的基础规则只写在一份样式表里，不在另一份里写同名规则去覆盖它。`src/styles/single-base-rule.styles.test.ts` 会挡住。
- 一份样式表保持在 20 KB 以内；超了按职责拆，文件名说明它管什么。
- 每个页面一份样式入口（窗口与页面的对应见 `src/entries/windows.ts`）：主窗口是 `src/styles.css`，截图框选与钉图菜单窗口共用 `src/entries/desktop.css`。每份入口先写同一行 `@layer tokens, base, ui, layout, feature;`，再用带 `layer(...)` 的 `@import` 导入这个页面用到的样式表；各入口的次序与归层都取主窗口入口的一段子序列，每份样式表至少由一个入口导入。生产 TS 只由页面脚本导入自己的样式入口（`src/main.tsx`、`src/entries/*.tsx`），不绕过入口导入部件样式。
- 层优先级高于选择器特异性：普通规则按 `tokens` < `base` < `ui` < `layout` < `feature` 取胜，同一层内仍按导入次序。挪动层、次序或把规则搬到别的文件前，先确认没有靠层或次序取胜的规则。
- 归层口径：`tokens` 放令牌，`base` 放元素基础样式，`ui` 放共用件、共用类与必须留在共用件之下的低层旧规则，`layout` 放窗口框架、顶栏与侧栏骨架，`feature` 放功能界面和它对共用件的定制。`feature` 里的共用件定制必须像类名一样标明区域，不回收成共用类。现在的低层旧规则是 `src/search/search.css`（顶栏查找框底子）、`src/library/tag-panel.css`（标签行与别名编辑器的底子）和 `src/shell/sidebar-base.css`（`.k-row` 之下的侧栏行底子）。
- 已知要保住的次序：
  - `src/settings/settings.css` 早于 `src/ui/dialogs.css`：后者减弱动效的规则要盖过设置页签的过渡。
  - 叠成一摞的图集（`src/wall/wall.css` 后半）排在卡片规则与 `src/wall/wall-floats.css` 之后。
  - `src/shell/sidebar-base.css` 早于 `src/ui/row.css`，`src/shell/sidebar.css` 排在 `src/shell/frame.css`、`topbar.css` 之后：侧栏的行也带 `.k-row`，前者要让 `.k-row` 盖过，后者要盖过共用类。
- `:focus-visible` 的全局默认在 `ui` 层；`feature` 层的局部焦点例外能按层覆盖它，例外仍只准写令牌、`0` 或 `none`，`src/styles/focus.styles.test.ts` 会挡住。
- 新规则写进组件旁边的样式表，不往 `src/styles/` 里加；新样式表同时写进用到它的样式入口与 `src/styles/layers.styles.test.ts` 的归层表。只给辅助窗口用的样式表（如 `src/desktop/capture.css`）不进主窗口入口，在归层表的 `NOT_IN_MAIN` 里写明理由。
- 卡片、侧栏里的块随自己的宽度换列数或把文字按钮收成图标时，用容器查询（`container-type: inline-size` 加 `@container`），不按窗口宽度写媒体查询；断点写在那块的样式表里并说明按什么宽度算。要按宽度算出每张图的位置时，用 `ResizeObserver` 量容器（参考组页的图，`src/desktop/MemberPlates.tsx`）。

### 挡住回退的测试

下面这些样式测试扫描全部样式表，发现档位以外的写法就失败；确有理由的例外登记在测试里并写理由，例外用完了没删也会失败。

- `src/styles/tokens.styles.test.ts`：令牌文件以外写死的颜色、在别处给令牌另取值、`:root` 里重复的令牌、没登记的自写投影
- `src/styles/focus.styles.test.ts`：焦点环以外的焦点写法；去掉焦点环又没有别的焦点提示
- `src/ui/popup.styles.test.ts`：浮层外形
- `src/styles/motion.styles.test.ts`：令牌文件以外的 `transition`、`animation` 里写死的时长
- `src/styles/scales.styles.test.ts`：超出三档的字号和字重（含 `font` 简写）、10 以上的 `z-index` 数字、不可用规则里写死的透明度、写死的 `backdrop-filter`、写成数值的圆角
- `src/ui/headings.styles.test.ts`：`.k-title`、`.k-section-label` 以外另写的标题、分组名字形，以及收掉的旧类名
- `src/ui/note-error.styles.test.ts`：`.k-description`、`.k-error-text` 以外另写的说明、报错字形，以及收掉的旧类名
- `src/ui/scrollArea.styles.test.ts`：没登记成滚动区视口的竖向滚动、自己写的滚动条样式
- `src/ui/checkbox.guard.test.ts`：扫描生产 TSX，挡住原生复选框
- `src/ui/popupWizard.guard.test.ts`：扫描生产 CSS 与 TSX，挡住原生下拉与单选、三层以上的框、托盘套托盘、会滚的菜单与菜单里的键帽、设置窗上叠大对话框，以及行首引号、半角冒号；也读 `e2e/` 的源码，挡住过时的选择写法。扫描本身在 `src/ui/popupWizard.scan.ts`
- `src/ui/low-emphasis-buttons.styles.test.ts`：扫描全部 CSS、TS、TSX，挡住低强调按钮旧类名的用处和样式定义
- `src/ui/empty-state.styles.test.ts`：扫描生产 CSS、TS、TSX，挡住空状态旧类名；锁住两档共用样式与可搜索下拉的行布局
- `src/ui/emptyState.guard.test.ts`：扫描生产 TSX 与 CSS，挡住名单空着时直接画的原生元素、另起的 `xxx-empty` 类，以及借 `className` 改 `EmptyState` 字形、颜色、间距的规则
- `src/ui/retryNotice.guard.test.ts`：扫描生产 TSX 与 CSS，挡住手写的“报错文字加重试按钮”，以及在别处改 `.k-retry` 的规则
- `src/ui/token.styles.test.ts`：挡住标签块旧类名与区域字形、颜色、尺寸覆盖；锁住共用档位、一级标签 28 px 与可信度三档
- `src/ui/card-marks.styles.test.ts`：图片四角标记的材质、分工、显隐与跟随
- `src/ui/l1-primitives.styles.test.ts`：业务模块直接拼底层对话框、手写底部操作区、重写顶栏 / 次栏高度数字、复制卡片选中描边
- `src/styles/layers.styles.test.ts`：每份样式入口的层声明、每份样式表的归层与次序、各入口之间次序一致，以及生产 TS 绕过入口直接导入部件样式
- `src/styles/single-base-rule.styles.test.ts`：一个类的基础规则写在两份样式表里；`src/styles.css` 不先导入 `tokens.css`
