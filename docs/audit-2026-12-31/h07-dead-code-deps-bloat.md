# H07 · 死代码、孤儿文件、依赖与包体

提交基线为 `origin/main` 的 `01da9151737eabee545053787324377416210b96`（1.3.1）。行号均按该提交核对。实验副本取自 `c4b4cb0b`，快进到 `5d1b74ff` 后复核了新增测试和全部前端产物。其后至提交基线只有色卡实现、相关测试和两份审计文档变动，未改变所引清单和入口。Rust 中间文件字节数仅对应实验副本。外部 Rust 源码路径以 Cargo 注册表解压目录为起点。所有改动实验均在仓库外的副本中完成。本 PR 只增加本报告。

## 先做哪几项

| 顺序 | 触发条件与危害等级 | 可复验的净变化 | 决策 |
| --- | --- | --- | --- |
| 1 | 每次打包，低 | 字体目录少 1,307 B | 移走来源说明，保留全部字体与许可 |
| 2 | 每次 WebView 冷加载，低 | 公共 JS 少 528 B，主窗口 CSS 少 216 B，辅助窗口共用 CSS 少 56 B | 去掉旧浏览器补丁和无消费者样式 |
| 3 | 编译或检查源码，低 | 四处无引用导出，删除后 34 个产物逐字节相同 | 清理源码，包体收益为 0 |
| 4 | Windows 冷编译，低 | 核心压缩路径少两个包。另有一个多余直接依赖声明 | 保留现有 Deflate 编解码器 |
| 5 | Windows 正常启动，中 | 少一次自启插件初始化，构建图再少三个包 | 需回归系统自启 |
| 6 | 发布与更新，中 | Windows 图再少第二版 zip | 仅在更新源承诺直接提供 EXE 时实施 |
| 7 | 生产构建，中 | Vite 可少转换 4,566 个模块。核心可跳过三个未接线模块 | 分开验证实验开关和 Rust API 边界 |
| 8 | 单独构建钉图验收工具，中 | 锁定解析从退出 101 恢复到 0 | 单独维护工具锁，不计入应用收益 |

**前端对照构建总量**为 17,424,369 → 17,422,262 B（减少 2,107 B）。前三项合并构建（未打开第 7 项的实验开关），34 → 33 个文件。下表逐页合计 HTML 里 `src`、`href` 指向的 JS 和 CSS，包含预加载。共享文件在磁盘只算一次，README 没有首屏请求。这里量的是 `dist` 未压缩字节，不推算 NSIS 体积、内存或首帧毫秒。

| 冷缓存静态入口 | 基线 B | 前三项合用 B | 减少 B |
| --- | ---: | ---: | ---: |
| `index.html` | 2,204,095 | 2,203,351 | 744 |
| `capture.html` | 791,111 | 790,527 | 584 |
| `desktop-menu.html` | 649,423 | 648,839 | 584 |

## 1 · 字体来源说明被当作应用资源

`package.json:15`、`vite.config.ts:19-28`、`src-tauri/tauri.conf.json:7-9` 串起生产构建。Vite 默认复制 `public`。实测 `dist/fonts/README.md` 与 `public/fonts/README.md:1-12` 相同，内有仓库相对链接与来源校验表。锁定的 `tauri-codegen 2.7.1`（`Cargo.lock:5363-5364`）在 `tauri-codegen-2.7.1/src/context.rs:192`、`tauri-codegen-2.7.1/src/embedded_assets.rs:121-140` 遍历并接收目录里的文件，未按 Markdown 扩展名排除。全仓未找到消费这个说明文件的代码。

将说明留在仓库，顺手修正文档链接和“此目录”的指代。以下命令从仓库根目录执行。

```sh
git mv public/fonts/README.md docs/research/bundled-fonts.md
sed -i 's|../../docs/research/font-rendering-and-selection.md|./font-rendering-and-selection.md|;s|Vite 将此目录|Vite 将 `public/fonts/`|' docs/research/bundled-fonts.md
```

`src/styles/base.css:2-37` 使用四个 WOFF2，思源的两个 face 共用一个文件。对照构建中四个字体和两份 OFL 文本均原样保留。不能把这 14 MB 计成孤儿资源。

## 2 · 三页共用的兼容代码与过期样式

### WebView2 已支持原生预加载

`vite.config.ts:19-28` 的 `chrome131` 与 `src-tauri/tauri.conf.json:51` 一致。`src/entries/windows.ts:21-37` 产生三个 HTML 入口。基线的 `Menu-C-UfZFOr.js` 内含 Vite 注入的 `vite/modulepreload-polyfill.js`。入口先判定 `relList.supports("modulepreload")` 并返回，WebView2 131 不走后面的手动请求和观察器分支。仅关闭补丁，保留预加载本身。

```diff
     target: "chrome131",
+    modulePreload: { polyfill: false },
     outDir: "dist",
```

单因素构建的公共块 273,133 → 272,605 B，全部 JS 2,518,428 → 2,517,900 B。主窗口、截图、菜单的 `rel="modulepreload"` 数量前后均为 8、5、3。没有把整个补丁源码长度当成净收益。

### 删除两处变量、两条规则和两段选择器

`src/styles.css:6-7,60,68` 和 `src/entries/desktop.css:5-6` 决定哪些页面会带上它们。按完整标识符搜生产 TS、TSX、CSS、脚本和 Rust，没有变量读取、对应 DOM 类或拼出这些名字的分支。两条变量在两份压缩 CSS 中各出现一次。其余规则只在主窗口输出，`.insp-file-meta` 还留在测试豁免表。

| 位置 | 直接修改 |
| --- | --- |
| `src/styles/tokens.css:156`、`src/styles/tokens-materials.css:114` | 分别删除 `--pin-ring` 和 `--hair` 声明 |
| `src/shell/inspector.css:138-141,150-154` | 整块删除 `.insp-file` 和 `.insp-file-meta` |
| `src/ui/note-error.styles.test.ts:23` | 同步删除 `".insp-file-meta": "文件元数据行",` |
| `src/settings/settings.css:32-35,768-771` | 只删 `.backup-result` 两个分支，分别换成下列规则 |

```css
.backup-preview { font-size: 13px; }
.k-settings .backup-preview p { margin: 4px 0; }
```

保留 `src/settings/Backup.tsx:387` 的预览和 `src/library/TagPanel.tsx:425`、`src/library/FactRows.tsx:51-63` 的文件名、详情类。动态类也不能按全文零命中处理，例如 `src/ui/CardMarks.tsx:6,24` 实际会生成 `is-topEnd`。对照构建中两份 CSS 分别由 277,346、56,949 B 降至 277,130、56,893 B。

## 3 · 四处没有消费者的导出

`src/colors/Ruler.tsx:143-150` 的 `PeekTip`、`src/colors/reach.ts:24` 的 `bandOf`、`src/viewer/useViewerGeometry.ts:121` 的 `ViewerGeometry`、`src/workspace/useWorkspaceColors.ts:201` 的 `WorkspaceColors` 在基线全仓均仅命中各自的声明。去掉后类型检查成功，单独重建并以 `diff -qr` 比较，整个产物目录无差异。类型会被擦除，未用的函数已被打包器移除。

```sh
git grep -nwE 'PeekTip|bandOf|ViewerGeometry|WorkspaceColors' -- src scripts e2e design
sed -i '143,150d' src/colors/Ruler.tsx
sed -i '24d' src/colors/reach.ts
sed -i '121d' src/viewer/useViewerGeometry.ts
sed -i '201d' src/workspace/useWorkspaceColors.ts
```

以上行号仅适用审计提交。`src/colors/Ruler.tsx:172-177` 的实际提示入参是 `Peek` 和渲染函数。`src/colors/reach.ts:45-47` 仍要用 `lch`、`bandAt`。不要连带删掉它们。

## 4 · 默认 Deflate 带入了当前写入路径不会选中的编码器

`crates/kinshoko-core/Cargo.toml:87,115` 已直接启用 flate2 默认后端，又给 zip 开了总开关 `deflate`。`Cargo.lock:7516-7529,7557-7565` 显示 `zip 2.4.2 → zopfli 0.8.3 → bumpalo 3.20.3`。实际路径如下。

- `crates/kinshoko-core/src/package/writer.rs:111-122,179-180` 只指定方法，`crates/kinshoko-core/src/diagnostics/run_log.rs:268-271` 用默认选项，`crates/kinshoko-core/src/reference_groups/package.rs:358-380` 用 Stored。全仓 Rust 无 `.compression_level(...)` 或 `.with_zopfli_buffer(...)`。
- 锁定的 `zip-2.4.2/Cargo.toml:78-87,151-154` 让 `deflate` 同开两个编码器，`deflate-miniz` 也会回到 `deflate`。其 `zip-2.4.2/src/write.rs:1660-1680,1706` 只在级别高于 `Compression::best()` 时进入 Zopfli。已锁定的 `flate2-1.1.10/src/lib.rs:253-254,264-266` 给出上限 9、默认 6。

```diff
-zip = { version = "2", default-features = false, features = ["deflate"] }
+zip = { version = "2", default-features = false, features = ["flate2", "deflate-flate2"] }
```

两个 feature 都保留，前者激活可选依赖，后者编入 Deflate 路径。保留第 87 行 `flate2 = "1"` 提供 Rust 后端。在副本重新解析根锁后，Windows 图少上述两个包，`zip 2.4.2` 保留 `_deflate-any,deflate-flate2,flate2`。锁里仍有其他目标所需的 bumpalo（`Cargo.lock:6318`）。Linux 上 `cargo test -p kinshoko-core --locked --lib package::` 通过 60 项，包括 `crates/kinshoko-core/src/package/tests.rs:61,107` 的压缩方法往返与 ZIP64。

独立的 `tools/downscale-probe/Cargo.toml:20` 也可用同一替换。该工具的 `tools/downscale-probe/src/report.rs:175-177` 同样未设级别。工具另带锁（`tools/downscale-probe/Cargo.lock:3546,3575`），只改核心不会消除它自己开启的特性。若跟进，分别重算工具锁并跑 `cargo test --locked --manifest-path tools/downscale-probe/Cargo.toml`。上述 60 项不含工具测试。

## 5 · Windows 无人调用的自启插件仍会执行 setup

**可先独立删除** `src-tauri/Cargo.toml:53` 的 `auto-launch = "0.6"`。壳没有直接使用该 crate。`Cargo.lock:2687,5420-5425` 有两条边，单删第一条后目标图仍为 398 个包。

**进一步减少初始化**。Windows 在 `src-tauri/src/shell.rs:89-95,205-210` 走 `Startup`，注册表写入在 `src-tauri/src/shell/windows_autostart.rs:92-101`。插件扩展与唯一的 `app.autolaunch()` 均在非 Windows 分支（`src-tauri/src/shell.rs:16-17,211-217`）。`src-tauri/capabilities/default.json:6-10`、`src-tauri/capabilities/desktop.json:6`、`src-tauri/capabilities/main-window.json:6-10` 均未授予 autostart 命令，前端也没有对应调用。可是 `src-tauri/src/lib.rs:101-107` 无条件注册插件，`tauri-plugin-autostart-2.7.0/src/lib.rs:220-236,269-272` 每次初始化都要取当前 EXE 路径、构造管理器并登记状态。

将 `src-tauri/Cargo.toml:31` 移到新增的非 Windows 表，删除第 53 行，保留原有 Windows 表。将 `src-tauri/src/lib.rs:65` 开始的链暂存为 `builder`，在第 101 行结束，再接回原来的 setup。保留单实例、数据目录及其他插件的顺序。

```toml
[target.'cfg(not(windows))'.dependencies]
tauri-plugin-autostart = "2"
```

```diff
-    let app = builder
+    let builder = builder
@@
-        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
-        .plugin(
-            tauri_plugin_autostart::Builder::new()
-                .arg(shell::AUTOSTART_ARG)
-                .build(),
-        )
+        .plugin(tauri_plugin_global_shortcut::Builder::new().build());
+    #[cfg(not(windows))]
+    let builder = builder.plugin(
+        tauri_plugin_autostart::Builder::new()
+            .arg(shell::AUTOSTART_ARG)
+            .build(),
+    );
+    let app = builder
         .setup(move |app| {
```

独立对照为 398 → 395，消失的是 `tauri-plugin-autostart 2.7.0`、`auto-launch 0.6.0`、`os_info 3.15.0`。保留 `src-tauri/src/lib.rs:122-130` 的 `--autostart` 判断。Windows release 需验证正常启动显示主窗、登录自启只驻留、系统禁用后同步不覆盖用户选择。调试模式会跳过注册（`src-tauri/src/shell.rs:193-195`）。

## 6 · Windows 更新器单独拉入第二版 zip

`src-tauri/Cargo.toml:40` 使用插件默认特性。`Cargo.lock:2748,5507-5508,5536,7516-7517,7533-7534` 可追到核心的 zip 2.4.2 和更新器的 zip 4.6.1。两版均在 Windows 普通依赖图中。发布工作流 `.github/workflows/release.yml:128-134` 将 `*-setup.exe` 和签名交给 `scripts/release/latest-json.mjs:19-28`，两个 Windows 键都指向该安装包。`src-tauri/src/updater/tests.rs:82` 的模拟下载也是 EXE。

`tauri-plugin-updater-2.13.1/Cargo.toml:62-79,192-195` 显示默认开启 zip，`tauri-plugin-updater-2.13.1/src/updater.rs:1050-1057,1069-1075` 中只有 ZIP 分流需要这个 feature，直接 EXE 路径保留。若正式和测试通道均保证只发原始安装包，删第 40 行并将下列行分别并入对应表（不要重复声明表）。

```toml
[target.'cfg(windows)'.dependencies]
tauri-plugin-updater = { version = "2", default-features = false, features = ["rustls-tls", "system-proxy"] }

[target.'cfg(not(windows))'.dependencies]
tauri-plugin-updater = "2"
```

单独改动后 398 → 397，只少 zip 4.6.1。与第 4、5 项合用为 **398 → 392**。非 Windows 保持默认特性，对照实验的根锁仍记录两版。此项会失去 Windows ZIP 更新能力，当前脚本只能证明当前格式。须在两条通道上走完签名验证与被动安装再采用，若需兼容 ZIP 更新则保留现状。切勿强改核心 ZIP 版本或删除签名校验。

## 7 · 两个可量化的编译开销

### 图标聚合入口

`package.json:27-28,43,45` 锁定 Kubai、Lucide、Rolldown 1.2.12 和 Vite 8.3.3。`src/desktop/PinMenuSlot.tsx:12-13` 同时从两个聚合入口导入。Lucide 在 `src/library/ImportCards.tsx:4`、`src/viewer/ViewerParts.tsx:10` 也有实际消费者，`src/ui/icons.guard.test.ts:19-27` 记录了缺失图标。保留依赖和现有导入，只在 `vite.config.ts:24-28` 的现有选项内加入一行。

```diff
     rolldownOptions: {
+      experimental: { lazyBarrel: true },
       input: Object.fromEntries(
```

用 Vite 的 `transform` 钩子收集模块 ID，比对两次集合。6,368 → 1,802，减少 71.7%。差集含 lucide-react 1,864、kubai-icons 1,342、kubai-icons-react 1,342，其余 18。两次输出块的 `Object.keys(chunk.modules)` 排序后均为同一份 1,604 项清单。单独开启时 JS 总量反而增加 22 B，文件哈希有变化，不能计入瘦身。

Linux 固定一个 CPU，每次独立 Node 进程，开关各五次，按 `process.cpuUsage` 的用户态和内核态之和取中位数，**4.131 → 3.270 CPU 秒**（约少 20.8%）。这一组取进程 CPU 时间，不据此推算 CI 实际耗时。复测可将下列脚本存到验证副本根目录，用 `taskset -c 3 node measure.mjs 0` 和 `taskset -c 3 node measure.mjs 1`（换成本机可用的同一核心，顺序为 0 1 1 0 1 0 0 1 0 1）。这是实验选项，升级 Rolldown 时复查。采用前应验证三页及设置、订阅、还原度实验的按需加载。

```js
import { build } from "vite";
const lazyBarrel = process.argv[2] === "1";
const start = process.cpuUsage();
const out = await build({
  logLevel: "silent",
  build: { outDir: lazyBarrel ? "lazy" : "eager", rolldownOptions: { experimental: { lazyBarrel } } },
});
const { user, system } = process.cpuUsage(start);
const ids = out.output.flatMap(x => Object.keys(x.modules ?? {})).sort();
console.log(lazyBarrel, ids.length, (user + system) / 1e6);
```

### 为尚未接线的三个核心模块保留测试入口

`crates/kinshoko-core/src/lib.rs:6,23,40` 无条件公开三个模块。应用壳、其他工作区成员和工具没有接入这三条业务路径。`docs/v1.4/backend-to-ui-wiring-blueprint.md:43,68,100,127,172` 已列出后续消费者和回归计划。不能按孤儿文件整目录删除。尤其 `crates/kinshoko-core/src/ai/mod.rs:275-280`、`crates/kinshoko-core/src/ai/session.rs:540-546` 和 `crates/kinshoko-core/src/visual_search/session.rs:451-455` 会用路径或 `include!` 引入测试。

若接线前需缩短普通开发编译，可在 `crates/kinshoko-core/Cargo.toml:133` 后追加特性，并原位标注三行模块声明。

```toml
[features]
preview = []
```

```rust
#[cfg(any(test, feature = "preview"))]
pub mod ai;
#[cfg(any(test, feature = "preview"))]
pub mod onboarding;
#[cfg(any(test, feature = "preview"))]
pub mod visual_search;
```

副本分别执行 `cargo check --locked -p kinshoko-core --lib` 和追加 `--features preview` 的同一命令。两次均成功。关闭 preview 时另跑 `cargo check --locked -p kinshoko-core --all-targets` 通过，仍有 ts-rs 解析 serde 属性的警告。比较 rustc 的 `.d` 文件中 `crates/kinshoko-core/src/**/*.rs` 的去重集合，开启时 400，关闭时 382，差集恰为 ai 10、onboarding 2、visual_search 6。对应 Linux 调试 `.rmeta` 为 26,152,951 → 25,484,518 B。这是编译中间文件，不代表发行版 EXE 差额。

此改动收窄默认 Rust API。外部集成测试不会继承库的 `cfg(test)`，需要时显式启用 feature。接线 PR 应先启用或移除对应门控，若即将接入可直接跳过本项。`crates/kinshoko-core/src/subscription/pixiv/account.rs:433,438` 仍使用 DPAPI，不得顺带移除它。

## 8 · 独立钉图工具的锁仍指向旧工作区版本

`Cargo.toml:3-8` 排除了 tools，工作区版本为 1.3.1。`tools/pin-frame-check/Cargo.toml:10-12` 用路径依赖三个成员，`tools/pin-frame-check/Cargo.lock:640-641,970-971,978-979` 却均记录 1.0.0-beta.6。仅在独立解析该工具时触发，与主程序包体无关。下列第一条在原提交返回 101，Cargo 报锁需要更新。副本执行第二条后，第三条返回 0。

```sh
cargo tree --locked --manifest-path tools/pin-frame-check/Cargo.toml --target x86_64-pc-windows-msvc
cargo tree --manifest-path tools/pin-frame-check/Cargo.toml --target x86_64-pc-windows-msvc
cargo tree --offline --locked --manifest-path tools/pin-frame-check/Cargo.toml --target x86_64-pc-windows-msvc
```

只审阅并提交该工具的 Cargo.lock。不能手改三处版本号，解析还补入了 kinshoko-dpapi、jiff、md-5、tempfile 等依赖。没有运行会操作真实鼠标键盘的工具。

## 复核口径与不可合并项

- 从 `Cargo.toml:1-5` 的六个成员、`tools/{downscale-probe,pin-frame-check,pixiv-net-bench}/Cargo.toml` 及两个 npm 项目出发，交叉核对生产入口、测试、配置、工作线程和动态导入。根 `package.json:23-48` 未发现可直接删除的依赖。例如 `src/ipc/handwrittenMirror.guard.test.ts:3`、`src/ui/icons.guard.test.ts:1`、`scripts/check-workflow-pins.mjs:8` 分别使用 rolldown、postcss、yaml。根锁按包名归组为 185 个名字，没有同名多版本。原型 `design/prototype/reference-browser/package-lock.json:901-917,968-970,1159-1167,1237-1245` 的 picomatch 2.3.2 与 4.0.7 分属 micromatch 的 ^2 和 Vite 的 ^4 请求，不进入主应用。不要用 overrides 强并。
- Windows 普通和构建依赖合计有 22 个同名多版本组。除第 6 项外，未找到可无条件合并的组。`crates/kinshoko-core/Cargo.toml:95-96`、`Cargo.lock:2333,2734,3067-3078` 的 moxcms 0.8.1 和 0.9.1 均在普通图，image 0.25.10 要求 0.8 系，核心直接要求 0.9.1，不能仅改锁。`crates/kinshoko-core/Cargo.toml:113`、`crates/kinshoko-tagger/Cargo.toml:14`、`Cargo.lock:2745,3702-3709` 的 ureq 2.12.1 和 3.4.2 在只保留普通边时只剩 2.12.1，不能据此声称 EXE 内置了两套 ureq。
- `src/main.tsx:15-16,24-25` 的实验页和性能探针、`src/library/stroke/strokePainter.ts:48` 的 Worker 都有入口。未确认有可直接删除的整份业务源码文件。打包输出未列出某模块，还要排查纯类型、重导出、测试与条件编译。

以下为基线复查命令。实测环境为 Linux、Node 24.22.3、npm 11.19.1、Rust 1.100.1。更改清单后先在副本执行一次不带 `--locked` 的 tree 生成锁差异，再按相同目标复核。统计单位为去重的包名和版本，包含构建依赖，排除 dev。未构建 Windows 安装包或计时原生启动。

```sh
npm ci
npm run vite:build
npm run check -- note-error.styles layers.styles colors/ settings/Backup entries/windows.guard styles/tokens shell/Inspector
find dist -type f -printf '%s\n' | awk '{n+=$1} END {print NR, n}'
cargo tree --locked -p kinshoko --target x86_64-pc-windows-msvc -e normal,build -d
cargo tree --locked -p kinshoko --target x86_64-pc-windows-msvc -e normal,build --prefix none -f '{p}' \
  | awk '{print $1,$2}' | sort -u | wc -l
cargo tree --locked -p kinshoko --target x86_64-pc-windows-msvc -e normal -i zip@4.6.1
```
