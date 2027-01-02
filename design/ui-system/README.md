# 界面系统

本目录写正式程序现在的界面规则，按主题分文件。体验基线是认可原型 `design/prototype/reference-browser/`（固定提交 `bd8aea44`）及其 [设计说明](../prototype/reference-browser/DESIGN-NOTES.md)；这里只补正式程序需要、原型没有覆盖的部分。

- 数值的唯一来源是两份令牌文件：基础令牌 `src/styles/tokens.css` 与由它合成的材质 `src/styles/tokens-materials.css`（分工见 [tokens.md](tokens.md)）。文档与它们对不上时以令牌文件为准，并在同一个 PR 里改文档。
- 文档与代码对不上时，先查清哪边对：代码对就改文档，代码错就开工单，不在文档里留两种说法。
- 每份文档只写现在的规则，不写改版经过。工单编号只在读者需要去看那个工单时写。
- 同一样东西只用一个叫法，见 [interface-terms.md](interface-terms.md)“界面部件”。

## 文件

| 文件 | 内容 | 什么时候读 |
| --- | --- | --- |
| [scales.md](scales.md) | 字号、圆角、控件高度、层级、不可用、半透明面板、动效的档位；共用类清单；样式写在哪里 | 写样式前取数值；加样式表或共用类 |
| [tokens.md](tokens.md) | 令牌来源、日夜写法、强调 / 人工 / 警告三种颜色、纸感表面、字段的两套样子、焦点环 | 加或改颜色令牌；写输入框、焦点样式 |
| [layout-rules.md](layout-rules.md) | 分隔从弱到强、固定位置、短事实成块、按信息类型选组件；设置行的宽度与对齐；对话框外壳管什么；对应的检查 | 排一屏或一个对话框的布局；改设置行；审布局改动 |
| [components.md](components.md) | 组件库的用法、“界面 → 组件”对照、各组件的规格（含“原因与重试”） | 选组件；写读取失败与重试；改菜单、设置、轻提示、标签分组 |
| [notifications.md](notifications.md) | 右下角通知：轻提示与通知卡用哪一种、外观、停靠与叠放、对应的检查 | 加或改任何提示、任务进度、完成或出错的通知 |
| [color-search.md](color-search.md) | 按颜色找图：选色区的水彩与墨横、顶栏的角标、详情面板的找同色、看图取色、旧图还没算完颜色 | 改选色区、找同色、取色 |
| [corner-marks.md](corner-marks.md) | 图片墙、订阅墙、截图侧栏、回收站的卡片四角：分工、材质、显隐、放不下时的让位 | 在图片卡片上加标记或按钮；改张数、来源、已收、勾、动作条 |
| [inspector.md](inspector.md) | 详情面板：选中一张时的标本卡与一笔色卡，选中几张时，选中订阅作品时，标签与添加标签 | 改详情面板、一笔色卡 |
| [scroll-area.md](scroll-area.md) | 滚动区：自绘细滑块、跟随系统设置、下拉与名单的滚动区、不许写的滚动条样式 | 加或改会滚动的区域（面板、列表、下拉、名单） |
| [checkbox.md](checkbox.md) | 复选框与勾选列表：什么时候用、尺寸与热区、层级、各状态的颜色、键盘与读屏、动效 | 加或改勾选项、勾选列表 |
| [radio.md](radio.md) | 带说明的单选（`ChoiceGroup`）：一块托盘里的整行，圆圈、焦点与选中的样子 | 加或改单选 |
| [icons.md](icons.md) | 图标从哪来、尺寸与线宽、悬停动效 | 加图标、换图标、画库里没有的图标 |
| [visual-and-motion.md](visual-and-motion.md) | 颜色与字、层次、圆角、控件文字居中、图片区、空状态、转圈、标签块、动效 | 改视觉或动画 |
| [buttons-and-dock.md](buttons-and-dock.md) | 导入、精确查找、图片大小浮岛、滑条、按钮层级与质感、Dock | 改按钮、工具条、浮岛 |
| [window-frame-and-sidebar.md](window-frame-and-sidebar.md) | 自绘窗口框架、顶栏、侧栏的三段与三种行 | 改窗口外框、标题栏、侧栏 |
| [main-window-material.md](main-window-material.md) | 桌面与纸、输入框的槽、顶栏、侧栏的文件夹视图、详情面板的空状态 | 改主窗口外观、顶栏、侧栏、输入框 |
| [interaction-flows.md](interaction-flows.md) | 图库切换、侧栏、导入、提示、设置、图集、参考组索引、订阅页、图片墙底部的浮动件与通知 | 改这些操作的流程 |
| [interface-text-rules.md](interface-text-rules.md) | 界面文字的名称、描述与用词规则 | 写或审界面文字 |
| [interface-terms.md](interface-terms.md) | 该用的词与不用的词，按主题列 | 给按钮、菜单、提示起名或改词；写设计文档 |
| [brand-invariants.md](brand-invariants.md) | logo、封印书等不能改的部分 | 动到品牌元素 |

## 预览

`preview/` 是改版预览截图（1440 × 900，静态）。它们是负责人认可视觉方向时的参照，不是正式程序的证据；和现在的规则对不上时以本目录的文档为准。
