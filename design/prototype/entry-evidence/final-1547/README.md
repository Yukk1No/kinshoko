# #1547 首次建库和打开已有图库

[21 组前后对照](overview.md) · [原图校验](SHA256SUMS) · [完整复现文件](reproduce/) · [对 main 的补丁](main.patch) · [对 d58ec78d 的补丁](d58ec78d.patch) · [仅窄栏修订](d38d4438.patch)

有普通图片文件夹时，先新建图库，随后自己选择导入。已有 Kinshoko 图库时，直接打开。欢迎页第二行把产品名写进动作，第四行写明专用文件后缀。第一行仅在鼠标悬停或键盘聚焦时显示“建好后可导入图片或文件夹”。去掉常显的两行解释、重复的打开说明和旧的双行样式。四个按钮、图标、焦点顺序和回调不变。

## 版本和边界

- [修订前](https://github.com/Yukk1No/kinshoko/commit/d58ec78d0177a3e20a00577a7ceca4d9834d6693) `d58ec78d0177a3e20a00577a7ceca4d9834d6693`。沿用中断前的 12 张原图。以同一提交补拍了 zh-new、en-hover、waiting、removed 和 wrong-en，另补拍了 4 张展开参考组的场景。
- [修订后](https://github.com/Yukk1No/kinshoko/commit/29a60defd8520ad0eb30454855e4a146d1127de6) `29a60defd8520ad0eb30454855e4a146d1127de6`。在该业务提交上重新拍摄全部 21 张。画面来自运行中的生产 App，使用仓内样例 IPC、四张合成记录和虚构的库名、路径，未调用真实文件系统选取器。
- 共同祖先 `cd56545a64506e8a0d66035246401f47e9446e27`。验证补丁时重新获取的 main 为 `e6e2c802cdd5e8a486a0378f6c2a355331b45242`。这两个提交的差异仅在 Rust 文件，前端一致。合并树模拟无冲突，未改主线。三份补丁均为 `git diff --full-index --binary`。在独立索引上把 main.patch 应用到该 main，所得树 `3ab2f2b7b3a6e54d1b1cfa2a61ada341f5becbc6` 与合并模拟一致，保留 main 的全部更新。d58ec78d.patch 和 d38d4438.patch 分别应用到各自的起点，所得树均与业务 head 一致。三份均通过反向检查。
- 业务差异限六个文件。对应 [入口和可访问描述](https://github.com/Yukk1No/kinshoko/blob/29a60defd8520ad0eb30454855e4a146d1127de6/src/library/LibraryPicker.tsx#L31-L76)、[四个回调](https://github.com/Yukk1No/kinshoko/blob/29a60defd8520ad0eb30454855e4a146d1127de6/src/library/LibraryPicker.tsx#L170-L199)、[新建帮助的定位](https://github.com/Yukk1No/kinshoko/blob/29a60defd8520ad0eb30454855e4a146d1127de6/src/shell/welcome.css#L99-L107)、中英文各自的 `library.welcome`、`src/App.libraries.test.tsx` 与 [移除最后一库的单行精确断言](https://github.com/Yukk1No/kinshoko/blob/29a60defd8520ad0eb30454855e4a146d1127de6/src/App.viewer.test.tsx#L459)。未改共用组件、设计规范、错误分支、命令或持久化行为。整项可反向应用 main.patch，数据无需回滚。
- 第四项走 [chooseSharePackage](https://github.com/Yukk1No/kinshoko/blob/29a60defd8520ad0eb30454855e4a146d1127de6/src/backup/kinshokoFile.ts#L130-L154)，使用 [选择器过滤条件](https://github.com/Yukk1No/kinshoko/blob/29a60defd8520ad0eb30454855e4a146d1127de6/src-tauri/src/library/share_package.rs#L153-L168) 和 [PACKAGE_EXTENSION](https://github.com/Yukk1No/kinshoko/blob/29a60defd8520ad0eb30454855e4a146d1127de6/crates/kinshoko-core/src/package/mod.rs#L30)。文件后缀为 .ksk，具体内容仍按包内清单分派。第三项仍从备份恢复。

## 原图检查

前后各有 13 张 1280×960、1 张 1536×960 和 7 张 2560×1600 的 PNG。两组和下文两张中间版本的原图均已逐张用 `view_image` 查看。未展开侧栏且无待恢复记录时，四行在 640×480 时从 (114,198) 起，在 1280×800 时从 (434,327) 起，每行 460×64 CSS 像素。与原始 main 对照的 8 种状态、与 d58ec78d 对照的 10 种状态，按钮、图标框和箭头位置尺寸均一致。图标自身的悬停动画在截图中可能处于不同帧。

| 条件 | 操作 | 原图 | 观察 |
| --- | --- | --- | --- |
| 640×480 中文日间 | 启动，未操作 | [前](before/zh-small.png) / [后](after/zh-small.png) | 首屏四行都恢复为单行，文字左对齐、垂直居中，没有常显说明 |
| 640×480 中文夜间 | Tab 到打开 | [前](before/zh-open.png) / [后](after/zh-open.png) | 标题已点明 Kinshoko，焦点框位置不变 |
| 640×480 中文夜间 | Shift+Tab 到新建 | [前](before/zh-new.png) / [后](after/zh-new.png) | 提示在首行右侧，标题、箭头和下一行都清楚 |
| 640×480 英文日间 | Shift+Tab 到新建 | [前](before/en-new.png) / [后](after/en-new.png) | 英文提示完整，右端不碰箭头 |
| 640×480 英文夜间 | 鼠标悬停打开 | [前](before/en-open.png) / [后](after/en-open.png) | 无重复提示，四行都能读完 |
| 1280×800 中文日间 | 鼠标悬停新建 | [前](before/zh-large.png) / [后](after/zh-large.png) | 提示与首行文字对齐，托盘位置不变 |
| 1280×800 中文夜间 | 启动，未操作 | [前](before/zh-night.png) / [后](after/zh-night.png) | 上下留白和四行分隔线不变 |
| 1280×800 英文日间 | 启动，未操作 | [前](before/en-large.png) / [后](after/en-large.png) | 第二项点明产品，第四项点明文件后缀 |
| 1280×800 英文夜间 | Tab 到打开 | [前](before/en-night.png) / [后](after/en-night.png) | 第二行有焦点，无多余说明 |
| 1280×800 英文夜间 | 鼠标悬停新建 | [前](before/en-hover.png) / [后](after/en-hover.png) | 提示只在首行显示，不盖住已有图库 |
| 640×480 中文日间 | 有恢复记录时键盘聚焦新建 | [前](before/waiting.png) / [后](after/waiting.png) | 磁盘已满、路径、加入列表均可见，余下入口仍需按原布局向下滚动 |
| 1280×800 中文日间 | 移除最后一库 | [前](before/removed.png) / [后](after/removed.png) | 欢迎页恢复，右下角可撤销，同一路径可重新登记 |
| 640×480 中文夜间 | Enter 打开普通文件夹 | [前](before/wrong.png) / [后](after/wrong.png) | 错误提示仍有新建动作，焦点留在打开，第四项的后缀可见 |
| 640×480 英文日间 | Enter 打开普通文件夹 | [前](before/wrong-en.png) / [后](after/wrong-en.png) | 第四项缩短后完整，原有通知的关闭按钮仍碰到第三项下沿 |
| 640×480 中文夜间 | F6、Tab、Tab、Enter | [前](before/create-ready.png) / [后](after/create-ready.png) | 表单预填名称和存放位置，等按钮可用再截图 |
| 640×480 中文日间 | 鼠标打开 .ksk | [前](before/share-zh-ready.png) / [后](after/share-zh-ready.png) | 来源、张数、大小、名称和路径完整，取消可用 |
| 1280×800 英文夜间 | 空格打开 .ksk | [前](before/share-en-ready.png) / [后](after/share-en-ready.png) | 预览就绪后按 Esc 返回，未写入 |
| 640×480 英文日间 | 展开参考组，键盘聚焦新建 | [前](before/en-pane.png) / [后](after/en-pane.png) | 首行从 84 px 恢复为 64 px，提示在上方，第四项完整 |
| 640×480 中文夜间 | 展开参考组，键盘聚焦新建 | [前](before/zh-pane.png) / [后](after/zh-pane.png) | 标题完整，提示不遮焦点框和箭头 |
| 640×480 中文夜间 | 展开参考组，有恢复错误，悬停新建 | [前](before/zh-pane-waiting.png) / [后](after/zh-pane-waiting.png) | 提示位于恢复记录和新建之间，未遮住错误文字或操作 |
| 768×480 英文日间 | 展开参考组，键盘聚焦新建 | [前](before/en-pane-mid.png) / [后](after/en-pane-mid.png) | 400 px 行宽下提示放回行内，未跨过焦点框 |

未展开侧栏的窄窗下，新建帮助在首行右侧。中文宽 164 px，英文宽 187 px，右边距离箭头约 17 px。提示不挡住上方的恢复记录或下方的打开动作，点在提示文字上仍能打开新建表单。

[展开参考组](reproduce/pane.cjs)后，640×480 窗口只剩 272 px 行宽。旧版英文常显说明换行，首行高 84 px。去掉常显说明后，首行高 64 px。中间版本 [`d38d4438`](https://github.com/Yukk1No/kinshoko/commit/d38d44381ef3b60141c2e94e6991cc7e766c37cd) 的提示仍固定在行内，遮住了新建标题，见[英文](d38d4438/en-pane.png)与[中文](d38d4438/zh-pane.png)。先通过碰撞断言复现，再改为可用行宽小于 392 px 时将提示移到行外。另一次连续偏移的试验在 400 px 行宽时跨过焦点框，已用同一脚本复现并排除。最终 272 px 时提示下缘恰好落在首行上沿，400 px 时回到行内，不挪动按钮。带恢复记录时，提示贴近托盘底边，错误文字和动作都能看清。

错误通知左缘在 x=282。修订后第四项中文结束在 x=267，英文在 x=276，旧版英文到 x=290。**保留的共用问题**是英文 640×480 选错文件夹后，通知关闭按钮碰到第三项 “backup” 下沿。两版均可复现。本次未挪动通知或改第三项。

## 交互验证

本次 checked/total 为 **18/18**，按下列独立前端入口计数，同一路径的两种输入方式只算一次。取消、重试和撤销是附加场景。未将所有入口都计作完成导入。

| 入口 | 已验 / 总数 | 范围 |
| --- | --- | --- |
| 欢迎页 | 4/4 | 新建、打开、从备份恢复、导入 .ksk 文件。备份只到选择后取消，.ksk 到预览后退出 |
| 已登记图库后 | 4/4 | 侧栏加号菜单与管理图库，各自的新建和打开 |
| 图片和文件夹 | 7/7 | 空页、工具栏菜单、图片墙右键菜单各两项，另有 Ctrl+O |
| 剪贴板和拖入 | 3/3 | 右键菜单、Ctrl+V、合成拖入事件到确认后取消 |

- [名称和焦点](reproduce/welcome.cjs)按按钮角色及可见文字精确匹配四项，校验两种语言下的可访问名称和描述。启动时焦点不在这四项。连续 Tab 的第 10–13 站依次为四项，无额外焦点站。新建按钮的可访问描述只有一条，视觉提示的文本从可访问树隐藏，打开按钮没有重复描述。键盘焦点、悬停、Esc、移出、返回与[直接点提示所在区域](reproduce/through.cjs)均已验证。没有用真机读屏。
- [失败恢复和文件预览](reproduce/actions.cjs)用 Enter 选普通文件夹，实际发送 `pick_folder → register_library`。焦点保留在打开，经 F6、Tab、Tab、Enter 转到新建。仅打开表单时没有创建或导入。中文用鼠标，英文用空格选 .ksk，均经 `pick_share_package_path → open_package → inspect_share_package → suggest_share_library_name`。等 Mori、4 张、2 MB、Mori 2、位置和可用的确认按钮齐备才截图。取消或 Esc 后无写入。
- [恢复记录和撤销](reproduce/focus.cjs)覆盖磁盘已满、移除最后一库后返回欢迎页，以及对同一路径执行 `register_library → unregister_library → register_library`。选取挂起时四项禁用，取消后无登记。
- [新建到找到图](reproduce/steps.cjs)覆盖默认目录、取消改位置、长路径和长名称、目录非空失败、更名重试，成功后才记忆位置。先取消导入，再经 Ctrl+O 导入 4 张到 L1，进度 2/4，结束时点“打开”，在“春日”的全部图片及未归类核对四张。
- [同名图库和失败重试](reproduce/extra.cjs)选第二个“参考”，两次 `start_import` 都以 `{libraryId:"L2",folderId:null}` 为目标。第一次失败不记忆，第二次成功才调用 `remember_import_destination`，随后 `cancel_import` 指向 L2 的 T1。另核对[右键和剪贴板](reproduce/more.cjs)共两次 `stage_clipboard_import`。
- 各场景由生产前端发命令，样例层响应。比较前后所记录的关键命令及参数，按次数和参数归组相同，各 49 次。其中 `pick_folder` 15、`register_library` 8、`pick_files` 6、`pick_share_package_path` 3、`create_library` 3、`start_import` 3、`open_package`、`inspect_share_package`、`suggest_share_library_name` 各 2，`unregister_library`、`remember_new_library_parent`、`pick_backup_file`、`remember_import_destination`、`cancel_import` 各 1。此计数不含启动读取、剪贴板等其他命令。页面错误、控制台警告和错误、未模拟 IPC 均为 0。
- 行为红测先暴露常显描述与旧名称，再用移除最后一库的精确断言验证新名称。中间版本触发浮层样式守卫，改为只在含欢迎页新建提示的定位层调整位置，保留原有提示外观。英文窄窗报错时较长的第四项会被遮挡，先重现再缩短中英文。在 `d38d4438` 上 24 个定向文件共 251 项通过。最后一次只调整欢迎页 CSS，重新运行 5 个相关样式文件，67 项全部通过。样式项包含在前面的 251 项中。
- 参考组探查时发现样例缺少 `desk_reference_groups`，仅在复现页面补上空列表响应。此项属于样例缺口，未计为产品故障。两组正式拍摄均未出现未处理命令。

## 如何复现

1. 分别在修订前和最终两个业务提交的干净工作树中，使用项目锁定的前端依赖。把此处 [reproduce](reproduce/) 的文件复制到各自的 `design/prototype/entry-evidence/`，保留与 `main-window-material` 的同级关系。原型分支仅存档图证，运行时要使用对应业务源码。
2. 本次使用 Linux、Node 24、Playwright 1.62.1、系统 Chromium 156.0.8078.79、中文字体、ss 和 pgrep。保证 `require("playwright")` 与 `require("playwright/test")` 可用。每次从工作树根目录执行一条相符的命令，输出目录必须是新目录。脚本只允许本地 Vite 地址，先验端口和进程，单个无头浏览器串行访问 `variant=now`。截图前等待字体、启动动画与对应界面数据。
3. [脚本](reproduce/run.cjs)结束会关闭自己的浏览器和 Vite，删除临时 profile，复核端口及进程。最后一次实测 Vite PID 21305，Chromium PID 21332，127.0.0.1:32643 已释放，两进程及临时 profile 均已回收。
4. 本次未在本地运行全量检查、仓库 CDP 脚本、打包或 Rust。未验证 Windows WebView2 131、原生文件选取器、系统读屏、真实图库写入、实际备份恢复或文件解包。

```sh
# 在 d58ec78d 上
node design/prototype/entry-evidence/run.cjs before check-before all
# 在 29a60def 上
node design/prototype/entry-evidence/run.cjs after check-after all
```

以下为 24 个文件的定向检查命令。

```sh
npm run check -- \
  src/App.libraries.test.tsx src/App.viewer.test.tsx src/App.import.test.tsx \
  src/App.import-recovery.test.tsx src/App.toast-undo-focus.test.tsx src/ui/wizardParts.styles.test.ts \
  src/ui/fields.styles.test.ts src/ui/empty-state.styles.test.ts src/ui/popup.styles.test.ts \
  src/ui/popupWizard.guard.test.ts src/library/ImportMenu.test.tsx src/library/ImportMenu.prefill.test.tsx \
  src/library/CreateLibrary.test.tsx src/library/LibraryPicker.test.tsx src/library/WaitingLibraries.test.tsx \
  src/library/ShareImportDialog.test.tsx src/backup/PackageHost.test.tsx src/library/useImportUndo.test.tsx \
  src/i18n/mainWindow.library.en.test.tsx src/i18n/importing.en.test.tsx src/i18n/interfaceText.guard.test.ts \
  src/i18n/terms.test.ts src/i18n/namespaces.guard.test.ts src/i18n/i18n.test.tsx \
  --maxWorkers=2
```


最后一次 CSS 调整后的复验命令如下。

```sh
npm run check -- src/ui/wizardParts.styles.test.ts src/ui/fields.styles.test.ts src/ui/empty-state.styles.test.ts src/ui/popup.styles.test.ts src/ui/popupWizard.guard.test.ts --maxWorkers=2
```
