# 主图库整理后，窄窗里能否认出去处

[PR #1548](https://github.com/Yukk1No/kinshoko/pull/1548) 从 [122be6cc](https://github.com/Yukk1No/kinshoko/commit/122be6ccd844cc8f30d6d5fd1a3447573fb442c7) 到 [441b3ad5](https://github.com/Yukk1No/kinshoko/commit/441b3ad5820c2b1bcdfdc48710415b338faf2f77) 的实拍。这里保存 7 张修前、13 张修后原图，均逐张查看。前两轮见[主图库旅程](../README.md)、[整理入口](../folder-result/README.md)和[图库与父级同名](../folder-review/README.md)。本轮之后发现的另一种长名碰撞由后续提交处理。

## 窄窗里的两笔加入

| 修前 640×480 夜间 | 修后，同一窗口与同一选择 |
| --- | --- |
| [![修前差异在窗外](before/31-long-both.png)](before/31-long-both.png) | [![修后两条都能看清](after/31-long-both.png)](after/31-long-both.png) |

详情打开，右键第一张紫色风景，查找「水面微光」。中间一级 120 字，末级 128 字，相同的两级上面分别是西岸和东岸。直接回车未写。用 Home 和 End 分别提交，再悬停展开。看左侧图墙下半部。

- [单条修前](before/30-long-single.png)已经看不到「西岸」。展开两条后，较早的「西岸」和较新的「东岸」分别在窗口上方约 506 和 42 CSS 像素，较早那条的撤销也在窗外。修前没有用强制点击代替鼠标。
- [单条修后](after/30-long-single.png)保留「西岸 / 清晨薄雾…外景写生 / 水面微光…分镜终稿」。展开时，两处差异的上缘分别位于 y=254 和 338，两个撤销上缘为 268 和 352。标题、差异和按钮均在视口内，实际命中检查通过。[先撤销西岸](after/37-after-undo.png)只留下东岸，再撤销恢复原归属。名字仍可能跨行。
- [处理位置](https://github.com/Yukk1No/kinshoko/blob/441b3ad5820c2b1bcdfdc48710415b338faf2f77/src/library/SelectionFolderPicker.tsx#L38-L50)先保留能区分的层级。这个提交以 40 个 UTF-16 码元为长路径处理阈值，缩短共同长名时按字素保留首尾。阈值是显示策略，不能保证任意字体和名称都装得下。

## 合法斜杠与已有图库名

| 情形 | 修前 | 修后 |
| --- | --- | --- |
| 640×480 日间，单段名与嵌套目录 | [两条都是写生 / 四季](before/32-slash.png) | [原名保留，嵌套显示写生 › 四季](after/32-slash.png) |
| 1280×800 日间，目录悬而未决 | [都是余晖](before/33-delayed.png) | [两条分别对应左栏的工作参考、私人收藏](after/33-delayed.png) |
| 1280×800 夜间，连续 cursorExpired | [两张与单张只在张数上有区别](before/34-expired.png) | [上面为工作参考两张，下面为私人收藏一张](after/34-expired.png) |
| 640×480 夜间，斜杠与目录延迟同时出现 | 另以行为测试复现 | [工作参考前缀下仍能区分](after/38-slash-lag.png) |

- 名单同时有一个叫「写生 / 四季」的文件夹、「写生」下的「四季」以及「室内」下的「四季」。按真实树层级比较，原始单段名不拆分。查找同文路径，用 Home、End 确认。两条结果均先撤较早一笔，后撤较新一笔。
- 两库各有同路径且标识相同的「余晖」。从第一库右键单张或多选两张，再从第二库右键一张。延迟场景在撤销后才放行目录。持续过期时镜像按既有规则重试。两组操作开始和两次写完时，workspace_status 与 registered_libraries 各只有一次，workspace_sidebar 分别由 0 到 2、2 到 6。没有为了提示另行读库名。[选择器](https://github.com/Yukk1No/kinshoko/blob/441b3ad5820c2b1bcdfdc48710415b338faf2f77/src/library/SelectionFolderPicker.tsx#L82-L116)在当前安全模式下只读[主窗口](https://github.com/Yukk1No/kinshoko/blob/441b3ad5820c2b1bcdfdc48710415b338faf2f77/src/App.tsx#L82-L97)已有的[快照](https://github.com/Yukk1No/kinshoko/blob/441b3ad5820c2b1bcdfdc48710415b338faf2f77/src/ipc/backendMirror.ts#L282-L284)。库名取登记名称，完全同名不附加位置、编号或顺序。

## 整理入口 6 / 6

| 动作 | 单张右键 | 普通多选浮条 | 冻结全选浮条 |
| --- | --- | --- | --- |
| 移动 | [夜间，街景](after/02-menu-night.png) | [日间，树林，两张](after/01-move-day.png) | [日间，1,501 张](after/14-frozen-move.png) |
| 加入 | [日间，树林](after/04-menu-day.png) | [夜间，连加两处](after/03-add-both.png) | [夜间，选 1,508 张，新增 1,507 张](after/15-frozen-add.png) |

移动从「天空与云」离开，加入保留原归属。用鼠标、方向键、Home、End、Enter、Esc 验证目标、无歧义时的提交与焦点。检查 workspace_move_to_folder 的库、目标和来源与 workspace_undo_move_to_folder 的原回执。冻结两组各三批，分别为 512+512+477 和 512+512+484。后者原本已加入一张。另回归同名图库、重复上级、完全同名、近似名、中英文、名单读取失败、写入拒绝和重试。切换浏览范围、拖放与详情里直接增删归属不是本表的选目标动作。

### 只留证的既有行为

冻结全选 1,501 张移入树林，第二批模拟只读拒绝。[收起时](before/35-partial-folded.png)右下角只见第一批成功 512 张，左侧和底部仍有 989 张。[悬停展开](before/36-partial-expanded.png)才看见上方的只读错误。核对两次写入各 512 张，撤销只交回第一批 512 份变更。[现有处理](https://github.com/Yukk1No/kinshoko/blob/441b3ad5820c2b1bcdfdc48710415b338faf2f77/src/wall/useFrozenActions.tsx#L52-L76)未修改。

## 复现

将本证据分支的 ux-library 目录置于项目旁。产品代码取每条命令注明的提交，证据分支自身的产品代码不是比较对象。使用 [run.cjs](run.cjs)、[limits.ts](limits.ts)、[limits.cjs](limits.cjs)，保留 [fixture.ts](../fixture.ts)、[studies.cjs](../studies.cjs)、[cases.ts](../folder-result/cases.ts)、[review.ts](../folder-review/review.ts)、[pair.cjs](../folder-result/pair.cjs)、[bulk.cjs](../folder-result/bulk.cjs) 和 [review.cjs](../folder-review/review.cjs) 的相对位置。

```sh
# 122be6ccd844cc8f30d6d5fd1a3447573fb442c7
node ../ux-library/folder-limits/run.cjs before
# 441b3ad5820c2b1bcdfdc48710415b338faf2f77
node ../ux-library/folder-limits/run.cjs after limits pair bulk review
npm run check -- src/App.organize.test.tsx src/library/SelectionBar.test.tsx -t '共同的长名称|斜杠是名字|目录未到时'
npm run check -- src/App.organize.test.tsx src/library/SelectionBar.test.tsx putInFolder.test.tsx WallMenu.test.tsx src/ui/popupWizard.guard.test.ts
```

复现红测时，把 441b3ad5 的两个测试文件放在 122be6cc 的一次性源码副本，生产组件保持原样。8 项中 7 项失败，只有保留原名单段通过。修后 8 项全过，定向共 122 项全过。

Linux、Node 24、项目 Vite、脚本可解析的 Playwright、中文字体、本机 Chromium 156.0.8078.79、ss 和 ps。真实主窗口 variant=now，合成风景和样例 IPC，仅在原型后端内存追加样例。没有联网取图、真实账户或实际图库。常规 24 张，冻结 1,511 张。单个无头浏览器，127.0.0.1 独占 14731，检查 PID，结束后检查监听、进程与临时配置目录。控制台修前 10 条 debug、5 条 info，修后含复验 40 条 debug、20 条 info，无未模拟命令。持续过期时 Vite 另报告 ResizeObserver 通知未交付，在原 122be6cc 的独立复查中也能复现。没有运行原生后端、Windows WebView2 或 Chromium 131 真机。
