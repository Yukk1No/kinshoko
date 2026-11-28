# Kinshoko #737 订阅页可点击交互原型（Neon）

本目录为针对 [Issue #737](https://github.com/Yukk1No/kinshoko/issues/737)（Part of #738、Parent #730）的独立高保真可点击原型，完全复用主工程真实外壳（`App`、`Wall`、`Viewer`、`SaveDestinationDialog`、`CreateLibraryDialog`、`ArtistSettingsDialog`、`InspectorResizer`、`Menu`、`Dock`、`Toast`、`src/styles/tokens.css`），不改动 `src/`、`src-tauri/` 及根工程配置。

## 核心设计落地

- **方案 C（二维正交状态 + 高频单向联动 + 触点分层）**：卡片左下角仅展示本地入库状态（统一 `--scrim-label` + `--on-solid` 材质），右下角为 pixiv 收藏红心 + 收图快捷钮（桌面悬浮/键盘 `:focus-within` 可达，多选态下自动隐藏）。
- **Q1 取消 pixiv 收藏**：绝不删除本地图库文件，Toast 仅提示「图库里的图仍保留」与「撤销」。
- **Q2 次级菜单补齐**：详情面板「⋯」菜单与右键菜单均提供「仅在 pixiv 收藏」「再收一次（`again: true`）」「收到别处…」「在图库里查看」。
- **Q3 多页叠放与托盘解耦**：单机选整摞、再点击/双击/点张数进入原位托盘并演示先测量后展开的加载态；托盘第 1 页与封面整摞操作彻底解耦。
- **Q4 榜单 / 收藏与安全模式**：我的收藏保留「公开 | 非公开」分段并增加轻量「仅看未收」筛选；榜单补齐 `#739` 库根选择器（同名路径消歧、离线禁用、末尾「新建图库…」）并接入真实 `safeMode`。
- **Q5 查看器两格分治与锚点接管**：单页/多页查看器 Dock 分治作品级收藏与当前页入库，已收勾形格点击弹出向上菜单并支持真正跳转到工作区参考图查看器；打开查看器时卸载右下角 `AccountFloat`，将通知锚点置于 Dock 上方并拦截 `Ctrl+C` 复制报错。
- **ADR-0016 与批量队列**：首次/离线保存目标弹窗取消时原子中止两套操作；批量队列独立挂载于 `.k-task-cards`，429/登录失效时熔断并以精确剩余快照重跑。

## 本地启动与单 HTML 打包

在仓库根目录执行：

```bash
# 启动本地开发预览服务器（http://127.0.0.1:1437）
npx vite --config design/prototype/subscriptions-737/vite.config.ts

# 构建并打包为可离线直接打开的单个 HTML 文件
npx vite build --config design/prototype/subscriptions-737/vite.config.ts
node design/prototype/subscriptions-737/inline.mjs
# 产物位于 design/prototype/subscriptions-737/dist/subscriptions-737-prototype.html
```

## 样本数据矩阵

- **图库**：`L1`（精修参考）、`L2`/`L3`（同名「灵感素材」，测试 `libraryPathHint` 消歧）、`L4`（离线「旧归档」）。
- **关键作品样本**：`W1`–`W4`（2×2 状态四象限）、`W5`（5 页未测量尺寸）、`W6`（4 页已收 2/4）、`W7`（动图禁止入库）、`W8`（原图下载失败，半成功重试收图）、`W9`（pixiv 收藏失败，半成功重试收藏）、`W10`（触发 429 熔断）、`W11`/`W12`（R-18 随真实 `safeMode` 显隐）、`W13`–`W24`（覆盖推荐、日/周/月榜、公开/非公开收藏、画师漫画等）。
