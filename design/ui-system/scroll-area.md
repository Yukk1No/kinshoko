# 滚动区

会滚动的区域一律套 `ScrollArea`（`src/ui/ScrollArea.tsx`）。滚动仍是原生的：滚轮、触控板、键盘、查找照常，不用 transform 改写滚动，也和图片墙的虚拟挂载无关。系统滚动条藏起，右缘叠一条自己画的细滑块，不占宽度。

- **用法**：唯一的子元素就是滚动的那个元素，它保留自己的类名、ref、角色与可聚焦；`ScrollArea` 在外面套一层定位用的外框（`.k-scroll`）。原来决定这块区域在父布局里多大的规则（`flex`、宽、按百分比的最高、边线）写在外框的 `className` 上，滚动元素默认 `overflow-y: auto`（特异性为 0，区域自己的规则总能盖过），自己写内边距；它此刻被设成 `overflow: hidden` 时不挂滑块。
- **命中区**：沿右缘 16 px 深，装着轨道与滑块；不溢出时整个拿掉。内容右边至少留 16 px，否则命中区下面的东西点不到、选不中。
- **滑块**：4 px 宽，离边 3 px、离轨道两端 3 px，全圆角，墨色 40%。指针在命中区里时 8 px 宽、50%，轨道 8 px、墨色 6%；拖动时 60%。宽度与颜色的变化用 `--t-fast`。颜色令牌是 `--scrollbar-*`（`tokens.css`），夜间是浅墨色，比例相同。
- **长度**：看得见的比例乘以轨道，最长 40%、最短 32 px（`src/ui/scroll/geometry.ts`）。内容或规则变化让长度变了时，按 `len += (target − len) × (1 − e^(−14·dt))` 缓动；滚动只移动位置。
- **操作**：拖滑块按比例滚动；点轨道向那一侧翻 90% 视口，用 `--t-slow` 缓动。拖动与翻页之前调用 `onBeforeScroll`，自己接管了滚轮的区域借它先停下。滑块 `aria-hidden`、不可聚焦；按住它不抢焦点。指针在命中区里时的滚轮转给视口，那一条不是滚不动的死区。
- **菜单与浮层**：`lane="menu"`。溢出时列表右侧让出一条道，加上浮层的内边距（`--k-bar-reach`，菜单 6 px，Pixiv 托盘 8 px）共 16 px，滑块在中间，离行的高亮与浮层边缘各 6 px。不溢出时不留道，菜单两侧对称。装着滚动区的 `.k-popup` 只做外框，不自己滚。
- **跟随系统设置**：网页读不到系统设置，只能量浏览器怎样画。一个 `overflow: scroll` 的隐藏探针（`src/ui/scroll/probe.ts`）量到宽度就是“始终显示”，滑块一直在；量到 0 是“滚动时显示”，滑块静止时藏起（仍接指针），滚动、悬停、拖动时出现，停下 800 ms（`SCROLLBAR_TIMING.idle`）后用 `--t` 淡出，静止色 30%。窗口改尺寸、重获焦点时重量。
- **一个循环**：所有滚动区共用一个 `requestAnimationFrame` 循环与一个 `ResizeObserver`（`src/ui/scroll/engine.ts`），只读 `scrollTop` 与尺寸、只写滑块；没有区域在动时停下。
- **高对比度、减弱动效、读屏**：Windows 高对比度（`forced-colors: active`）下不画自绘滑块，滚动元素还原系统滚动条；减弱动效时没有淡入淡出与缓动，直接到位；滑块对读屏不可见。
- **不要写**：`::-webkit-scrollbar` 的样式、`scrollbar-gutter`、`scrollbar-color`，也不要用 `overflow: scroll` 为滚动条预留宽度。横向的标签条只许 `scrollbar-width: none` 藏起滚动条。`src/ui/scrollArea.styles.test.ts` 会挡住，还没迁过来的地方列在它的白名单里，迁完一处删一条。
