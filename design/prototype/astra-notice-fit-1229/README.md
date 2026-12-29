# 一次性原型 · 窄窗中的轻提示

问题是怎样保留失败原因和撤销，让下一次纠错仍能点到正确的控件。只在独立副本内将本目录的 `src/ui/` 覆盖到对应版本，原应用入口、业务代码、文案与按钮不改。对照用原样生产入口，唯一替换的外部依赖是 Tauri IPC 与缩略图。不要把本目录并入应用。

| 场景 | 未修改 | 原型 |
| --- | --- | --- |
| 英文普通目录错误 | [#1547](evidence/welcome-welcome-640-light.png) | [顶部](evidence/welcome-welcome-fit-640-light.png) |
| 重复错误，F6 后两次 Tab | [展开](evidence/welcome-welcome-640-light-repeat.png) | [展开](evidence/welcome-welcome-fit-640-light-repeat.png) |
| 冻结全选第二块失败 | [#1548](evidence/frozen-folder-640-light.png) | [并列保留两张卡](evidence/frozen-folder-fit-640-light.png) |

## 快速复验

在云端装有 Node 24、系统 Chromium、Playwright 1.62.1 的项目副本中使用。脚本只在内存里模拟调用。所有页面请求交给 Playwright 拦截并读取本次构建产物，无服务器、无真实图库。不含原生窗口、Windows WebView2、后端落盘或无障碍读屏器验证。

```sh
npm ci --ignore-scripts --no-fund --no-audit
git fetch --no-tags origin refs/pull/1547/head refs/pull/1548/head refs/pull/1554/head refs/heads/main
cd design/prototype/astra-notice-fit-1229
export NOTICE_TMP="$(mktemp -d)" EVIDENCE="$(mktemp -d)"
node build.mjs welcome folder welcome-fit folder-fit
node red.mjs       # 指定原版预期退出 1
node red.mjs -fit  # 原型预期退出 0
node verify.mjs welcome:welcome-fit:640:light frozen:folder-fit:640:dark
```

`build.mjs` 固定完整 SHA。分支如已更新，需保证原提交在本地可读。默认 Chromium 路径 /usr/bin/chromium，可用 CHROMIUM 指定。Playwright 由 Node 解析，云端预装。每个键在 NOTICE_TMP 内单独解包，后缀 -fit 仅覆盖此目录下的原型源码。关闭浏览器即清除本轮模拟状态。
