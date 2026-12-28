# 图标

## 来源

- 界面图标用 [Kubai Icons](https://icons.kubai.design/) 的线性风格，从 `kubai-icons-react/line` 按名字引入：`import { Folder } from "kubai-icons-react/line"`。不用分层（默认导出）和双色风格：分层的投影和质感会干扰画师判断参考图颜色，双色的主色点缀和强调色抢位置。
- 还没换过来的地方暂时是 lucide。新写的界面不再从 `lucide-react` 引入。
- 样式按 `.kubai-icon` 或 `.kubai-icon-<名字>` 认图标，不写 `.lucide`：图标换成 Kubai 后这样的规则不报错，只是不再生效。还留着的 lucide 图标要单独的样子时，由调用处传自己的 `className`。`src/ui/icons.guard.test.ts` 检查这一条。
- 名字和 lucide 不同的几个：`Trash2` → `Trash`，`RefreshCw` → `RotateCw`，`Settings2`、`SlidersHorizontal` → `Sliders`，`PenLine` → `PencilLine`，`PackageOpen` → `Package`，`Maximize2` → `Maximize`，`CheckSquare` → `Checkbox`，`FlaskConical` → `Flask`。
- 叉号一律用 `XSmall`，不用 `X`：0.31 起 `X` 比以前大约三成，放在角落里抢眼；`XSmall` 和以前的叉号一样大。`src/ui/icons.guard.test.ts` 检查。
- 库里没有的图标用 Kubai Icons 技能照它的线性规则画（见 `docs/agents/kubai-icons.md`），不从别的图标库借，也不手写一个风格不同的。
- 意思相近的几个各有归属，不混用：`Undo`（拱形回转箭头）只用于轻提示里的“撤销”；`Undo2`（折回的箭头）是详情面板标签的“改回自动”；`RotateCcw`（整圈回转）是回收站与备份的“恢复”、设置里的重置和裁切的“重选”这类回到原样、重来一遍的动作。
- 同一个意思处处用同一个图标：参考组与“加入参考组”是 `LayoutDashboard`（拼贴板），图标轨、右键菜单、参考组面板都一样；设置里的“旧名称”是 `Replace`（把旧名称换成新的）。
- 星形（`Sparkles`）只表示智能功能：自动标签、正在打标、模型给的标签与分级，别处不拿它表示“新”或“推荐”；`src/ui/icons.guard.test.ts` 登记了用它的几处。
- 订阅页 Dock 的五个去处各用一个图标，互不重复：新作 `Clock`（按时间排的最新作品）、推荐 `Compass`、榜单 `Trophy`、我的收藏 `Heart`、画师 `Users`。这一处读完了一件也没有时，空状态用同一个图标。`History`（带回转箭头的钟）只表示最近查找。
- 水平、垂直翻转与 `ArchiveRestore`（恢复备份）Kubai 到 0.31.1 都没有，暂用 lucide，按图形取名：水平翻转是 `TrianglesCenterlineDashedVertical`（中线是竖的，左右对翻），垂直翻转是 `TrianglesCenterlineDashedHorizontal`（中线是横的，上下对翻）。lucide 1.x 的 `FlipHorizontal2`、`FlipVertical2` 说的是中线的方向，照字面用会正好画反。
- 不能换的：图标轨顶部的书签标、封印书，见 [brand-invariants.md](brand-invariants.md)。

## 尺寸与线宽

图标永远是 24 网格，用 `size` 缩放；线宽用 `strokeWidth`，跟着旁边文字的字重走。

| 位置 | `size` | `strokeWidth` |
| --- | --- | --- |
| 图标轨 | 20 | 1.75 |
| 对话框右上角的关闭（`XSmall`） | 14 | 1.75 |
| 尖角箭头：下拉、子菜单、上一张与下一张 | 13 | 2 |
| 尖角箭头：小按钮、分组与行内折叠 | 11–12 | 2 |
| Dock 项、顶栏按钮 | 18–19 | 1.75 |
| 按钮、输入框里与文字并排 | 14–16 | 1.75 |
| 菜单行（左边 20 px 的图标槽里） | 画成 18 | 1.75 |
| 钉图右键菜单顶部凹槽 | 20 | 1.75 |
| 角标、行内小标记 | 11–13 | 2 |

- 同样的 `size`，0.31.1 的图形比 0.28.0 大约一成：多数图标占 24 格里的 20–22 格，线宽不变。上下左右四个直箭头没变。
- 尖角箭头涨得最多（从约 14 格到约 18 格），又没有小号版本，所以比旁边的图标收小一档，最大 13 px，线宽配 2，免得变细。`src/ui/icons.guard.test.ts` 检查。
- 对话框的关闭叉号和窗口自己的关闭按钮一样大，都约 8 px 宽。
- 图标轨里自画的三枚（`src/shell/RailIcons.tsx`）外框占 2 到 22，和 Kubai 的“参考组”“设置”一样宽；改其中一枚时一起看。
- 悬停动作途中个别图标会超出自己的格子约半格（18 px 时约 0.4 px）。Kubai 图标本身不裁切，所以会裁切的容器（`overflow: hidden`、滚动区）离图标边至少留 1 px。
- 菜单行的图标尺寸由 `src/ui/menu.css` 统一定成 18 px，调用处传的 `size` 不起作用；勾选与单选的勾仍是 14 px，子菜单箭头是 13 px。
- 颜色只用 `currentColor`，由外层的文字颜色决定（`--ink-2`、`--ink-3`、`--accent-strong`、`--warn`）；不给图标传 `color`，也不用 `variant`。
- 例外：侧栏里智能文件夹的 `FolderSearch` 用样式把角标（放大镜，`--ki-b`）设成 `--ink-2`，比文件夹线框的 `--ink-3` 深一档，一眼和普通文件夹分开；选中与所在分支时不另设，随整个图标变色。
- 图标是装饰时不传 `title`（组件会加 `aria-hidden`）；只有图标没有文字的按钮，名字写在按钮的 `aria-label` 和悬停提示里，不写在图标上。

## 悬停动效

Kubai 的图标自带一段表现意思的悬停动作（信从收件盘抽出、齿轮转半圈）。平时画实，指针悬停或键盘聚焦到控件时才播。

- 动作只在能点的控件上播放：图标放在按钮、菜单项、图标轨项里时传 `trigger="parent"`，指针移到整个控件上才动；控件上要加 `data-kubai-trigger`，以免图标外面套了一层 `span` 时只认那层。
- 逐段明暗的图标（“⋯”、键盘、调色板这类）平时停在动作的第 0 帧，有几段只有 25% 不透明，看着像不可用。`src/styles/base.css` 在没有悬停、没有键盘聚焦时把它们一律画实，减弱动效时始终画实；各处不另写透明度。
- 不能点的地方（属性表、状态文字前的警示图标、提示里的图标）传 `trigger="none"`。
- 减弱动效时库自己停掉动作，不用另写。控件不可用（`disabled` 或 `aria-disabled="true"`）时也不播，同样不用另写。
- 一个控件里只让一个图标动。
