# 复现截图历史调查

本目录属于 `proto/astra-history-1229`。本次只在 Codex Cloud 的独立工作树运行。没有发布产品、发 PR、写 Board 或接触用户内容。只读审阅了流程、领域词汇、设计规则、ADR 0002、0008、0011、0016 和相关组件。协调端已核对 Board。复核时开放的 #1540、#1542、#1543、#1544、#1545 不占这四个文件。

- 开始时执行 `git fetch origin main`，工作树、FETCH_HEAD 与 origin/main 同为 `41a40afc7d9dd808114535515678c30e6657e065`。中途再次抓取到 `cd56545a64506e8a0d66035246401f47e9446e27`，新增差异限于 Rust 备份和日志的七个文件。未用新提交替换实测基线。源码提交 `0d411476ac5a42747253c5bdb3ed2e069cceae51` 直接基于实测提交。
- [index.html](index.html) 加载 [fixture.ts](fixture.ts)，只扩展样例 IPC，再加载 [仓内主窗入口](../main-window-material/main.tsx#L23)。入口使用实际 App、RuntimeProvider、TipProvider 与正式样式，参数为 `variant=now&deep&bar=0&inspector=0&case=normal&theme=light`。脚本点击图标轨的截图入口。紧凑组用 `inspector=1`。没有增加产品 CSS，未模拟 React 控件或使用静态仿画。
- Linux / Node 24.22.3 / Vite 8.3.3 / Playwright 1.62.1 / Chromium 156.0.8078.79，中文、Asia/Shanghai，时钟从 2026-12-28 12:00 开始。实际视窗为 1280×800 日间、640×480 日间和夜间、840×540 日间开详情。前两档截图栏宽 248，第三档宽 194，触发 ≤196 的紧凑规则。最小值见 [tauri.conf.json 第 20–21 行](../../../src-tauri/tauri.conf.json#L20)。
- [art.mjs](art.mjs) 是原创几何风景与色条，仅作图片内容。右侧沿用样例墙色块。十张跨四天，s1 为 11:35 的 1080×675 日落，s2 为已钉住、已收藏的 960×360 色条，s3 为 650×790 竖幅红日，s6 为收藏状态未知。L1“工作参考”与 L2“春季绘本封面人物动作与雨后街道的明暗参考第二轮修改”中，各有计数 318 的“背景”，ID 为 F3 与 G3。不同场景刷新样例，不保留跨场景记忆。
- 成功、失败、跳过、未知状态、受保护摘要都由测试数据进入。七份 run.json 仅保留合成场景的结构化摘要。未使用图库、账号、剪贴板、外部图片、可见浏览器、个人 profile、Rust、打包程序或仓库脚本目录里的 CDP 测试。

## 只在隔离的 Cloud 工作树复现

以下从已取到专属分支的仓库根目录开始，`../history-replay` 必须是新的工作树。完整源码在分支上。若用云端证据包配合已有基线 checkout，把压缩包内的 `design/prototype/ux-history` 放入基线工作树，跳过创建分支工作树和反向应用两步。脚本的模式只决定操作和断言，Vite 总是读取磁盘上的实际生产组件。

```sh
git worktree add --detach ../history-replay proto/astra-history-1229
cd ../history-replay
git status --short
node -p "JSON.stringify(require('./package.json').scripts)"
npm ci --ignore-scripts --no-audit --no-fund
node -p "require('playwright/package.json').version"
chromium --version
ss -Hltnp 'sport = :41793'
```

本环境用预装的 Playwright 和 /usr/bin/chromium。若复现实例没有 Playwright，只在新工作树内装同版前端驱动，可用 `npm install --prefix node_modules/ux-driver --ignore-scripts --no-save --package-lock=false playwright@1.62.1`，再设 `export NODE_PATH="$PWD/node_modules/ux-driver/node_modules"`。Chromium 路径由 `CHROMIUM` 指定。若端口被占用，设 `HISTORY_PORT` 为另一个空闲端口。需要 Linux 的 ss 和 /proc。

```sh
set -e
P=design/prototype/ux-history
git apply --reverse --check "$P/history.patch"
git apply --reverse "$P/history.patch"
git diff --exit-code 41a40afc7d9dd808114535515678c30e6657e065 -- src
node "$P/run.mjs" replay-audit audit
node "$P/run.mjs" replay-edges edges
node "$P/run.mjs" replay-before before
node "$P/run.mjs" replay-returns-before returns-before
git apply --check "$P/history.patch"
git apply "$P/history.patch"
node "$P/run.mjs" replay-after after
node "$P/run.mjs" replay-returns-after returns-after
node "$P/run.mjs" replay-keys keys
npm run check -- src/desktop/CaptureHistoryPanel src/desktop/capture-history.styles src/desktop/useCaptureCollect.memory
git diff --exit-code -- package-lock.json
```

输出目录名取第一个参数，只接受小写字母和连字符，必须不存在，避免覆盖原图。每次运行独占 127.0.0.1 端口，核对监听 PID，再用新 profile 启动一个无头 Chromium。在同一页逐个场景操作，非本地页面请求被拒绝。finally 只关闭自己启动的浏览器和服务器，删除本次 profile。只有场景断言、控制台和遗漏命令检查、进程与端口回收检查都通过，才写出 run.json。保留命令次数、模拟拒绝数、部分成功与补存断言、超时后的提示数及焦点对照。控制台文字、进程和环境信息、完整请求与回执、请求编号、撤销令牌均不写入交付。首版七份记录按同一规则提取摘要，原图与原型补丁未改。

## 原图与合成断言摘要

| 目录 | 源码 | 内容 |
| --- | --- | --- |
| [audit](audit/run.json) | 41a40afc | 01–17，浏览、查看、直存、换位置、另选、读取三态、钉住、删除、撤销 |
| [edges](edges/run.json) | 41a40afc | 18–21，Ctrl+A 和 Esc、Shift+F10、整次重试、再收藏、批量钉住、清理、连删与超时、同样操作的撤销速度对照 |
| [before](before/run.json) / [after](after/run.json) | 41a40afc / 0d411476 | 同数据同窗口同状态，三入口和受保护摘要。before 另有展开、选位置。右下局部直接截取 380×280 CSS px |
| [returns-before](returns-before/run.json) / [returns-after](returns-after/run.json) | 41a40afc / 0d411476 | 右键查看、Enter 和右键钉住、卡片与右键删除、等待 950 ms 时改选、补存后的定时器检查 |
| [keys](keys/run.json) | 0d411476 | 单张焦点和鼠标分离、批量 Backspace、未知状态下阻止写入 |

图像按设备缩放 2× 输出，三种全窗原图分别为 2560×1600、1280×960、1680×1080，局部为 760×560。两组选择前的 [原版](before/select.png) 与 [原型](after/select.png) 可逐字节比较。提示过渡动画、字体和不同 Chromium 小版本会影响部分像素，不以像素差代替判断。初次调试遇到样例缺少 `workspace_top_tags`、切视窗时 ResizeObserver 提醒、定位器自动滚动和一次未选中 F3。已补样例、先离开页面再改变视窗、使用实际坐标及键盘匹配，并在脚本中断言侧栏 x=56 和提交 ID。未视为产品错误。

## 边界

98 项是定向前端回归，未跑全仓检查。四个源码文件另做 Biome 和指定入口的 TypeScript 无输出检查。未用 Windows WebView2、原生 F1、系统快捷键、真实读屏、真实文件读写或跨窗口事件。没有验证参考组落盘、真实安全模式切换、后台并发写入、移动冲突与重启恢复。聚焦风险只能代表此处的时序对照。受保护摘要是一份模拟回执，不能证明隐私链路整体正确。原型只收起该面板实例内、同一目标已补存完的部分失败提示。跨实例、改存到别处、旧的独立警告和其他错误仍各自保留。没有调整公共 API、共享样式、基础控件、原生窗口、大图查看器、顶层导航或视觉找图。
