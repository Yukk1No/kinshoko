# 主图库整理结果里的同名目标

[PR #1548](https://github.com/Yukk1No/kinshoko/pull/1548) 的两组补充复验。从 [原提交 4f6793f6](https://github.com/Yukk1No/kinshoko/commit/4f6793f675a16021fb064e6745cc41739e9d7c3d) 到 [修复 122be6cc](https://github.com/Yukk1No/kinshoko/commit/122be6ccd844cc8f30d6d5fd1a3447573fb442c7)。本轮只改了主图库文件夹选择器与整理行为测试。这里的「前」指上次已经能区分街景和树林的版本。初次调查与上一轮结果分别见[图墙旅程](../README.md)和[整理结果](../folder-result/README.md)。

## 顶层和下层同名

同一图库叫「工作参考」，里面有一个「逆光」，另一个在同名的「工作参考」文件夹里。多选紫图和绿图，输入「逆光」。直接回车没有提交。按 Home、回车加入顶层，焦点回到浮条。再按回车重开，输入相同文字，按 End、回车加入下层。悬停展开提示。

| 640×480 夜间，右键单张重做两笔加入 | 同一张图、同一选法 |
| --- | --- |
| [![修前两条都写工作参考 / 逆光](before/21-hierarchy-night.png)](before/21-hierarchy-night.png) | [![修后下方多出一层工作参考](after/21-hierarchy-night.png)](after/21-hierarchy-night.png) |

看左边图墙下部。上面一条仍是一行，下面一条换到第二行，保留真实的父文件夹和末级。重复的「工作参考」分别是图库和文件夹，两条右侧的撤销都看得见。1280×800 日间[多选修前](before/20-hierarchy.png)与[修后](after/20-hierarchy.png)可对照右侧详情的两条归属。两次请求分别选中顶层和下层。先撤销上面一条，只去掉顶层归属，再撤销另一条恢复原状。

## 同名图库

两库均叫「工作参考」。从全部图片依次右键第一库的紫图、第二库的灰图，各加入「余晖」。两边目录故意复用了相同的文件夹标识。样例位置里的 DEMO-A 与 DEMO-B 是专为复现设计的合成标记。

| 1280×800 日间，修前 | 1280×800 日间，修后 |
| --- | --- |
| [![合成位置出现在两条提示中](before/22-private.png)](before/22-private.png) | [![改为街景晚霞与树林暮色](after/22-private.png)](after/22-private.png) |

- 看右下角两条提示。原先各用两行显示位置，实际选中的上级却没写出来。现在一行能读到「街景晚霞」或「树林暮色」，和选择时看到的名称一致。
- 让两库的文件夹也完全同名，见[夜间修前](before/23-same-path.png)与[夜间修后](after/23-same-path.png)。此时仅凭文字无法区分，两条都如实写「工作参考 / 街景晚霞 / 余晖」。撤销第一笔时只发往第一库，灰图仍在第二库的目标里。再撤销第二笔，灰图恢复原归属。显示名称不参与写入或撤销。
- 用[上轮同名图库样例](../folder-result/after/08-twins.png)再验一次，[900×520 修后](after/08-twins.png)只显示「工作参考 / 树林 / 逆光」，不再附加合成位置「画室」。上轮对应图片保留为历史记录。
- [同库名和长上级叠加](after/24-long-library.png)时，640×480 开着详情，左边图墙上的提示占三行。最后一行仍完整保留「暖色」与「余晖」，撤销靠右。[英文界面](after/25-english.png)沿用原句式，名称按原文换行。

## 六个入口

按打开选择浮层的三条路径分别核对移动、加入，实操 **6 / 6**。以下均为 2× 原始 PNG。移动从「天空与云」及其子文件夹移出，加入保留原有归属。

| 入口 | 键鼠路径、提示和撤销 | 修前与修后 |
| --- | --- | --- |
| 多选移动，1280×800 日间 | 选两张，输入「逆光」回车无写入，↓ ↓ 回车选「树林 / 逆光」。侧栏原分支从 14 张变成 12 张，两图离墙，撤销恢复。 | [前](before/01-move-day.png) · [后](after/01-move-day.png) |
| 右键移动，640×480 夜间 | 按 I 打开详情，右键单图，点「街景 / 逆光」，只移动这张。 | [前](before/02-menu-night.png) · [后](after/02-menu-night.png) |
| 多选加入，1280×800 夜间 | 先 Home、回车加入街景，再输入完整名称加入树林。先撤较早一条，两张图仍在树林，再撤回原状。 | [前](before/03-add-both.png) · [后](after/03-add-both.png) |
| 右键加入，640×480 日间 | 单图右键，输入「逆光」，End、回车加入树林，选择保留，焦点回到卡片。 | [前](before/04-menu-day.png) · [后](after/04-menu-day.png) |
| 分批移动，1280×800 日间 | 在原分支 Ctrl+A，1,501 张分 512、512、477 提交，空墙右下方显示目标，一次撤销对应 1,501 份变更。 | [前](before/14-frozen-move.png) · [后](after/14-frozen-move.png) |
| 分批加入，1280×800 夜间 | 单库 Ctrl+A，1,508 张分 512、512、484 提交，一张原已在目标，提示与撤销都只算 1,507 张。 | [前](before/15-frozen-add.png) · [后](after/15-frozen-add.png) |

右键单图与普通浮条走常规写入，全选超过阈值走冻结选区和分批写入。多张右键没有单卡菜单项。拖入侧栏、移出当前文件夹、跨库混选、详情里的归属编辑和导入保存目标各有自己的语义，均不计入本次分母。

## 窄窗和故障

| 复验 | 观察 | 2× 原图 |
| --- | --- | --- |
| 同名上级 | 两行显示「东岸 / 清晨薄雾 / 微光」，首行可见东岸，省去共同长前缀。 | [前](before/05-deep.png) · [后](after/05-deep.png) |
| 长上级 | 两行显示「海岸线与远处的城市灯光（暖色） / 倒影」。 | [前](before/06-long.png) · [后](after/06-long.png) |
| 近似名 | 「蓝调时刻习作」没有让「蓝调时刻」变长。 | [前](before/07-near.png) · [后](after/07-near.png) |
| 同父同名 | 「夜行 / 橱窗」直接回车不写。End 与 Home 分别加入，先撤第一笔，另一笔仍保留。 | [两条同文](after/19-identical-both.png) |
| 读取拒绝 | 900×520 模拟一次 staleLibrary，名单未打开，没有写入。正常重开后 Esc 回到卡片。 | [读失败](after/11-read-failed.png) |
| 写入拒绝 | 640×480 模拟一次 libraryReadOnly。无撤销，选区保留。关闭错误后重选暖色，焦点回卡片，成功后可撤销。 | [写失败](after/12-write-failed.png) · [重试](after/13-retry.png) |

## 验证与复现

原产品代码上加入[三条行为测试](https://github.com/Yukk1No/kinshoko/blob/122be6ccd844cc8f30d6d5fd1a3447573fb442c7/src/App.organize.test.tsx#L101-L140)，三条均失败。第一条把两笔不同写入显示成同文。其余两条在另一库的上级不同或相同时都带出了合成位置。相同筛选在修复后 3 项通过，定向检查 114 项通过。

[选择时记录去处](https://github.com/Yukk1No/kinshoko/blob/122be6ccd844cc8f30d6d5fd1a3447573fb442c7/src/library/SelectionFolderPicker.tsx#L64-L94)只用已有目录和选中项所在的树。通过真实标识定位，按可见名称逐层比较。无法读取的其他库不参与推断。没有追加后台查询。仍由[原有动作](https://github.com/Yukk1No/kinshoko/blob/122be6ccd844cc8f30d6d5fd1a3447573fb442c7/src/wall/putInFolder.ts#L22-L64)向样例 IPC 发出 `workspace_move_to_folder` 与 `workspace_undo_move_to_folder`，检查图库、目标、来源、变更前归属及撤销后的状态。普通文件夹创建与改名只要求名称去掉首尾空白后非空，见[核心实现](https://github.com/Yukk1No/kinshoko/blob/122be6ccd844cc8f30d6d5fd1a3447573fb442c7/crates/kinshoko-core/src/library/folders.rs#L79-L140)与[表定义](https://github.com/Yukk1No/kinshoko/blob/122be6ccd844cc8f30d6d5fd1a3447573fb442c7/crates/kinshoko-core/src/library/store.rs#L143-L150)。

从对应产品提交的项目根目录执行，证据分支的产品源码更早。将 `ux-library` 放在项目旁，保留[运行器](run.cjs)、[补充场景](review.ts)、[交互与断言](review.cjs)与历史文件 [fixture.ts](../fixture.ts)、[studies.cjs](../studies.cjs)、[cases.ts](../folder-result/cases.ts)、[pair.cjs](../folder-result/pair.cjs)、[bulk.cjs](../folder-result/bulk.cjs) 的相对位置。依赖项目 Vite、脚本可解析的 Playwright、Linux 的 ss、ps、中文字体和本地 Chromium。可用 CHROME 指定浏览器。

```sh
# 4f6793f675a16021fb064e6745cc41739e9d7c3d
node ../ux-library/folder-review/run.cjs before
# 122be6ccd844cc8f30d6d5fd1a3447573fb442c7
node ../ux-library/folder-review/run.cjs after
npm run check -- src/App.organize.test.tsx -t '图库与上级文件夹同名|两个同名图库只用可见名称'
npm run check -- src/App.organize.test.tsx src/library/SelectionBar.test.tsx putInFolder.test.tsx WallMenu.test.tsx src/ui/popupWizard.guard.test.ts
```

可设 `SKIP=1` 只核验，设 `ONLY` 正则选择保存的图片。复现失败测试时，在原版本只套用修复提交中 `src/App.organize.test.tsx` 的变更，再运行第一条筛选命令。截图使用真实主窗口 `variant=now`，Vite 仅为原型样例后端追加内存数据，缩略图由本地合成脚本生成。常规样例 24 张，分批样例 1,511 张。没有从网络获取图片、注入界面样式或拼接截图。

实测 Node 24.22.3、Vite 8.3.3、Playwright 1.62.1、无头 Chromium 156.0.8078.79。前后两次各使用单个独立临时浏览器，逐张查看 13 张修前和 20 张修后原图。控制台修前 22 条 debug、11 条 info，修后 30 条 debug、15 条 info。两轮均无警告、错误、页面异常和未模拟命令。仅监听 127.0.0.1 的 14731 端口并核实 PID，结束后检查浏览器、临时配置目录和监听均已清理。

没有实测 Windows WebView2、Chromium 131 真机、原生后端或真实图库。现有换行可能拆开名称。选前长名截断、慢写入重复提交、勾选视觉保留原状。回退这次前端改动只影响后续提示，不会回写已整理的图片。
