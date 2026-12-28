# 主图库整理后，辨认同名文件夹

把同一批图分别加入「街景 / 逆光」和「树林 / 逆光」。以前两条提示都只写「逆光」。现在看图墙右下方，能对上右侧详情里的文件夹，也能选对要撤销的那一笔。

| 修改前 | 修改后 |
| --- | --- |
| [![两条提示同名](before/03-add-both.png)](before/03-add-both.png) | [![两条提示分别写街景和树林](after/03-add-both.png)](after/03-add-both.png) |

点击图片查看完整 2× 原图。以下均为主窗口真实 React 组件，使用 `variant=now`，没有给界面注入样式。与[第一阶段调查](../README.md)共用合成风景和 24 张图的样例。两份图库、文件夹、标签、位置提示与故障都是测试数据。

## 逐项核对

主图库里打开这个文件夹选择浮层的整理路径实操 **6 / 6**。按右键单卡、普通多选浮条、全选后分批处理三条路径，各核对移动与加入。普通样例里两处「逆光」开始时都只有一张，写入分别检查目标、来源和原归属。只有一次操作确实改变了归属，才有对应的撤销。

| 入口 | 操作与结果 | 2× 原图 |
| --- | --- | --- |
| 多选移动，日间 1280×800 | 工作参考 → 天空与云 → 选紫图、Ctrl 点绿图 → 移到文件夹。输入逆光按回车没有写入。↓ ↓ 到树林再回车，从 sky 移到 wa，左栏原分支 14 → 12，两张图离开墙，撤销恢复原归属。 | [前](before/01-move-day.png) · [后](after/01-move-day.png) |
| 右键移动，夜间 640×480 | 按 I 展开详情，右键单图，鼠标点街景下的逆光。只移动一张至 ca。窄墙底部一行显示目标与撤销。 | [前](before/02-menu-night.png) · [后](after/02-menu-night.png) |
| 多选加入，夜间 1280×800 | 输入逆光，Home、回车加入街景。焦点回到浮条，回车重开，按完整路径加入树林。悬停展开两条提示，先撤销街景，树林仍在。再撤销树林，原有归属完整。 | [前](before/03-add-both.png) · [后](after/03-add-both.png) |
| 右键加入，日间 640×480 | 单图右键，输入逆光，End、回车。只写 wa，原归属保留，焦点回到卡片。 | [前](before/04-menu-day.png) · [后](after/04-menu-day.png) |
| 全选移动，日间 1280×800 | 天空与云内 Ctrl+A，1,501 张分 512、512、477 写入，原墙为空，合成一条提示。一次撤销交回 1,501 份变更。 | [全选移动](after/14-frozen-move.png) |
| 全选加入，夜间 1280×800 | 单库 Ctrl+A，1,508 张分 512、512、484 写入。一张原已在目标里，右下提示和撤销都只算 1,507 张。浮条保留选区。 | [全选加入](after/15-frozen-add.png) |

## 哪些信息可信

- [同名且上级同名](after/05-deep.png)只补到东岸。640×480 打开详情时，首行已经能读到东岸，两行写完，保留撤销。[长上级](after/06-long.png)保留了决定去处的「暖色」和末级「倒影」。[近似名](after/07-near.png)里的「蓝调时刻习作」不会使「蓝调时刻」加长。
- [顶层与下层重名](after/17-root.png)时用图库名说明顶层。[两个同名图库](after/08-twins.png)都有「树林 / 逆光」且编号相同，复用图库已有的位置提示「画室」。发往 L1 的请求仍只含 L1 的来源。
- 同一父文件夹下允许同名。侧栏创建和重命名见 `src/library/SidebarPane.tsx:175–188,365–375`，命令见 `src-tauri/src/library/organize_commands.rs:238–258`，普通名称只检查去掉空白后非空，见 `crates/kinshoko-core/src/library/folders.rs:79–85,113–140`。表的唯一键是 id，父级和顺序只有普通索引，见 `crates/kinshoko-core/src/library/store.rs:143–150`。
- [同父同名](after/16-identical.png)没有可靠的可见差别。[两条提示](after/19-identical-both.png)都保留「夜行 / 橱窗」，仅凭文字无法区分。输入路径直接回车不写。明确选择两项后各有一笔归属，先点较早的撤销只撤销 a-branch，z-branch 仍在，再点另一条恢复原状。这些测试标识仅用于核对命令，界面不使用序位、编号、张数或内部标识冒充名称。[英文](after/18-identical-en.png)遵循同一规则。
- [已在目标中](after/09-english.png)只说明去处，无撤销。[英文加入](after/10-english-add.png)保留原句式。900×520 下模拟一次[读失败](after/11-read-failed.png)，没有打开空名单或发写入。重开后 Esc 焦点回卡片。[只读拒绝](after/12-write-failed.png)保留选择和归属，没有撤销。关闭错误再[重试](after/13-retry.png)，确认焦点、目标和撤销。

## 实现边界

`src/library/SelectionBar.tsx:105–119,298–312` 与 `src/wall/WallFolderPicker.tsx:27–49` 沿用已有的侧栏和工作区目录读取。两处原本各取一次整支计数，现在都把图库身份和已有目录传入 `src/library/SelectionFolderPicker.tsx:60–83`。选择时按当前 ID 取路径，只向上补足能区分的部分。其他图库中可读的同名项才参与跨库判断，没有目录数据时只用当前可见树，不猜测未读到的图库。

`src/wall/useWallActions.tsx:273–285` 与 `src/wall/useFrozenActions.tsx:52–76` 仍走 `src/wall/putInFolder.ts:22–64`。名称只用于显示。撤销仍使用该次写入的来源和变更前归属。没有增加后台命令、改动共享选择器、提示布局、语言资源或后端。

多张右键没有单卡菜单项，应走浮条。跨库混选不能指定单库目标。拖入侧栏、移出当前文件夹、详情位置编辑与导入保存目标有各自的语义，不经过本次结果生成。未实测 Windows WebView2、真实后端、真实图库、系统悬停气泡和图集展开。列表中长名在选择前的截断、慢写入重复提交以及选择勾视觉问题均保留原行为。

## 如何复现

基线为开工时的 `origin/main` 提交 `6c55a298ed911ebf5e281c157e2dea8002972737`。修改前的 `src` Git 树为 `1af390f6ed4b924de89036b943b1e53a8e859b1e`，修改后为 `862a26fc4a2bdf56313d14ae4bc73a7f4037516c`。本目录只存证据，运行时要从对应产品版本的项目根目录启动。第一阶段证据分支自己的产品代码更早。用 `git rev-parse HEAD:src` 可核对前端版本。

保留本目录与上级的 [fixture.ts](../fixture.ts)、[studies.cjs](../studies.cjs) 的相对位置。例子中将证据目录 ux-library 放在项目旁。Node 24.22.3，Vite 8.3.3 由项目解析，Playwright 1.62.1 由脚本位置或 NODE_PATH 解析。Linux 需有 ss、ps、中文字体和 Chromium，可用 CHROME 指定浏览器可执行文件。实测无头 Chromium 156.0.8078.79，产品目标仍为 Chromium 131。

```sh
# 在原始产品版本执行
node ../ux-library/folder-result/run.cjs before pair
# 在修改后的产品版本执行
node ../ux-library/folder-result/run.cjs after pair corners bulk
npm run check -- src/App.organize.test.tsx src/library/SelectionBar.test.tsx putInFolder.test.tsx WallMenu.test.tsx src/ui/popupWizard.guard.test.ts
```

默认重写对应截图，可设 `SKIP=1` 仅核验，或用 `ONLY` 的正则指定写图范围。脚本只监听 127.0.0.1 的空闲 14731，校验监听 PID，开单个临时浏览器，阻止页面访问外部地址。Vite 在内存里追加样例后端和 [cases.ts](cases.ts)，缩略图均由合成脚本生成。全选场景用仓内 frozenFixture 和额外 1,487 张合成卡片触发真实分批处理。

[主流程](pair.cjs)、[边界](corners.cjs)、[全选](bulk.cjs)核对焦点、命令参数、归属和撤销。[运行器](run.cjs)只向终端输出核验过程。基线四组截图共 8 条 debug、4 条 info，修改后全程 20 条 debug、10 条 info，均无控制台告警、错误、页面异常和未模拟命令。退出后核验临时浏览器、profile 和端口均已回收。
