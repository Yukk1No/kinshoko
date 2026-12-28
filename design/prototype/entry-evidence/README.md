# 第一次把一批参考图放进 Kinshoko

**建议只改欢迎页前两行。** 手里有一批 PNG 的人，第一步是新建图库。原版第一眼只有第四行写了“导入”，但它接收的是图库文件。第二行“打开图库”也不能接收普通图片文件夹。原型让这两个最容易混淆的动作在点击前有了区别，保留四个入口和原来的点击区域。这个判断来自路径和画面，没有做真人转化率测试。

[低分辨率总览](proof/overview.png)　[源码补丁](welcome.patch)　[复现入口](run.cjs)　[逐图校验值](proof/SHA256SUMS)

![左边为原版，右边为原型。上排为日间桌面，下排为最小窗口夜间键盘焦点。](proof/overview.png)

| 同条件对照 | 原版 | 原型 | 逐张查看记录 |
|---|---|---|---|
| 日间 1280×800 | [原图](proof/before/desktop.png) | [原图](proof/after/desktop.png) | 左侧导航以外的主区居中。原版深色图标突出新建，但名称没说图片何时进来。改后标题仍最重，次行说明和标题左边对齐。 |
| 夜间 640×480 | [原图](proof/before/small.png) | [原图](proof/after/small.png) | 首行黄色焦点框完整。最后一行和箭头均在窗内。两条说明各一行，四行各 64 CSS px。 |
| 误选素材文件夹 | [原图](proof/before/wrong.png) | [原图](proof/after/wrong.png) | 焦点留在第二行，右下提示盖住第四行右端，提示里的新建按钮可点。原型保留这条恢复路径。 |
| 前两行原尺寸裁切 | [原图](proof/before/detail.png) | [原图](proof/after/detail.png) | 桌面物理像素 x=848 y=640，960×288。箭头和细分隔线不动。 |
| 英文 640×480 | — | [原图](proof/after/english.png) | 第二条长说明未折行，右侧箭头有余量。 |

视觉取舍。中间 460 px 托盘在大窗有较多留白，品牌书签与第一行的深色图标已经形成重心。小窗下沿只剩很窄的余量，不加插画或额外步骤。试排时给两行文字加 2 px 间隔导致前两项增高，最终直接使用现有列表文字行高。空墙图标和两个带文字的按钮比窄窗顶栏的单个下载形图标更容易认出。插画与留白是设计判断。图墙使用仓库生成色块，不能推断真实画稿的主体辨识度。

## 复现与图证

从 Git 取回的 main 为 `41a40afc7d9dd808114535515678c30e6657e065`。界面提交为 `3ea8090330a93537a1d3580e4d2b86dd4bfab132`。before 和下表除“启动失败”外的流转图来自原版，after 和“启动失败”来自界面提交对应代码。脚本保留同样的操作和样例，追加了错误断言及其他入口。动作图标和进度动画的采样帧可能不同。共 17 张独立 2× 全窗 PNG、两张原像素局部和一张缩小总览，均已通过 view_image 肉眼查看。总览仅供导航。

| 步骤与结果 | 原图及位置 | 核对点 |
|---|---|---|
| 从错误提示进建库 | [表单](proof/flow/form.png) 中间 | 名称预填“我的参考”。位置是系统图片文件夹加新图库名称。更换选择器取消后原值保留，焦点回到更换。 |
| 改为长路径与长名称，模拟同名非空 | [失败](proof/flow/error.png) 位置行末和下方 | 错误明确给了改名或换位置两种办法，输入保留。位置省略了末尾，最需要比对的新文件夹名不可见。 |
| 改名为春日，重试成功 | [空墙](proof/flow/empty.png) 左侧计数与右侧按钮 | “春日 0”说明库已建，右侧“导入图片”“导入文件夹”给出下一步。 |
| 顶栏导入图片，按 Esc 后 Ctrl+O 重选 | [确认](proof/flow/target.png) 中央两列 | 四个来源，预填春日和未归类。取消未发 start_import。确认后只发一次，目标 L1，folderId 为空。 |
| 进度 2/4 | [进度](proof/flow/progress.png) 右下 | 进度条、目标、取消和后台进行可辨。浮卡遮住部分空墙按钮，任务状态优先。 |
| 结束后等待完整任务快照 | [完成](proof/flow/done.png) 右下 | 显示“新增 4 张”、去向和“打开”。小窗一列，仅第一张进入首屏。事件先隐藏统计，快照才带数量。 |
| 点击打开，扩大窗口，再点未归类 | [结果](proof/flow/found.png) 左侧选中春日，右侧四张 | 打开先到该图库全部图片，避免漏掉已有文件夹的合并图片。手选未归类也有四张。样例返回同一批卡片，只验证前端范围切换和呈现。 |
| 两个都叫参考、计数为零的图库 | [展开](proof/flow/multi.png) 与 [选完](proof/flow/selected.png) | D 盘 L1 默认勾选。选择 E 盘 L2 后只显示参考，悬停能读到 E 盘。 |
| L2 首次启动模拟 io 失败，再试并取消 | [启动失败](proof/flow/failed-start.png) 顶部 | 提示“无法开始导入”，对话框仍在。两次启动的 libraryId 和 destination.libraryId 都是 L2。仅成功后记一次目标。取消发往 L2/T1，收到“导入已取消”。 |

## 建议与边界

1. **已做，首次选择容易走错。** 原版 `src/library/LibraryPicker.tsx:112–140,156–186` 先选文件夹再 register_library，普通目录返回 notALibrary 后才给新建动作。原型在同文件 32–72、166–201 行只给前两行补 aria-describedby 和可见说明。配套 `src/shell/welcome.css:99–105`、`src/i18n/locales/{zh-CN,en}/library.ts`、`src/App.libraries.test.tsx:303–308`。删除原直接子元素 b 的两条重复 flex 规则，沿用 k-list-text 和 k-list-desc。未删入口、提示、命令或状态。原有按钮名称、Tab 顺序、鼠标动作和禁用规则保持。可直接撤回界面提交，无数据迁移。
2. **只报告，长路径难核对。** `src/library/CreateLibrary.tsx:14–17,46–55,94–109` 预览完整目标，真正发送 parent 和 name。 `src/library/FolderField.tsx:30–44` 可悬停，`src/shell/welcome.css:142–150` 末尾省略。后续可在首次建库专属样式下让长路径换行并保留末段。回归要检查盘符、中文长名、键盘、更换取消、错误行、最小窗滚动和提交位置。不要全局删除共享省略规则。
3. **只报告，重名库确认信息不足。** `src/library/SaveLibraryField.tsx:27–52` 和 `src/ui/PickerField.tsx:38–58` 有意收起后只写名称。可在导入确认内仅重名时补最短区分路径，保留悬停全文。无需修改公共触发器。用同名同数、取消不记、启动失败再试、离线与非重名回归。后两项独立评估，均未观察到错误写入。

## 入口覆盖

计数按启动动作。一个入口走到确认或取消即计入，完整成功路径另列。只覆盖首次使用、已有库和普通图片来源。

| 范围 | checked / total | 检查深度 |
|---|---|---|
| 欢迎页 | 4 / 4 | 新建、打开成功及错误恢复。恢复和导入图库文件仅至模拟选择器取消。选目录期间四个入口都禁用，取消不登记。 |
| 已有库的加号菜单及管理图库底部 | 4 / 4 | 两处打开取消后都没有新增登记。加号菜单再选 E 盘后登记第二个同名库。两处新建分别 Esc 和取消返回。见 LibraryPicker.tsx 原型 230–246、268–281 行。 |
| 普通图片与文件夹选择 | 7 / 7 | 空墙两项、顶栏两项、墙空白右键两项、Ctrl+O。Ctrl+O 走完成功路径，空墙图片另做 L2 故障重试，其余到确认并取消。 |
| 全部图片下无明确文件夹的其他输入 | 3 / 3 | 右键剪贴板、Ctrl+V、模拟四文件拖入墙面。到确认后取消，没有启动和写记忆。 |

注册与创建见 `src-tauri/src/library/registry_commands.rs:17–29,136–146`。位置预填见 `src/library/savePrefill.ts:26–45,77–83` 和 ADR-0008、0016。创建在所选父位置下拼接名称。导入经 `src/workspace/WallEmptyAction.tsx:43–56`、`src/wall/WallMenu.tsx:435–446`、`src/keymap/registry.ts:67,143` 等，到 `src/library/ImportBar.tsx:129–211` 预检并启动，后端签名见 `src-tauri/src/library/import_commands.rs:20–37`。记忆见 `ImportMenu.tsx:200–225`。进度、回执和打开见 `importReceipts.ts:165–186`、`ImportBarParts.tsx:154–210`、`src/workspace/WorkspaceTopbar.tsx:184–194`。常规确认导入完成提示没有撤销，`src/library/useImportNotices.ts:137–151` 只为直接放入的任务接撤销。未执行直接落到文件夹、撤销、部分成功重试、Eagle、旧库升级、离线恢复、真实备份和包导入、真实 Windows 选择器、持久化、原生拖放、屏幕阅读器或 WebView2 131。未动实际存储、账户、订阅、整理和找图。

## 在独立检出中复跑

Linux，Node 24.22.3，Playwright 1.62.1 已可被 require 解析，系统 Chromium 156.0.8078.79、Noto Sans CJK、ss、pgrep。当前目录为仓库根。先查看 package.json。选择没有现成 node_modules 的独立工作树。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node design/prototype/entry-evidence/run.cjs repeat
npm run check -- App.libraries App.import wizardParts.styles
```

在基线的独立检出里复制本交付目录即可复跑原版。在基线应用 `git apply design/prototype/entry-evidence/welcome.patch` 即得到原型源码。也可直接检出原型分支。每次换新输出目录名，不能覆盖已有证据。重生总览和局部用 ImageMagick 运行 `sh design/prototype/entry-evidence/derive.sh`。核对原图在 proof 目录执行 `sha256sum -c SHA256SUMS`。

`fixture.jsx` 挂载生产 App、RuntimeProvider、TipProvider 和 src/styles.css，使用 variant=now，不载入变体样式。沿用 main-window-material 的 Vite 配置、模拟 IPC 和生成色块。所有路径、进度、四个 PNG 名、错误与命令返回均为假数据。steps.cjs 走主线，extra.cjs 和 more.cjs 补入口。脚本检查 127.0.0.1:32629 空闲与 PID，单个临时 profile 串行无头运行，退出关闭并检查端口、浏览器与 profile。没有连接真实客户端。样例调试时补齐 smart_folders、smart_folder_counts 和任务快照。Tauri 2.12.1 模拟库注销读 id，事件端发 eventId，曾出现两条回调警告。fixture 只在模拟边界补 id。未将样例故障计入产品问题。

## 验证记录

先在原代码加入按钮名称与描述的断言，定向用例按预期找不到“新建图库”的描述。改后 `npm run check -- App.libraries App.import wizardParts.styles` 通过 52 项。Playwright 完整路径通过，追加的已有库菜单路径也用 `--extra` 单独复跑通过。最后两轮没有捕获控制台警告、页面异常或未模拟的业务命令。窗口类插件沿用仓库的无原生窗口空响应。脚本不会把事件刚到时的临时回执当作最终成功通知。

证据保留在 proof 目录。HTML 入口、fixture、复现脚本与截图均可连同本目录整体删除。生产源码只有上述五个文件有差异。补丁由基线到界面提交的 `git diff -U1 --binary` 生成，不包含本交付目录。

### 最终复核

远端 main 后续更新到 `cd56545a64506e8a0d66035246401f47e9446e27`。相较拍摄基线仅七个 Rust 备份、日志和测试文件有变化。两个版本的 src、design、包清单、锁文件、Vite 和窗口配置一致。分别从两个提交导出这五个文件，正向应用补丁后用 cmp 逐一确认和原型相同。

全量 `npm run check` 的 typecheck、命令名称比对、Biome 通过。随后发现 Vitest 包含 scripts 下的 CDP 测试，已经误触发，且有失败标记。已中断该轮，未完成全量验证。已终止该测试组、回收残留临时 profile，并复核没有活动 Chromium 或本次 Vite 监听。上述图证全部来自本目录的 Playwright 脚本。最后明确列出 7 个 src 测试文件，95 项通过，包含前述 52 项。

```sh
npm run check -- src/App.libraries.test.tsx src/App.import.test.tsx src/App.import-recovery.test.tsx src/ui/wizardParts.styles.test.ts src/library/ImportMenu.test.tsx src/library/ImportMenu.prefill.test.tsx src/library/CreateLibrary.test.tsx --maxWorkers=2
```
