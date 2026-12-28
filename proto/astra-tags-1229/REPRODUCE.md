# 在 Codex Cloud 复现 ux-tags

[返回调查](README.md) · [查看总览](overview.html)

## 文件关系

原版为 `41a40afc7d9dd808114535515678c30e6657e065`。原型代码提交 `cc8385b312b56c2e03b922bca8eadcbef546d0c3` 仅包含 `src/library/SmartFolderOutcome.tsx`、`src/library/smart-folder-dialog.css` 与新增的 `src/library/SmartFolderOutcome.test.tsx`。本目录的 [production.patch](production.patch) 是由这两个提交生成的完整源码与测试差异，使用 Git 的 `diff.suppressBlankEmpty` 省略空白上下文行的空格。源码已在原型分支生效，勿在该分支重复应用补丁。交付的 ZIP 另附两版涉及的源文件，整套 App 和依赖用原仓库基线。

[试验页](index.html) 只提供 root 和模块入口。必须从 Vite 运行它。[fixture.js](fixture.js) 替换样例后端的部分回答，动态导入 `design/prototype/main-window-material/main.tsx:11–39`，该文件加载正式样式、语言包和生产 App。页面无手绘 UI、附加布局或图片覆盖。缩略图来自原仓库的 `/__thumb/`。每次导航重建相同样本。写入仅更新当前页面的内存，预览只实现测试使用的标签集合运算。普通文字只检查候选，未模拟全文检索结果。

[run.py](run.py) 使用 Python Playwright，串行走真实点击、键盘、焦点和菜单。脚本要在含有上述基线提交的仓库内运行。无头 Chromium 使用独立临时 profile，核验 Chromium PID、内核分配的空闲端口、Vite 唯一监听地址和 PID，强制 strictPort，仅放行本次回环页面的请求。结束时关闭所建上下文、终止指定 Vite 子进程、检查端口及临时目录。使用短 worktree 路径，Linux Chromium 的 UNIX 套接字有长度限制。没有调用仓库 CDP 脚本。

## 从干净副本复现

以下命令仅用于本任务允许的隔离 Cloud 环境。示例从已取得原型分支的仓库执行，使用全新的短路径，不覆盖现有工作或旧截图。若从 ZIP 复现，把其中 `proto/astra-tags-1229` 复制到新基线工作树同名位置，代替下方的 `git restore`。仓库脚本已核对，安装跳过生命周期脚本。环境实测 Node 24.22.3、npm 11.19.1、Vite 8.3.3、Python 3.12.14、Playwright 1.62.0、psutil 7.2.2、Pillow 13.0.0、系统 Chromium 156.0.8078.79、Noto Sans CJK SC。

```bash
base=41a40afc7d9dd808114535515678c30e6657e065
git worktree add --detach ../ux-replay "$base"
cd ../ux-replay
d=proto/astra-tags-1229
git restore --source=origin/proto/astra-tags-1229 --worktree -- "$d"
npm ci --ignore-scripts --no-audit --no-fund
python -B "$d/run.py" before
python -B "$d/run.py" before-empty
git apply --check "$d/production.patch"
git apply "$d/production.patch"
python -B "$d/run.py" after
python -B "$d/compare.py" "$d/replay"
```

默认写入 `replay/<阶段>`，已存在时拒绝覆盖。可给 run.py 追加一个不存在的输出目录。脚本核对组件、样式的 SHA-256 和 DPR。只有对照帧在 after 落图，其余操作照跑。检查交付记录直接运行 `python -B proto/astra-tags-1229/compare.py`，不启动浏览器。焦点竞态可能因时序不同而变化，查 `evidence.json` 的 `entry`、`sequence` 和 `events.json` 的 `key q`。浏览器版本、字体、动画与面板收放影响像素，不以文件哈希相等断言所有复跑画面。

可在上述**独立复现副本**中原样回退，并从基线单独验证两个被舍弃的版本。两份试验补丁不可叠加。不会改数据库。

```bash
git apply --reverse --check "$d/production.patch"
git apply --reverse "$d/production.patch"
git apply "$d/trial/all-prefix.patch"
python -B "$d/run.py" trial-all
git apply --reverse "$d/trial/all-prefix.patch"
git apply "$d/trial/paired-unbalanced.patch"
python -B "$d/run.py" trial-paired
git apply --reverse "$d/trial/paired-unbalanced.patch"
```

## 证据索引与检查结果

| 目录或文件 | 对应画面 / 检查 | 回环端口 · Vite / Chromium PID |
| --- | --- | --- |
| [before](before) | 26 个整窗、2 个即时局部，七段基线操作 | 41261 · 5923 / 5960 |
| [after](after) | 10 个相同整窗状态、2 个相同元素局部，七段原型操作 | 35999 · 5427 / 5464 |
| [empty](empty) | 直接进入空库的独立原版对照 | 45469 · 6221 / 6258 |
| [trial](trial) | 全部加类别与混排的 3 张，另有未调整英文换行的 1 张。已复跑，所留原图与复跑字节相同 | 57977 · 6598 / 6635，45997 · 6409 / 6446 |
| [earlier-baseline-events.json](earlier-baseline-events.json) | 较早的同基线五段复跑，给出直接存为偶发失焦的对照。该轮未加焦点事件时间序列 | 57459 · 2886 / 2923 |

- 共 45 张原始 2× PNG，逐张用 view_image 实看。局部 01 的尺寸均为 1072×420，局部 14 从 1104×356 到 1104×432。总览只展示原始图片。两版各 101 次相关 IPC 的参数、故障标志、保存记录完全一致，含故意拒绝、延迟和迟到。比较的是 fixture 记录的预览、解析、候选、常用项及写入请求，不代表全部 Tauri 调用。七段记录的 missing 均为空。浏览器控制台仅 Vite 调试信息和 React DevTools 提示，无 pageerror、HTTP 错误、业务 IPC 缺口。原生窗口与事件插件沿用仓内样例默认应答，见 `design/prototype/main-window-material/backend.ts:161–180`。
- 原版用最终新增测试跑出 2 个失败，均因找不到带“作者：千夏”的常用标签和去掉条件按钮。全加前缀的试验不满足长作品名不加字的测试。英文名在未调整换行时跨两行，定稿检查两字在同一行。原型按下面的命令跑出 **5 个文件、69 项通过**。限定模块，没有跑全仓、Rust、打包或真机。Biome 检查 3 个改动文件通过，两个 TSX 入口的 TypeScript 检查通过。Impeccable context 取得 PRODUCT，无 DESIGN，按 polish 逐图复核，组件和模块 CSS 的 detect 分别返回空数组。
- 原型补丁和两份试验补丁均在新副本执行过正向与反向应用，核对原版和定稿文件字节。单独撤销代码可反向应用 production.patch，或在试验分支撤回 `cc8385b3`。交付目录是证据，不进入 App 构建。未改 package-lock 或公共 API。

```bash
npm run check -- src/library/SmartFolderOutcome.test.tsx src/App.smart-folders-new.test.tsx src/App.smart-folders-edit.test.tsx src/search/TagGroupPicker.test.tsx src/search/SearchBox.summary.test.tsx --maxWorkers=2
node_modules/.bin/biome check src/library/SmartFolderOutcome{,.test}.tsx src/library/smart-folder-dialog.css
node_modules/.bin/tsc --noEmit --ignoreConfig --target es2024 --lib es2024,DOM,DOM.Iterable --module esnext --moduleResolution bundler --jsx react-jsx --strict --skipLibCheck --verbatimModuleSyntax --noUnusedLocals --noUnusedParameters --types vite/client src/library/SmartFolderOutcome{,.test}.tsx src/i18n/i18next.d.ts
```
