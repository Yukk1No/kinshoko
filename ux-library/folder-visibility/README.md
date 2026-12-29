# 主图库整理结果的可见性

[PR #1548](https://github.com/Yukk1No/kinshoko/pull/1548) · [最终实拍版本](https://github.com/Yukk1No/kinshoko/commit/4c9bd082ce6fffd2566bb1e4ea902873b039d772)。两组对照的基线不同。所有图片来自原样渲染的 App，2× PNG，合成风景与样例 IPC。产品分支不含本目录。

## 长名首尾相同

| 640×480 夜间，[441b3ad5](https://github.com/Yukk1No/kinshoko/commit/441b3ad5820c2b1bcdfdc48710415b338faf2f77) | 同尺寸 [4c9bd082](https://github.com/Yukk1No/kinshoko/commit/4c9bd082ce6fffd2566bb1e4ea902873b039d772) |
| --- | --- |
| [![旧提示相同](before/40-middle-pair.png)](before/40-middle-pair.png) | [![两条提示可分辨](after/40-middle-pair.png)](after/40-middle-pair.png) |

A、B 两个上级下都建两个文件夹。用 HEAD 开头，接 one 或 two 重复 20 次，以 TAIL 结尾。[创建和改名](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/crates/kinshoko-core/src/library/folders.rs#L79-L127)允许这样的非空名。打开详情，右键加入，用「A / HEADone」「A / HEADtwo」和 Enter 分别选定，悬停展开。左侧图墙下方两条原先都是「A / HEAD…TAIL」，现为「A / HEADoneo…TAIL」「A / HEADtwot…TAIL」。两处差别与撤销都能看见和点击。[先撤第一笔](after/41-middle-undo.png)只留 two，再撤恢复原归属。检查原回执，没有用提示文字选择撤销目标。

[两个行为用例](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src/library/SelectionBar.test.tsx#L153)先在旧实现失败，因两个名字均失去中间差异。[修改](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src/library/SelectionFolderPicker.tsx#L39-L63)在同首尾时寻找别名中没有的原字素片段。找不到时保留全名。没有测尽任意长度、字体或多层组合。[同尾长路径回归](after/31-long-both.png)仍能看见东岸、西岸和两处撤销。更多样本见[窄窗、斜杠和目录迟到](../folder-limits/README.md)、[图库与父名](../folder-review/README.md)。

### 六个整理入口

| 动作 | 右键单张 | 普通多选 | 冻结全选 |
| --- | --- | --- | --- |
| 移到 | [夜间](after/02-menu-night.png) | [日间两张](after/01-move-day.png) | [日间 1,501 张](after/14-frozen-move.png) |
| 加入 | [日间](after/04-menu-day.png) | [夜间连续两笔](after/03-add-both.png) | [夜间 1,508 张中新增 1,507 张](after/15-frozen-add.png) |

6 / 6 复跑。核对原文件夹、库、写入与撤销回执。鼠标、键盘、歧义回车、焦点、读取失败、写入拒绝和重试沿用[上轮操作](../folder-result/README.md)。定向 npm run check 共 124 项通过。全量本地检查在发现仓库浏览器用例后中止，完整结果以 CI 为准。

## 安全模式和切库，只读实查

[PR 前 6c55a298](https://github.com/Yukk1No/kinshoko/commit/6c55a298ed911ebf5e281c157e2dea8002972737) 与 4c9bd082。每组初始 24 张。工作参考下有「河岸」「远山」，私人收藏下有「港口」，各自都有「潮汐」。第一张紫色风景只在样例里标为安全模式范围内。工作参考中右键这张图，加入文件夹，输入「河岸 / 潮汐」后回车。夜间切安全模式，日间切浏览图库。每次从新页面开始，均为 1280×800。

| 顺序 | PR 前 | 当前 | 同一画面可见内容 |
| --- | --- | --- | --- |
| 成功后尚未切换 | [潮汐](before/50-success.png) | [完整去处](after/50-success.png) | 第一张有选框，河岸和潮汐计数为 1 |
| 成功后开安全模式 | [旧提示保留](before/51-safe.png) | [新提示保留](after/51-safe.png) | 原图已消失，全部 24→23，工作参考 21→20。左栏原名都在，计数变 0 |
| 成功后切至私人收藏 | [只见潮汐](before/53-other.png) | [显示原库和河岸](after/53-other.png) | 原库标题可见，河岸收起。当前展开的是港口下的潮汐 |
| 已写入，开安全模式，回执仍未到 | [无提示](before/54-safe-wait.png) | [无提示](after/54-safe-wait.png) | 墙与计数已过滤 |
| 再交付原成功回执 | [出现潮汐](before/55-safe-late.png) | [出现完整去处](after/55-safe-late.png) | 图仍隐藏，左栏名称可见 |
| 已写入，切库后才交付回执 | [出现潮汐](before/57-other-late.png) | [等待](after/56-other-wait.png) → [出现完整去处](after/57-other-late.png) | 工作参考仍折叠，私人收藏仍有 3 张 |

- 四种顺序中，右下角原文从 **已加入「潮汐」** 变为 **已加入「工作参考 / 河岸 / 潮汐」**。保留和迟到显示既有，新增的上级和图库名使人能把刚才的操作与具体位置联系起来，原树收起时尤其明显。画面没有重新露出原图。此组没有修改产品。
- [安全模式定义](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/GLOSSARY.md#L200-L206)限制参考图的显示。[工作区目录](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/crates/kinshoko-core/src/workspace/directories.rs#L62-L101)保留文件夹结构，在按图计算张数时过滤。切换[浏览范围](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/docs/adr/0008-no-current-library-for-the-artist.md#L5-L14)时，[左栏](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src/library/WorkspacePane.tsx#L67-L100)展开所选图库。名称本身仍能浏览，不能据此判定为越权读取。
- [选定时记录名称](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src/library/SelectionFolderPicker.tsx#L94-L129)，[成功回调](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src/wall/useWallActions.tsx#L273-L285)对是否清除选择有条件，对显示提示无此条件。[根提示容器](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src/App.tsx#L69-L76)独立于浏览范围，[带动作的默认时长](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src/ui/Toast.tsx#L64-L81)为 8 秒。
- 两次切库撤销均命中原库与原回执，恢复原归属。[安全模式下点击撤销](after/52-safe-undo.png)实际发出的 workspace_undo_move_to_folder 带当前 safeMode=true 和原目标。样例按[写入许可](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src-tauri/src/library/source_actions.rs#L59-L119)和[来源校验](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/crates/kinshoko-core/src/workspace/source.rs#L193-L240)返回 unknownImage，显示「没有整理完：图库中没有这张参考图」，归属未改。[撤销调用](https://github.com/Yukk1No/kinshoko/blob/4c9bd082ce6fffd2566bb1e4ea902873b039d772/src/wall/putInFolder.ts#L37-L64)未变。模拟先完成写入，再延迟交付成功回执，没有模拟切换后越过许可写入。

## 复现

让证据目录 ux-library 与项目同级，保留各轮脚本相对位置。在指定产品源码根目录运行，使用项目 Vite 和可由脚本解析的 Playwright。入口 [run.cjs](run.cjs)、[合成样例](visibility.ts)、[长名操作](p2.cjs)、[切换操作](safety.cjs)。前几轮的 [fixture](../fixture.ts)、[风景](../studies.cjs)、[批量数据](../folder-result/cases.ts)、[重名数据](../folder-review/review.ts)、[长路径](../folder-limits/limits.ts)在内存中追加到原型 backend.ts。

```sh
# 441b3ad5
node ../ux-library/folder-visibility/run.cjs before p2
# 6c55a298
node ../ux-library/folder-visibility/run.cjs before safety
# 4c9bd082
ONLY='^(40-|41-|31-|01-|02-|03-|04-|14-|15-)' node ../ux-library/folder-visibility/run.cjs after p2 limits pair bulk review
node ../ux-library/folder-visibility/run.cjs after safety
```

单个 Chromium 156.0.8078.79 无头模式、Playwright 1.62.1，127.0.0.1:14731，variant=now，独立临时 profile。首次广播模拟有已退订的回调警告。样例仅向 Tauri 事件 mock 补上它读取的 id 字段，对应 event.js 发送的 eventId，未屏蔽控制台。修正后两个基线各跑四种切换，均无未模拟命令、浏览器警告或报错。未运行 Windows WebView2、Rust 或真实图库。脚本退出核验浏览器、临时 profile 和端口均已回收。
