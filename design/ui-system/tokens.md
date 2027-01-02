# 令牌与焦点环

## 令牌来源

界面令牌只在两份令牌文件的 `:root` 里，档位见 [scales.md](scales.md)：

- `src/styles/tokens.css`：基础令牌。颜色、封印书的 `--seal-acc`、圆角、控件与页面骨架高度、层级、动效时长、凹槽、毛玻璃与弹出层模糊（`--popup-blur`），以及全局减弱动效规则。
- `src/styles/tokens-materials.css`：由基础令牌合成的材质。滑条与圆钮、实体按钮、主纸与纸边、折痕、拿起与落点、图库托盘、主次按钮，订阅页的画布卡片（`--canvas-card*`、`--thumb-empty`）与单画师页卷首名片（`--hero-lift`）、顶行玻璃岛（`--island-lift`、`--seg-thumb-in-glass*`）与 Dock 头像细环（`--dock-avatar-ring`），图片四角的标记（`--mark-flat`、`--mark-edge` 平贴，`--mark-up`、`--mark-lift` 浮起），钉图右键菜单顶部的凹槽与十格透明度（`--pin-slot*`、`--pin-key-*`、`--pin-cell-*`），以及连续圆角（`corner-shape: superellipse`）与它的正圆排除名单。它在入口里紧跟 `tokens.css` 导入，同属 `tokens` 层。
- 两份各自不超过 20 KB（`src/styles/tokensSize.styles.test.ts`）；层级、页面骨架高度、模糊与减弱动效必须留在 `tokens.css`。
- 改颜色只改令牌文件。其他样式表只写 `var(--token)`，不写十六进制颜色。
- `src/styles/tokens.styles.test.ts` 扫描 `src/` 下所有样式表，在两份令牌文件之外发现写死的颜色就失败：十六进制、颜色名，以及直接写数值的 `rgb()`、`hsl()`、`oklch()` 等颜色函数都算；`color-mix()` 里混令牌可以。确有理由写死的，列进该测试的例外并写明理由。同一份测试也不让别的样式表给令牌另取值，或让同一个令牌在 `:root` 里写两次。
- claude.ai 上的 Kinshoko 设计系统（`project/README.md`、`tokens.json`）从这两份文件导出。改了令牌就把新值同步过去；两边不一致时以令牌文件为准。
- 查颜色只看两份令牌文件，不必在各个组件样式表里搜。

### 日间与夜间

- 日夜两个值写在同一条声明里，先日间后夜间：`--ink: light-dark(#2b2747, #f4ecdc);`。
- 取哪个值由用到令牌的元素的 `color-scheme` 决定：`:root` 是 `light dark`（跟随系统），`data-theme="light"` 与 `data-theme="dark"` 各强制一种，`.k-dock.is-dark` 在日间也是 `dark`。
- 这几条规则只切 `color-scheme`，不重写令牌。新令牌照这个写法加，不另开夜间块。
- `light-dark()` 只装颜色，长度、透明度百分比放不进去。
- 阴影某一层的模糊半径日夜不同时，拆成两层，各写各的半径，颜色分别是 `light-dark(日间色, transparent)` 与 `light-dark(transparent, 夜间色)`（见 `--range-inset`）。一边多出的一层，另一边写 `transparent`。
- 要按透明度用的颜色令牌（如 `--contact`），在用处写 `color-mix(in srgb, var(--contact) 30%, transparent)`。
- `--seal-acc` 是品牌不变项，保留原型的三条规则，不改成 `light-dark()`。

## 强调、人工、警告

三种颜色各管一件事，不能互相借用。

| 令牌 | 意思 | 日间 | 夜间 |
| --- | --- | --- | --- |
| `--accent`、`--accent-soft` | 选中、焦点、指示条 | 樱 `#e0768f` | 金 `#e3b34f` |
| `--manual`、`--manual-soft`、`--manual-strong` | 画师亲手做的决定 | `#8a5e08`，胶囊字 `#5e4510` | 金 `#e3b34f`，胶囊字 `#f0cf86` |
| `--warn`、`--warn-strong`、`--warn-soft` | 要画师处理的问题 | 琥珀橙 `#a14f12`，胶囊字 `#7c3a0e` 配 `#fbeadb` | `#ec9a56`，胶囊字 `#f6b885` 配 `rgba(236, 154, 86, 0.14)` |

- 强调色用描边加浅底认出来，如 `.chip.pick.is-on`。
- 人工色只用在 `.k-pill.is-mine`：浅底配 `--manual-strong` 字。标签不用人工色，标签按可信度分三档（见 [inspector.md](inspector.md)“标签”）。
- 警告在文字、胶囊和圆点处一律带警告图标（`WarnIcon`，Kubai `TriangleAlert`，跟文字同色）。
- 琥珀橙和危险红（日 `#b23a3a`、夜 `#f08a8a`）色相只差约 26°，所以警告不能只靠颜色。
- `StatusPill tone="warn"` 默认带图标；其他地方在文字前放 `<WarnIcon />`。本身就是图标的地方（订阅行失败、打标“有图没有完成”的状态图标）不另加。
- `--warn` 在 `bg`、`surface`、`surface-2`、`sunken` 上的对比度：日间 4.68–5.67，夜间 6.22–7.79。胶囊字在各自浅底上都过 4.5:1。
- `src/styles/tokens.styles.test.ts` 检查这些对比度，并检查三种颜色互不相同。

## 危险

| 令牌 | 用在哪里 | 日间 | 夜间 |
| --- | --- | --- | --- |
| `--danger` | 危险文字、菜单里的危险项 | `#b23a3a` | `#f08a8a` |
| `--danger-solid` | 确认对话框里的红色实底按钮、缩略图上“移出”小圆盘的悬停 | `#b23a3a` | `#c94a4a` |
| `--guide-red`、`--guide-red-text` | 新手教程的红铅笔，和它写的字 | `#cf3527`、`#a92b1f` | `#ff7a68`、`#ffa294` |
| `--guide-canvas` | 新手教程那张画的纸；夜间换成深纸，只有线稿时线也换成浅色 | `#f4ecdd` | `#1b1929` |
| `--danger-strong`、`--danger-soft` | 安静危险按钮（`.k-btn.is-quiet.is-danger`、`.k-icon-btn.is-danger`）悬停、按下时的字与浅底 | `#8d2525` 配 10% 红 | `#f6a6a6` 配 14% 红 |

- 常驻界面里能撤销的清理（标签分组里的删除）平时不挂红，用 `--ink-2`；只在悬停、按下时出浅红底深红字。红色实底只留给确认对话框。
- `--danger-strong` 叠在 `--danger-soft` 上，落在 `bg`、`surface`、`surface-2`、`sunken` 上都过 4.5:1；它不和 `--warn-strong` 共用一个值。`src/styles/tokens.styles.test.ts` 检查这两条。

## 纸感表面

中性画布上的实心卡片在 `:hover` 和 `:active` 时也要保留实底，不得用半透明的 `--hover` 或 `--press` 覆盖底色。搜索画师卡静止用 `--canvas-card`，悬停用 `--canvas-card-hover`，按下用 `--paper-1`。

对话框、浮层、设置页与它们里面的分组按三层纸叠：先用面的深浅分组，不靠边框和分隔线。

| 令牌 | 层 | 日间 | 夜间 | 用在哪里 |
| --- | --- | --- | --- | --- |
| `--paper-0` | 0 纸 | `--surface` 的别名 | `--surface` 的别名 | 对话框、选择浮层、菜单的底；设置窗的导航与右栏两张纸同色（直接写 `--surface`） |
| `--paper-1` | 1 沙 | `#f4efe6` | `#2d2a41` | 无外框的分组面（设置组、名单、勾选列表、带说明的单选、对象摘要、详情面板的事实托盘、智能文件夹的“自动收集工作台”）、分段槽所在的面、选择浮层的查找框 |
| `--paper-2` | 2 控件 | `#ffffff` | `#34314b` | 分组面里的输入框、分段的浮起滑块、常用标签卡 |

- 设置窗的外框不在这三层里：它是桌面 `--desk`，两张纸放在上面，见 [主窗口的质感](main-window-material.md#设置窗里的两张纸)。
- 分组面不加边框、不加投影，只靠比 0 层略深的沙色和 `--r-group` 圆角认出来。
- 分组面里指针所在的一行用 `--tray-hover`：朝 `--paper-2` 提亮约三分之一，仍看得出是托盘的一部分。
- 对话框上再叠一个对话框时，中间那层遮罩用 `--overlay-stacked`（34% 暖墨）加 `--overlay-stacked-blur`（模糊 2 px），把前后两层拉开。
- 线只有两种，都很淡：`--pop-edge`（浮层与控件的精密外轮廓，10% 暖墨）与 `--paper-rule`（分组面里的分隔线，7%）。树形选择的竖向引导线 `--tree-guide` 与 `--pop-edge` 同深。
- 分段槽 `--seg-track` 在所在的面上再压一档，没有边框；滑块用 `--paper-2` 底加 `--seg-lift` 浮起。托盘里没有语气的胶囊也用这一底，外加一圈 `--pop-edge`：`--surface-2` 与 `--paper-1` 几乎同色，认不出来。
- 纸感层的输入框见下面“字段”。
- 浮起物的投影是两层：近处收紧、远处铺开（`--shadow-float`），颜色带墨紫，日间不用纯黑。`.k-popup` 自己有 1 px `--pop-edge` 描边，只取 `--shadow-float`；没有描边的浮起物取 `--shadow-pop`（前面多一圈同色细环）。

### 字段

`.k-input`、`.k-select`、`PickerField` 与路径槽是同一种字段，样子由四个令牌决定。主窗口与纸面各取一套值，切换写在 `tokens.css` 末尾的 `:where(.k-dialog, .k-popup, .k-paper)` 上；字段的样式只写这四个令牌，不按所在区域另写底色、线和圆角。整页表单落在纸面上时，外层加 `.k-paper`。

| 令牌 | 意思 | 主窗口 | 纸面（对话框、浮层、`.k-paper`） |
| --- | --- | --- | --- |
| `--field-face` | 底 | `--well-floor` | `--paper-2` |
| `--field-line` | 线 | `--well-inset` | `--paper-field`（一圈 1 px `--pop-edge`） |
| `--field-line-hover` | 悬停的线 | `--well-inset-hover` | `--paper-field`，悬停不变 |
| `--field-radius` | 圆角 | `--r`（12） | `--r-ctl`（10） |

- **聚焦**：能打字的字段不画焦点环，换一道线。主窗口写 `--well-focus`（槽口的线变实），纸面写 `--paper-field-focus`（内线变成强调色淡线）；两者外面都是同一圈 3 px 强调色微光，不画黑色双线框。聚焦的线不设 `--field-*` 别名：`src/styles/focus.styles.test.ts` 按这两个名字认。`.k-select` 与 `PickerField` 是按钮，照常画焦点环。
- **槽口只有一份**：`--well-inset` 只在 `tokens.css` 里定义一次，共四层（上沿一线暗、内阴影、半像素一圈线、下沿一线亮）。查找框、字段、备注框、复选框与单选圆圈都引用它，不另抄数值。
- **通知的图标槽**：`--notice-icon-inset` 只有两层，比 `--well-inset` 浅，只用在轻提示和任务卡行首的图标底上。

### 颜色只管三件事

纸感层里的颜色克制：墨色写字，强调色只标“现在选中的是哪个”（勾、焦点、分段当前项的图标），危险红只给最后一项危险操作。张数、路径、快捷键都是 `--ink-2` 或 `--ink-3`，不加颜色。

- 危险红保留 `--danger`（日间 `#b23a3a`），不换成更浅的 `#C84B4B`：后者在菜单纸上只有约 4.5:1，落在悬停的浅红底上不过 4.5:1。

## 焦点环

- 只有一种：`outline: var(--focus-ring)`，2 px 实线 `--accent`（日间樱色、夜间金色）。
- 只在键盘焦点时画（`:focus-visible`）。下拉获得焦点时同样画。
- 查找框、`.k-input`、备注框这些输入类控件获得焦点时不画焦点环：主窗口里换成 `--well-focus`，纸面上换成 `--paper-field-focus`（见上面“字段”）。
- 除此之外，不用 `box-shadow` 或 `--ink` 描边代替焦点环。
- 默认偏移 `outline-offset: var(--focus-offset)`（2 px，画在元素外面）。
- 贴边或外圈会被裁掉的地方用 `var(--focus-inset)`（-2 px，画在元素里面）：设置的竖排页签、分组卡片标题、图片大小旋钮、输入框与下拉（在会滚动的对话框里外圈会被裁掉）、详情面板的拖动条。
- 其余地方不自己写偏移数字。
- 对话框打开时的初始焦点不画环：设置的初始焦点落在对话框本身，不落在关闭按钮上；按 Tab 之后才出现环。
- 存好智能文件夹后焦点自己落到侧栏的新行上，这一下不画环（`[data-quiet-focus]`）；在这一行上按了键或焦点离开后照常画。
- `src/styles/focus.styles.test.ts` 扫描所有样式表，发现别的焦点写法就失败。
