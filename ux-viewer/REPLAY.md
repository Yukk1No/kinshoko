# 云端复现

从仓库根目录操作。索引可离线打开，无需运行应用。浏览器复拍会写同名证据，请在独立的干净副本中运行，保留原始交付目录。需要 Git 中可读的基线对象 `41a40afc7d9dd808114535515678c30e6657e065`、同版前端与这里的 `ux-viewer/`。原型分支已经包括生产代码。若使用基线加附件，先核对并应用下面的补丁。

```sh
git apply --check ux-viewer/viewer.patch
git apply ux-viewer/viewer.patch
```

补丁只含 `src` 下四个原型文件和两个测试。撤销使用 `git apply --reverse --check ux-viewer/viewer.patch`，确认没有冲突后再 `git apply --reverse ux-viewer/viewer.patch`。两组原样文件在 `base/src` 和 `source/src`，不要用整个原型分支覆盖主线。无需 Rust、应用构建、密钥或真实账户。

## 工具

在已有 Linux 云端环境内使用 Node 24、npm、系统 Chromium、Playwright 1.62.1、ss、ps、ImageMagick 的 convert 和 montage。先看 package.json 的脚本。本次 Playwright 和 Chromium 由环境提供。缺少 Playwright 模块时可仅在独立副本内执行 `npm install --no-save --package-lock=false --ignore-scripts --no-audit --no-fund playwright@1.62.1`。不需要安装浏览器或全局工具。保留原锁文件。

```sh
mkdir -p .cache
npm ci --ignore-scripts --no-audit --no-fund --cache .cache/npm --fetch-retries=0
git diff --exit-code -- package.json package-lock.json
```

## 复拍

每条命令执行一次，前一条正常关闭后再执行下一条。默认使用 `which chromium`，也可用 CHROMIUM 指向云端既有的 Chromium 可执行文件。运行器先核对端口空闲，再用 Vite 严格监听 127.0.0.1 的 14629 端口，核验监听者 PID。单个无头 Chromium 和新临时配置串行拍摄，结束时断言原 PID、端口和配置都已回收。无个人配置、外部服务或图片下载。

```sh
node ux-viewer/flow.mjs before sub
node ux-viewer/flow.mjs before library
node ux-viewer/flow.mjs before capture
node ux-viewer/flow.mjs before errors
node ux-viewer/flow.mjs before extra
node ux-viewer/edges.mjs before
node ux-viewer/flow.mjs after sub
node ux-viewer/flow.mjs after library
node ux-viewer/flow.mjs after capture
node ux-viewer/flow.mjs after errors
node ux-viewer/flow.mjs after extra
node ux-viewer/edges.mjs after
node ux-viewer/proof.mjs
node ux-viewer/review.mjs before ux-viewer
node ux-viewer/review.mjs after ux-viewer
```

- `index.html`、`fixture.jsx` 挂载真实 App、RuntimeProvider、TipProvider、样例 IPC 和生产样式。样例 URI 的主机名只作为应用解析输入，由 convertFileSrc 转到本地。路由以 `art.mjs` 生成的 SVG 响应。没有重画应用控件。
- `runtime.mjs` 在 before 时从基线对象读取三份 TSX，在内存中将样式导入指向与 Git 逐字核对过的 viewer.css。主索引最初的基线组是在源码尚未改动时拍摄，临界宽度与三栏补测用这个等价入口。after 直接读副本里的生产组件。比较依赖其余前端文件和基线一致。
- `flow.mjs` 的五组操作按编号输出窗口和状态。可用 `probe sub` 复跑订阅而不覆盖正式证据。鼠标、键盘、触摸和故障注入见相应分组。重放中曾在缩放布局更新前读到旧值，已补两次渲染帧及 08、11 的倍率条件。未给产品加入延迟。
- `edges.mjs` 检验中英文临界宽度与截图损坏场景。只有可见标题才断言尾段落在标题框内。用 `proof.mjs` 重新建立主索引、局部和主图哈希清单。它读取原始 PNG，无改写原图。两次 `review.mjs` 在主索引之外另存两组三栏截图，并检查主索引缩略图可解码、122 个相对链接存在。仅核验时省去最后一个 `ux-viewer` 参数，输出进入副本的 .cache。
- `overview.html` 内嵌 88 张宽 520 的缩略图，可直接离线看。需与 before、after、crops 放在一起才能点开原图。另两对三栏图由 README 直接链接。相同尺寸、DPR 与字体仍可能因动画帧、画布色卡等产生像素差异。脚本按状态和几何核验，不要求每次渲染哈希相同。

## 项目检查

```sh
npm run typecheck
node scripts/check-command-names.mjs
node_modules/.bin/biome check --colors=off src/viewer/ViewerBar.tsx src/viewer/ViewerBar.test.tsx src/viewer/ViewerShell.tsx src/viewer/viewer.css src/pixiv/PixivViewer.tsx src/pixiv/PixivViewer.transition.test.tsx
TMPDIR="$PWD/.cache" npm run check -- src/viewer/ src/pixiv/PixivViewer src/pixiv/pixivViewerSource src/pixiv/DirectWorkViewer src/pixiv/usePixivViewing src/App.viewer src/App.workspace-viewer-revision src/desktop/CaptureHistoryPanel src/workspace/useViewerStep src/ui/noEllipsis.styles src/keymap/keydown.guard --maxWorkers=2
git diff --check 41a40afc -- src
```

最小红绿复现命令为 `npm run check -- src/viewer/ViewerBar.test.tsx src/pixiv/PixivViewer.transition.test.tsx`。基线若只放回新测试，生产文件仍旧，便可看到原失败。已读 scripts/check.mjs 和 vite.config.ts，过滤参数只进入 Vitest。未执行默认总检查或任何 Rust 步骤。

