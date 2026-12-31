# P12 · Kinshoko 前端渲染、内存与无障碍审计

2026-12-31（北京时间）　基线 `origin/main` · `c4b4cb0b27ad2cf9302c26cc109f110b93df9025`　目标平台 Windows WebView2，Chromium 131。

**建议先修订阅页的账本交接，再缩短收藏版本表与翻页序列的寿命。** 追加作品时，“正在收”可能先于账本重读结束。长时间浏览的主要可证增长来自已读数据、布局及按作品保存的状态。图片墙已做窗口化，不能用图片总数乘单张解码大小来推算进程内存。键盘侧优先保证查看器返回后仍能用方向键，以及一次按住只触发一次离散动作。

本文只给审计结论。排名按用户操作出错的代价、受影响入口、触发频率和规模排序，同档内优先列出有可执行证据的项。每项代码是按注释标出替换位置的局部修复草案，省略导入、类型透传和未变逻辑，跨文件片段需分别放回原函数，未改产品代码。验收是后续实现应满足的条件。所有行号相对上面的提交，命令从仓库根目录运行。保留现有布局、配色、动效、快捷键键位和安全模式边界。

## 一张图看更新传播

```text
mount → StrictMode → ErrorBoundary → TipProvider → RuntimeProvider → App → ToastProvider / PaneOpenContext → memo(MainWindow)
  ├─ LibraryPresence → workspaceStatusMirror → hasProviders
  ├─ 设置快照 / 安全模式 / 导航 / ArtistJump（账号会话）
  │   ├─ memo(RecoverableWorkspace) → LibraryWorkspace → WorkspaceWall → Wall
  │   │   └─ useWallResults / 选择投影 → MasonryWall → WallCard
  │   └─ SubscriptionSection → PixivHomeView → Feedback / Collect → HomeCanvas
  │       └─ HeldViews → FeedWall → FeedContent → WallView → PixivWall
  │           └─ usePixivTray / usePixivViewing → MasonryWall → 卡片或托盘页
  └─ 设置、恢复、通知等独立边界
两墙的查看器 → ViewerShell；截图预览也复用这个外壳
独立入口 → capture / desktop-menu / fidelity-gate（动态加载）
```

- 入口见 `src/entries/windows.ts:21-32`、`src/main.tsx:15-31`、`src/entries/bootstrap.tsx:47-57`。开发时 StrictMode 重放应与生产提交数分开。主树见 `src/App.tsx:72-104,287-385,422-479,502-504`、`src/workspace/LibraryWorkspace.tsx:195-196,397-445,476-492,620-624`、`src/workspace/WorkspacePanes.tsx:24-36`。上图按数据流折叠了中间组件。翻页修订由 LibraryPresence 投影成布尔值，切订阅时资料库工作区可隐藏保留。父组件执行、子组件执行、DOM 修改要分别计数。
- 订阅树见 `src/pixiv/PixivHome.tsx:51,91-108,383-419`、`src/pixiv/HeldViews.tsx:51-73,85-98`、`src/pixiv/FeedView.tsx:31-49,70-89,108`。去过的关注、推荐、名录等按 keep 保留，离场页有 inert、aria-hidden 和 memo。保留滚动位置有明确目的，仍在内存中的数据按各流累加。active 关闭触底入口，已发请求仍可入账。切安全范围时不能简单冻结旧画面。
- 全局扫描口径为 `src/**` 中 717 个 .ts/.tsx 文件，剔除 .d.ts、bindings/、test/ 目录和名称含 .test.、.fixtures.、.stories. 的文件，另读相关样式、绑定与测试。未见 Zustand 接入。21 处 `useSyncExternalStore(` 调用包含通用 Hook，数量不等于挂载实例数。`src/ipc/backendMirror.ts:96-108,237-268` 按键持有快照，最后退订删除、使迟到结果失效。`src/ipc/useBackendMirror.ts:16-38,60-103` 单键读全快照，多键增减订阅、支持 select 和 Object.is 复用，单次取快照仍遍历键。`src/library/fileDrag.ts:60-73` 已按目标与布尔值切片，`src/workspace/useWallChoice.ts:15-36` 还处理冻结选择。大选区看 `src/wall/useWallSelectAll.ts:57-84,129-165`，不能用全量复制替代现有冻结路径。
- 模态框沿用 `src/ui/DialogShell.tsx:91-128,152-160` 的标题、初始焦点与确认框取消焦点。查看器入口聚焦、隐藏工具栏时回收焦点、退场 inert 见 `src/viewer/ViewerShell.tsx:99,165,250-255,298-300`。本次集中在跨虚拟窗口及局部控件的缺口。

## 万张图长驻走势

附录 A 在 Node 24.22.3 用真实的 appendPage、projectItems、masonry、mountWindow、visible 跑三次独立进程。每次追加 20 批 × 500 张**合成尺寸记录**，1440 × 900 视口，每步 450 px，换事件循环后主动 GC，避免 WeakRef 在当前任务中保活旧前缀。表中为各进程相对自身空跑起点的 heapUsed 增量范围。可见候选峰值包含预挂载区，取截至该阶段的累计最大值。

| 阶段 | 索引块 | 可见候选峰值 | JS 堆增量 MiB |
|---|---:|---:|---:|
| 1,000 张 | 2 | 102 | 0.42–0.47 |
| 5,000 张 | 10 | 103 | 1.83–1.88 |
| 10,000 张 | 20 | 104 | 3.52–3.57 |
| 固定 10,000 张再扫 1 / 2 / 3 轮 | 20 | 同一布局 | 3.51–3.57 / 3.53–3.58 / 3.53–3.59 |

**解释。** 这组输入下，增加分页时几何与索引约线性增长，停止追加后回扫接近平稳。测量不含 React Fiber、DOM、IPC 载荷、原图、GPU、ArrayBuffer 外部存储，也没有跑真实 WebView2。104 不是硬上限。布局还为每格保留 3 个 Float64，单份万格约 240,000 字节。实际卡片包含占位内容与来源，叠放的图集还有子页。

| 路径 | 保留范围与释放点 |
|---|---|
| 数据与布局 | `src/wall/useWallPages.ts:281-306` 普通连续页追加。`src/wall/core/wallPages.ts:4-15,41-49,54-81` 用 WeakRef 证明前缀，仍保留当前 ids、input、分块位置表。`src/wall/core/layout.ts:188-191,254-274,289-301` 复制列索引与盒数组，按输入弱键保留最近两种布局。追加时存在新旧数组并存峰值。 |
| 渲染与预取 | `src/wall/core/types.ts:7-13`、`src/wall/core/mountWindow.ts:5-24`、`src/wall/core/MasonryWall.tsx:364-389,445-497` 按 256 px 分块，默认余量 700 px，单段额外保留上次打开项与动效项，提交后替换节点缓存。`src/wall/wallShared.ts:33-35`、`src/wall/usePrefetchThumbnails.ts:17-35`、`src/wall/prefetch.ts:17-63` 取前方 1600 px 至多 48 个候选，默认并发 4，受限时 1，记 1500 个地址。dispose 清队列，已启动的 decode 仍可结束。 |
| 查看器与色卡 | `src/viewer/useViewerSource.ts:62-91,100-108` 等待在途图，缩放停 120 ms 换源，保留替身。`src/library/usePalette.ts:5-17,34-52` 记 300 份色卡，解绑回调。`src/pixiv/pageSizes.ts:9-26,45-64,143-145` 按 128 件作品和单个 imageCache 的 256 份尺寸计，单件页数仍影响体积。 |
| ObjectURL | 两处创建。`src/library/SealedImportPreview.tsx:13,39-60,83-134,165-178` 串行读、可见性复查、最多 24 个 URL，离开视口先移 src 再 revoke，隐藏、关闭与卸载清理。所有占位 img 仍随条目数增长。实验窗见第 20 项。 |
| ImageBitmap 与 GPU | `src/library/stroke/stroke.worker.ts:5-12` 转移所有权，`src/library/stroke/strokePainter.ts:3-8,18-44,71-84` 缓存 64 幅，逐出 close，撤单不转移所有权。`src/library/stroke/ColorStroke.tsx:198-212` 同步画入画布。`src/wall/exit/peelGl.ts:51-65,211-236` 有上下文丢失处理、纹理和缓冲释放、画布清零。 |
| 观察与监听 | 40 处 new ResizeObserver、114 处 .addEventListener、88 处 .removeEventListener，按源码出现次数统计。差值不能作泄漏数。`src/desktop/captureSources.ts:149-195` 采样空闲 5 秒断开，`src/ipc/fileDrop.ts:57-73,177-192` 用 signal，`src/ui/dialogOrigin.ts:146-153` 随窗口，`src/wall/core/useWallReflow.ts:186-199` 与 `src/viewer/ViewerFlight.tsx:150-161` 成对清理。共享滚动观察器见第 18 项。 |

**真实窗口复核方案（本次未执行）。** 固定版本、DPR、视口和同一批素材，先记录空闲基线。分 1k、5k、10k 采样，每次等预取与动画结束，用相同 GC 条件记录 heap、ArrayBuffer、Detached 节点、进程私有内存和 GPU。固定数据回扫三轮，再做开关查看器、取色、切流、切回空页各十轮。按存活对象的保留路径区分挂载墙、会话表、未决回调和浏览器缓存。只有相同数据与空闲条件下不断增加且有稳定持有链才判定泄漏。另用 NVDA 记录打开、翻页、关闭、继续方向导航的焦点与读出内容。

## Top 20 · 按影响排列

### 01　追加作品时保住正在重读的账本页

**复现。** 只有一面墙持有 A，收图后重读 A 尚未完成，此时下一页 B 到达。附录 B 固定 refreshing 为真，旧顺序下 refresh 已完成，先续持再交还则仍等待。

**定位。** `src/pixiv/FeedView.tsx:41-44` 每次 batches 改变，React 先调用旧清理。`src/pixiv/useCollectedPages.ts:138-179,181-191` 在 owners 归零时删除页、settle 所有等待者，随后重建索引。`src/pixiv/useCollect.ts:237-241` 据此放下忙态。即使 React 合并更新、底层镜像未退订，等待者也已被放行。

**修复。** 在 FeedWall 用一份所有权交接旧批次，卸载再做最终释放。只在原批次完整保留的普通追加路径交叠，替换流沿用原顺序，保留重叠页裁决规则。

```ts
type Batches = typeof state.batches;
const held = useRef<{ pages: Batches; release: () => void } | null>(null);
useEffect(() => {
  const old = held.current;
  const pages = state.batches;
  const append = old && pages.length > old.pages.length &&
    old.pages.every((p, i) => p === pages[i]);
  if (!append) old?.release();
  const release = track(pages);
  if (append) old?.release();
  held.current = { pages, release };
}, [state.batches, track]);
useEffect(() => () => {
  held.current?.release();
  held.current = null;
}, []);
```

**验收。** 追加不提前结束 A，也不发布临时空索引。A 真正完成、最后持有者离开时各只结算一次。保留 `src/pixiv/useCollectedPages.test.tsx:107-150` 的旧快照与顺序测试。

### 02　收藏读取序号只跨越仍在途的请求

**复现。** 对同一反馈实例顺序接受一万件不同的未收藏作品，附录 C 得到 10,000 个 lastChange 键，未执行任何收藏写入。离开作品流时反馈实例仍可能活着。

**定位。** `src/pixiv/PixivHome.tsx:91-102` 把反馈放在 HomeCanvas 之上。`src/pixiv/usePixivFeed.ts:102-112,153-159` 每个网络页开始一次读取。`src/pixiv/useFeedback.ts:79-107,136-140` 为每个接纳的 id 和成功写入存序号，无删除路径。该表只用于拦截旧回包，不能按容量随意淘汰。

**修复。** 每次读取取得一次性令牌。没有未完成读取时清掉序号，保留真正的收藏覆盖、可见性和撤销数据。将原返回函数体命名为 accept，成功、失败与代次过期都归还令牌。

```ts
const reads = useRef(new Set<number>());
// beginBookmarkRead 内，在生成 read 后
reads.current.add(read);
const finish = () => {
  if (reads.current.delete(read) && !reads.current.size) lastChange.current.clear();
};
return Object.assign((works: readonly PixivWork[], privacy?: boolean) => {
  if (!reads.current.has(read)) return;
  try { accept(works, privacy); } finally { finish(); }
}, { finish });
// setBookmark 写成时替换原 set，序号继续递增
const stamp = ++sequence.current;
if (reads.current.size) lastChange.current.set(work.id, stamp);
// usePixivFeed 的原 request.then(成功, 失败) 两支均须收尾
// 在该 then 返回的 Promise 上接 .finally(() => applyBookmarks?.finish())
```

**验收。** 串行翻完表归零。A 早发晚到、B 后发先到、期间有写入时仍以新值为准。人工悬挂请求时表仍可增长，监控最老请求年龄。覆盖 `src/pixiv/PixivCollect.hearts.test.tsx:174-191,289-316`。

### 03　关着查看器时不展开所有作品的所有页

**复现。** 订阅墙上只滚动，不打开查看器。每次 sections 更新都展开全部 work.pages。若有 1,000 件各 10 页，每次生成 10,000 个 ViewedPage 和对应 hostId 表达式，托盘关闭也一样。

**定位。** `src/pixiv/PixivWall.tsx:118-146` 总是调用 `src/pixiv/usePixivViewing.ts:29-56,71-85`。viewing 判空在 flatMap 之后。菜单的 openWork 也依赖完整序列，所以单独在 flatMap 前返回空数组会破坏入口。

**修复。** 用是否正在查看作为布尔依赖。菜单只查作品所在的首个可用段，沿用现有 open 和 index 回退，不把页码放进序列依赖。

```ts
const showing = active && viewing !== null;
const sequence = useMemo<ViewedPage[]>(() => {
  if (!showing) return [];
  return sections.flatMap(s => s.works.flatMap(work => {
    const hostId = `${s.key}:${work.id}`;
    return work.pages.map((_, page) => ({ hostId, work, page }));
  }));
}, [showing, sections]);
const openWork = useCallback((work: PixivWork, page = 0) => {
  const s = sections.find(s => s.works.some(w => w.id === work.id && w.pages[page]));
  if (s) open(`${s.key}:${work.id}`, page);
}, [sections, open]);
```

**验收。** 关闭时序列长度为零，打开后核对首屏延迟、跨段顺序、末尾预读、同作品多处出现及安全模式立即关图。若入口需要稳定引用，用现有 live 保存 sections 供回调读取。

### 04　关查看器时等虚拟卡片挂载再归还焦点

**复现。** 在按 sections 渲染的墙上打开作品，连续翻过几屏再返回。目标在当前挂载范围外时，第一次提交找不到 DOM。单段的 lastOpened 保留机制不能覆盖全部路径，资料库删除后的接替项也可能与原 id 不同。

**定位。** `src/pixiv/PixivWall.tsx:237-256`、`src/wall/core/MasonryWall.tsx:364-373,468-497` 区分单段与多段。`src/wall/core/useWallInteractions.ts:107-129,320-334` 在 syncMount 前清空 returnTo，随后立即查询。`src/wall/core/useWallViewport.ts:165-173` 只安排 setMount。`src/wall/Wall.tsx:473-474` 还会映射封面和接替项。

**修复。** 用一次性 ref 跨过 syncMount 的提交。下段接在原布局 effect 的滚动逻辑之后，替换立即 focus。卸载自然丢弃 ref，外部暂停或目标消失时清空。

```ts
// Hook 顶层
const retryFocus = useRef<string | null>(null);
// 原 effect 开始处，用下列取值替换原 id 读取
const retry = retryFocus.current;
retryFocus.current = null;
let scheduled = false;
const id = state.returnTo ?? retry;
state.returnTo = null;
if (!id || !el || suspended) return;
// 原 position、box 查询与滚动逻辑保持，把原 syncMount(el) 改为
// scheduled = syncMount(el)，内部窗口相同时返回 false，setMount 后返回 true
if (!box || el.closest("[inert],[hidden]")) return;
const active = el.ownerDocument.activeElement;
if (id === retry && active !== el.ownerDocument.body && active !== el) return;
const node = findWallItem(el, id);
if (node) node.focus({ preventScroll: true });
else if (retry !== id && scheduled) retryFocus.current = id;
```

**验收。** 原地返回、跨屏、删除后返回、弹窗接管、空墙各试一次。跨屏目标挂载后按方向键能继续。把 `src/wall/core/useWallInteractions.ts:89` 中 syncMount 参数的返回类型同步改成 boolean，确保只有新挂载提交能触发补偿。

### 05　长按离散快捷键只执行一次

**复现。** 按住 Ctrl+B，主窗口在每次 repeat 取反。焦点在资料库卡片时按住 P，重复事件可以再次调用 pin。F1 只有系统把键交给页面时才测试。附录 D 实测这三项和 Ctrl+O 均接受 repeat。

**定位。** `src/keymap/registry.ts:79-92,123-141,183-190,219-225`，`src/shell/useMainPageKeymap.ts:23-26`，`src/wall/wallInteractions.ts:47-62`，`src/workspace/LibraryWorkspace.tsx:534-542`。查看器钉住、框选已有 ignoreRepeat，图片墙缺少同一限制。这里证明重复派发，未假定后端会生成重复钉图。

**修复。** 只改四条声明。若还需要抑制宿主在重复事件上的默认动作，在命中且作用域可用后消费重复事件，不扩大全局拦截范围。

```diff
   action: "main.importImages",
+  ignoreRepeat: true,
   action: "main.togglePane",
+  ignoreRepeat: true,
   action: "wall.pin",
+  ignoreRepeat: true,
   action: "wall.crop",
+  ignoreRepeat: true,
```

**验收。** 首按、五次重复、松开再按，动作计数应为 2。连续翻页、方向移动与缩放继续接受长按。保留 `src/keymap/KeymapRegistry.test.ts:281-306` 的对照。

### 06　墙内 Enter 和托盘 Esc 也遵守组合输入与单次消费

**复现。** 卡片收到已 preventDefault 或处于 IME 组合期的 Enter 仍会调用 activateById。托盘内先选页再按住 Esc，第一次可清选择，第二次 repeat 可继续关托盘。

**定位。** `src/wall/core/useWallInteractions.ts:374-408,485-525` 直接比较键值，Space 已防重复，Enter 和托盘 Escape 没有相同保护。`src/keymap/escape.ts:14-22` 和 `src/ui/composing.ts:4-7` 已有共用实现。`src/wall/core/boundary.test.ts:15-23` 限制跨层导入。

**修复。** 在已允许的 `src/keymap/registry.ts` 导出中性守卫（或显式登记共享守卫依赖）。保留 header、portal、角标按钮原分流。对 Esc 先调用 escapeKey 消费，再判重复，避免继续冒泡到浮动面板。

```ts
// registry.ts
export { escapeKey } from "./escape";
export { isImeComposing } from "./KeymapRegistry";
// itemKeyDown 首部
if (e.defaultPrevented || isImeComposing(e.nativeEvent)) return;
if (e.key === "Enter") {
  e.preventDefault();
  if (!e.repeat) activateById(id);
  return;
}
// handleWallKeyDown 原托盘分支
if (unmodified && e.key === "Escape" && curTray && curTrayIds.size) {
  if (!escapeKey(e, e.currentTarget) || e.repeat) return;
  if (!dropTraySelection()) {
    prepareTrayClose();
    curTray.onClose();
  }
  return;
}
```

**验收。** 测组合结束键码 229、已消费事件和长按。两次独立按 Esc 仍逐层退，Shift+方向键照常连选。无新增 window 监听。

### 07　关取色后释放上一张显示图

**复现。** 打开大图、开启取色并等加载完成，关闭取色，保持查看器打开再翻页。读取分支变成 null，但 React state 仍持有前一张 HTMLImageElement。

**定位。** `src/viewer/Viewer.tsx:88-103` 传入 displayUrl。`src/viewer/useEyedropper.ts:22-44,59-73` 只解绑 load/error，关闭、换图失败都没有清 picture。这里是额外保留一张，不能推成每次翻页泄漏一张。以 8000 × 6000 的 RGBA8 单面估算约 183 MiB，实际解码驻留由 WebView2 决定。

**修复。** 在 effect 切换时丢弃旧引用，清理只处理本次创建的离屏图。主舞台的图与替身保持不动。

```ts
useEffect(() => {
  setPicture(null);
  setDrop(null);
  if (!on) return;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => setPicture({ url, image });
  image.onerror = () => { setOn(false); failed.current(); };
  image.src = url;
  return () => {
    image.onload = image.onerror = null;
    image.removeAttribute("src");
  };
}, [on, url]);
```

**验收。** 取色关掉、A→B→A、读失败再开，旧色点不复现。堆快照里找不到从 picture 到旧图的强引用。移除 src 不保证取消已送出的原生请求。

### 08　预览测尺寸到期时同时解除 Image 回调

**复现。** 控制 6 张图不回 load 或 error，等 4 秒预算到期，再打开另一摞。逻辑槽位已释放，底层 Image 的事件回调依然存在。

**定位。** `src/pixiv/pageSizes.ts:76-97,110-124,147-168` 以 probe.promise 的完成归还槽位，超时或最后一个请求者释放时 resolve(null)。`src/pixiv/imageSize.ts:2-9` 不接收取消信号。PARALLEL 限制的是未结算的探测数，无法据此保证网络和解码都只有 6 个。

**修复。** 取消器属于共享 probe，在原有完成回调中终止，不能绑给某一个托盘。保留原来的计时与 running 增减位置。

```ts
// pump 内，替换原 probe.promise.then，仍只在这里归还一次槽
const io = new AbortController();
void probe.promise.then(() => {
  io.abort(); window.clearTimeout(timer); running--; pump();
});
void loadImageSize(src, io.signal).catch(() => null)
  .then(size => probe.resolve(size && size.width > 0 && size.height > 0 ? size : null));
// imageSize.ts，增加 signal: AbortSignal 参数，替换 Promise 内部
const img = new Image();
const cancel = () => finish(null);
function finish(size: { width: number; height: number } | null) {
  signal.removeEventListener("abort", cancel); img.onload = img.onerror = null;
  if (signal.aborted) img.removeAttribute("src");
  resolve(size);
}
if (signal.aborted) return cancel();
signal.addEventListener("abort", cancel, { once: true });
img.decoding = "async";
img.onload = () => finish({ width: img.naturalWidth, height: img.naturalHeight });
img.onerror = cancel; img.src = src;
```

**验收。** 两消费者退出一个时仍可共享，最后一个退出或超时后回调为空，迟到结果不二次扣槽。已有共享测试见 `src/pixiv/pageSizes.test.ts:25-49`。实际请求取消率需在 WebView2 单独观察。

### 09　主窗口只订阅已接受的设置与密度草稿

**复现。** 改一次标签显示设置，让提交暂时不返回。草稿和提交状态发布新对象，MainWindow 读到的 view、densityDraft 可以都未变。

**定位。** `src/shell/useShellSettings.ts:139-150,178-201,252-260` 在 refresh 里创建完整快照。`src/App.tsx:158-170,292,439` 根部订阅整个对象（提交字段见 `src/shell/settingsSubmitter.ts:32-38`），实际只消费两项，设置页仍需要错误与草稿。根重新执行不等于所有 memo 子树都重绘。

**修复。** 在 store 内维护一个引用稳定的主窗快照，在原 emit 之前更新。一次发布中同时读两项，保留现有提交序列。

```ts
const projectMain = () => ({
  view: snapshot.view,
  densityDraft: snapshot.densityDraft,
});
let main = projectMain();
const mainState = () => main;
// refresh 中，重建 snapshot 后、emit 前
if (main.view !== snapshot.view || main.densityDraft !== snapshot.densityDraft)
  main = projectMain();
// 将 mainState 与 state 并列导出，App.tsx 改用
const settingsState = useSyncExternalStore(shellSettingsStore.subscribe,
  shellSettingsStore.mainState);
```

**验收。** 只变 tagDraft 或 error 时 mainState 引用相等，设置页照常更新。密度草稿与成功回执仍立即生效。用 React Profiler 区分根提交和实际卡片提交。

### 10　订阅翻页去重只处理新页

**复现。** 连续读到 100 页，每页 100 件且无重复。按现有路径，仅为建立 seen 就重复枚举 495,000 个旧 id，另有拼平数组的成本。

**定位。** `src/pixiv/usePixivFeed.ts:45-52,109-149,161-175` 每次普通追加都 map 旧 works 构造 Set。已通过 busy 和 generation 串行、隔离回包，适合维护当前流的 id 索引。

**修复。** 在通过代次检查之后、setState 更新器外推进索引。预置首页与网络首页拼接时保留原 added、kept 优先级。空增量仍更新游标与页数。

```ts
const seenIds = useRef(new Set<string>());
// 重置 stream 的 layout effect 里，在 load 前执行
seenIds.current = new Set();
// 成功分支，已计算 prepend，进入 setState 前
const seen = seenIds.current;
if (prepend) for (const w of cached) seen.add(w.id);
const fresh = page.works.filter(w => {
  if (seen.has(w.id)) return false;
  seen.add(w.id);
  return true;
});
// prepend 分支仍用原 updated 和 kept，added 改用 fresh
// 普通分支删掉局部 seen 和 fresh，返回时复用空增量
const works = fresh.length ? [...s.works, ...fresh] : s.works;
```

**验收。** 跨页重复、页内重复、全重复、首屏已触碰后插入、失败重试、切账号后旧请求返回。为每条活动流多保留一个 O(N) Set，换取少建临时数组与 Set，须比较峰值和空闲堆。若内存预算更紧，先只做空增量复用。

### 11　左右方向键先查同高度的候选

**复现。** 附录 A 在 10,000 格第 5001 格向右一次，Proxy 统计 10,010 次数字下标读。每次按住右键都重新遍历盒数组。

**定位。** `src/wall/core/useWallInteractions.ts:395-405` 调用 `src/wall/core/neighbour.ts:87-121`，先分配 allAhead 与 aligned，再优先使用 aligned。`src/wall/core/layout.ts:375-394` 的逐列二分已经能给出覆盖当前高度的有序超集。

**修复。** 只替换水平候选收集，保留原有评分、EPS、同分顺序及无重叠时的全局回退。上、下分支另有托盘优先规则，保持不变。

```ts
const ahead = (i: number) => {
  const b = layout.boxes[i];
  return i !== from && (right ? b.x >= a.x + a.w - 1 : b.x + b.w <= a.x + 1);
};
const pool = visible(layout, a.y, a.y + a.h).filter(i => {
  const b = layout.boxes[i];
  return ahead(i) && overlaps(a.y, a.y + a.h, b.y, b.y + b.h);
});
if (!pool.length) {
  for (let i = 0; i < layout.boxes.length; i++) if (ahead(i)) pool.push(i);
}
// 接原来的空池判断和 stop / better 评分
```

**验收。** 附录 E 在内存中对照等价快路径，3 种宽度 × 普通、托盘、横带 × 200 格 × 左右，共 3,600 次结果一致。边列仍可能全扫。补测极窄、同高、跨段和正在重排时的方向键。

### 12　单选复用现成的位置索引

**复现。** 在万张图末尾普通单击，再按一次方向键。调用者已取得 target，仍进入 clickSelection，查目标和已有锚点各可扫描近万项。无 Shift 时锚点位置根本不会使用。

**定位。** `src/wall/core/useWallInteractions.ts:239-261`、`src/ui/selectionModel.ts:22-47`、`src/wall/core/wallPages.ts:67-80`。已有的分块 position 按新块优先，公共模型 indexOf 按首项优先，不宜整体互换。

**修复。** 只给已验证存在且无范围、无增选的操作加分支。沿用 anchorSelection 与 apply，避免绕过调用者的托盘处理。其余入口保持原样。

```ts
// selectById 内，计算 additive 后
if (target !== undefined && !e.shiftKey && !additive) {
  state.selectionModel = anchorSelection(state.selectionModel, id);
  apply(new Set([id]));
  return;
}
// clickSelection 内只在范围选择时求锚点下标
const anchor = modifiers.shiftKey && model.anchor !== null
  ? ids.indexOf(model.anchor) : -1;
```

**验收。** 普通点选不再进 indexOf，Shift 仍能从刚点的卡片延伸，Ctrl 切换、多页图集、空目标和冻结选择行为不变。公共模型仍是规则来源，可把单选分支抽成共享函数。

### 13　账号切换时一并丢弃旧收藏写入表

**复现。** 在账号 A 中成功收藏若干作品，登出再换 B。known.works 重置，written.current 仍存 A 的复合键。每次重复切换并写新作品都会增加键数。

**定位。** `src/subscriptions/artistJump.tsx:98-100,162-164` 把账号传给同一 Hook。`src/subscriptions/bookmarkMemory.ts:18-26,62-98` 为账号会话重建 visibility 和 undo，written 却是跨账号 useRef。`src/subscriptions/PixivSource.tsx:79-82,108-119,138-146` 要求记得本会话查过的作品。普通滚动没有走这个逐次查写入口。

**修复。** 将写入序号表放到已有 accountSession，对旧读回调也验证会话身份。保留同账号安全模式切换后的成功回执，不缩短正常收藏记忆的产品寿命。

```ts
// useBookmarkSession 的 useMemo 工厂
() => ({
  visibility: { current: new Map<string, boolean>() },
  undo: new Map<string, symbol>(),
  written: new Map<string, { at: number; bookmarked: boolean }>(),
})
// useBookmarkMemory，删除原 written ref
const { written } = accountSession;
// remember 的既有 accountSession 检查之后
written.set(work.id, { at: ++sequence.current, bookmarked });
// beginRead 返回函数首部
if (active.current?.accountSession !== accountSession) return work;
const write = written.get(work.id);
// 两个 useCallback 依赖包含 accountSession、written
```

**验收。** A→B→A 时旧写表不再由当前 Hook 持有，晚回包不污染新的 A。账号不变时慢读不能覆盖新写，公开性和撤销仍保留。账号内 known 与 written 仍按不同查写对象增长。

### 14　让读屏知道虚拟卡片在整面墙中的位置

**复现。** 在两墙滚到中部，检查无障碍树。DOM 仅有附近选项，缺少全局位置。资料库正常卡片的图片还共用同一个 alt，单听名称难以知道是否向前移动。

**定位。** `src/wall/core/MasonryWall.tsx:453-465,479-493,512-518` 已传扁平 index。`src/wall/core/itemNodeCache.ts:7-14,56-79,91` 没有把位置纳入命中条件。`src/wall/WallCard.tsx:75-82,220-228`、`src/pixiv/PixivWallCard.tsx:87-99`、`src/pixiv/PixivStack.tsx:124-134` 都会展开 itemProps。`src/wall/core/types.ts:70-75` 需同步声明两个可选 ARIA 属性。

**修复。** 只给 listbox 的 option 加序号。已知完整显示集合才报总数，未知用 -1。按展开和过滤后的格子计数，不报隐藏参考图、原始作品总量或文件路径。缓存记录和比较都要包含序号与集合长度。

```ts
// 两处 resolveCachedCardNode 调用透传，完整性由调用者明确给出
const setSize = role !== "listbox" ? undefined
  : complete ? flatItems.length : -1;
// itemNodeCache，CachedItemEntry 增加 index 和 setSize
const location = setSize === undefined ? {} : {
  "aria-posinset": index + 1,
  "aria-setsize": setSize,
};
const sameLocation = kept?.index === index && kept.setSize === setSize;
// 原命中条件追加 sameLocation，创建 itemProps 后、renderCard 前
Object.assign(itemProps, location);
// renderCard 后替换原缓存写入
nextCache.set(item.id, { item, index, setSize, box, selected, trayIndex, renderKey, node });
```

**验收。** 同一 id 被前插、开合托盘或最后一批到达后，位置与总数更新。NVDA 检查跨挂载窗口序号连续。订阅页不能把临时关闭触底加载当作结束，见 `src/pixiv/FeedView.tsx:79-87`。

### 15　全局快捷键录制时给 Tab 和输入法留出路径

**复现。** 焦点在录制框时按 Tab。代码先阻止默认行为，Tab 不在修饰键集合，会退出录制并尝试提交 Tab。IME 结束或长按触发录制按钮后的 repeat 也能走到提交逻辑。Esc 取消后录制框被替换，当前组件没有显式把焦点交还原按钮。

**定位。** `src/settings/SettingsKeysPage.tsx:15-29,45-72,88-104,125-127`。系统快捷键暂停与恢复已成对。`src/keymap/KeymapRegistry.ts:178-185` 的 fixedShortcut 专用于查冲突，不做组合态检查。

**修复。** 让普通 Tab、Shift+Tab 走已有 blur 取消，保留带 Ctrl、Alt、Meta 的录制。显式取消时用绑定动作找回本行按钮，鼠标点到别处不抢焦点。

```tsx
const restore = useRef<ShortcutAction | null>(null);
// onRecordKey 首部，替换原先无条件阻止和 Esc 分支
e.stopPropagation();
if (isComposingKey(e)) return;
if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) return;
e.preventDefault();
if (e.repeat || !e.code || e.code === "Unidentified") return;
if (e.key === "Escape") {
  restore.current = action;
  setRecording(null);
  return;
}
// 非录制分支的设置或更改按钮；点击取消也先记录 action
ref={node => {
  if (node && restore.current === binding.action) {
    restore.current = null;
    node.focus({ preventScroll: true });
  }
}}
```

**验收。** Tab 前后移焦不写设置，Esc 不关外层对话框，焦点回原行，正常录制与固定键冲突提示照常。与 `src/settings/SettingsPanel.general.test.tsx:80-120` 对照。若产品明确允许单独绑定 Tab，保留该绑定并提供等效的键盘退出路径。

### 16　截图缩略图失败时把原因交给读屏

**复现。** 让一张截图缩略图加载失败，Tab 到主按钮。读出的名称仍是时间、尺寸等常规信息。非多选时 Enter 不会钉住它，键盘用户却不知道原因。

**定位。** `src/desktop/CaptureTile.tsx:59-78,101-113,192-214` 把缺图原因放在 focus=false 的 Tip，失败图标又在显式 aria-label 内。`src/desktop/CaptureHistoryPanel.tsx:197-205,271-308` 跳过缺失图动作。`src/desktop/CaptureMenus.tsx:95-118` 已有键盘可达的重试菜单，不需要增加常驻按钮。

**修复。** 复用现有译文并保留原名，重试中用 busy。主按钮仍能进多选，不能整卡 disabled。

```tsx
const spokenLabel = issue === "failed"
  ? [label, t("imageMissing")].join(t("labelJoin"))
  : label;
// capture-tile-open 原按钮
aria-label={spokenLabel}
aria-busy={issue === "retrying" || undefined}
aria-pressed={multi ? selected : undefined}
```

**验收。** 失败、重试中、成功后三次读取可区分，菜单键仍可重试。批量选择和删除后的焦点转移不变，不给每个失败项挂实时播报区。

### 17　取色牌移动时复用观察器，停住时复用像素结果

**复现。** 开启吸管连续移动指针，统计 observe 和 disconnect 次数。停住后只切换工具栏或等待异步结果，统计 getImageData 次数。

**定位。** `src/viewer/useEyedropper.ts:41-57,85-96` 每次渲染都可能执行 colorUnder，`src/colors/eyedrop.ts:43-53` 包含同步像素读取。`src/viewer/EyedropperLayer.tsx:63-89,95-100` 在 x、y、stage 变化时重建 ResizeObserver，已有 disconnect，但移动本身不替换被观察的节点。held 切换才要换节点。

**修复。** 分离坐标更新与节点寿命。保留即时布局及原有滚轮清理。抽出的 positionCard 使用原 66–74 行的定位算法。

```ts
// useEyedropper 内，image 和 at 均为原引用
const hex = useMemo(() => at && image ? colorUnder(image, at) : null, [image, at]);
// EyedropperLayer 内
const lay = useEffectEvent(() => {
  if (card.current && line.current)
    positionCard(card.current, line.current, x, y, held, stage);
});
useLayoutEffect(() => { lay(); }, [x, y, held, stage.width, stage.height]);
useLayoutEffect(() => {
  const node = card.current!;
  const observer = new ResizeObserver(() => lay());
  observer.observe(node);
  return () => observer.disconnect();
}, [held]);
```

**验收。** 同一节点移动百次只保留一份观察，图片到达导致的尺寸变化仍能重排。切 held 时旧节点断开，窗口缩放、水平翻转、指针移出与重新取色读到正确位置。

### 18　滑块失去指针捕获时也结束拖动

**复现。** 按住滑块，模拟外部接管捕获并在其他元素上松手。原滑块收不到 pointerup 时，后续 pointermove 仍可能沿用旧起点。双指情况下现有 move、end 也不核对 pointerId。

**定位。** `src/ui/scroll/engine.ts:215-234,269-308,312-342` 正常解绑静态事件、取消动效、断开 mutation 并 unobserve。但 startDrag 的三个动态监听只在 up/cancel 移除。`src/ui/scroll/engine.ts:149-155` 在 dragging 为真时不会熄灭。孤立 DOM 可 GC，此处的实证是仍挂载时状态与监听残留。

**修复。** Area 增加可选 endDrag。只接收开始拖动的指针。失捕和卸载复用同一个幂等清理函数，卸载不再启动 idleTimer。

```ts
// startDrag 首部拦住第二个指针，取原事件的 pointerId
if (area.dragging) return;
const id = event.pointerId;
const events = new AbortController();
const options = { signal: events.signal };
const finish = (e?: PointerEvent) => {
  if (events.signal.aborted || (e && e.pointerId !== id)) return;
  events.abort();
  area.dragging = false;
  area.endDrag = undefined;
  toggle(root, "drag", false);
  toggle(root, "bubble", false);
  if (e) activate(area);
};
area.endDrag = () => finish();
thumb.addEventListener("pointermove", e => { if (e.pointerId === id) move(e); }, options);
for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const)
  thumb.addEventListener(type, finish, options);
// attachScrollbar 返回的清理函数在 clearTimeout 前执行 area.endDrag?.()
```

**验收。** up、cancel、lostpointercapture、拖动中卸载各清一次，第二根手指不能拖动或结束第一根的操作。重新挂载后每次 move 只产生一次滚动写入。

### 19　预取失败不要进入成功记忆

**复现。** 预取 x 时模拟断网，失败后下一次 want 再交 x。附录 A 记录 load 只调用 1 次。前台 img 仍可自己加载，受影响的是回滚时能否提前预热。

**定位。** `src/wall/prefetch.ts:21-43,54-62` 对成功、失败共用 settle，都写入最多 1500 个地址的 done。`src/wall/usePrefetchThumbnails.ts:26-35` 可反复交相同候选。直接在失败时重新入队会让坏图反复占槽。

**修复。** 只在成功后写 done，丢弃同一轮内的重复失败项，等新的 want 再试。销毁后不再调用限流谓词。保留顺序与并发限制。

```ts
const settle = (ok: boolean) => {
  running.delete(url);
  if (disposed) return;
  if (ok) {
    done.add(url);
    if (done.size > remember) done.delete(done.values().next().value!);
  } else {
    queue = queue.filter(next => next !== url);
  }
  pump();
};
load(url).then(() => settle(true), () => settle(false));
```

**验收。** 首轮 [x,x,y] 中 x 失败仍放行 y，下轮 x 能重试，y 不重复。离线连续滚动时记录请求量，必要时加短期退避。保留 `src/wall/prefetch.test.ts:77-113` 的队列替换与 dispose 语义。

### 20　还原度实验窗在异常时也关闭位图并回收失败样本 URL

**复现。** 让 canvas.getContext 返回 null 或 drawImage 抛错。另一种情况是同一件样本并发解码，一路失败而另一路稍后创建 URL。

**定位。** `src/fidelity/FidelityGate.tsx:71-102,247-281,289-292` 只在 drawImage 成功后 close。Promise.all 拒绝后失败结果没有图片，但其余任务交出的 URL 仍可留到窗口卸载。现有取消分支已能回收卸载后迟到的 URL。影响仅限 `src/main.tsx:15-16` 的实验入口。

**修复。** 位图用 finally，先读取颜色空间再创建 URL。每件样本先由局部集合持有，成功才转交原 track，失败时也接住仍在途的兄弟任务。

```ts
// 把 decode 第 76–88 行移入同步 drawAndRead，删去其中的 close
try { return drawAndRead(bitmap, blob, needUrl); }
finally { bitmap.close(); }
// 每次循环的 try 前
const urls = new Set<string>();
let failed = false;
const own = (url?: string) => {
  if (!url) return;
  if (failed || cancelled) URL.revokeObjectURL(url);
  else urls.add(url);
};
// 原 try 中改为 await measure(item, own)，返回后在 cancelled 判断之前
urls.forEach(url => track(url));
urls.clear();
// 原 catch 首部
failed = true;
urls.forEach(url => URL.revokeObjectURL(url));
urls.clear();
```

**验收。** getContext 失败、drawImage 抛错、一路先失败、一路迟到、完成前卸载、正常完成六条路径。每个成功创建的 bitmap 关闭一次，每个 URL 最终撤销一次，成功样本在卸载前仍可显示。

## 全局键盘冲突矩阵

附录 D 用真实注册表检查 61 个条目（其中 3 个手势），33 个不同 key × 8 种 Ctrl、Alt、Shift 组合。非输入目标下得到 **14 组不同的多动作命中集合**，其中 Esc、Enter 的集合随修饰键变化。37 个动作在至少一种组合下仍能通过重复键匹配。这些数字描述声明层，作用域、控件和窗口仍会分流。

`src/keymap/KeymapRegistry.ts:68-110,164-201` 将 Ctrl 或 Meta 视为 mod，未写 Shift 时允许两态，默认排除文本输入、textarea、select 与可编辑区域。按钮、复选、range 不属于该类。`src/keymap/usePageKeymap.ts:13-26` 先匹配，再问 when，然后阻止默认行为并执行。已经消费、组合输入和 229 被注册表过滤。`src/keymap/overlay.ts:6-19` 的 noOverlayOpen 与 coveredByOverlay 范围不同，轻提示不应挡住普通页面操作。下表“登记”列均指 `src/keymap/registry.ts` 的行号。

| 键或组合 | 可能接收方与登记行 | 实际优先级、风险和验证入口 |
|---|---|---|
| F1 / F3 / F4 | 系统截图、钉住剪贴板、收起钉图；墙与查看器 F1 129–134、183–190；截图页 F3 456–461 | 系统注册成功可先于 WebView 收键。设置页示例见 `src/settings/SettingsPanel.general.test.tsx:45-52`，现场配置以绑定及 problem 为准。录制时暂停全局键，固定冲突只查 main，`src/settings/SettingsKeysPage.tsx:45-72`。不把 F1 宣称为始终可用。 |
| Alt+← / →、Alt+↑ / ↓ | 历史 15–28、侧栏移动 367–377 | 普通、智能文件夹行先 preventDefault，见 `src/library/SidebarPane.tsx:281-282`、`src/library/smartFolderTree.tsx:383-384`。其余横向回退经 `src/shell/useNavigationHistory.ts:131-144,168-170` 检查编辑、遮挡、重复及活动查看器。纵向无历史动作。 |
| Ctrl+Shift+S、Ctrl+= / + / - / 0 | 主窗 29–62 | 明确允许编辑区，安全模式忽略长按，缩放允许连续。`src/shell/useSafeMode.ts:69`、`src/shell/useUiScaleChoice.ts:53-57`。Ctrl+滚轮属于墙密度，见 `src/wall/core/useWallViewport.ts:309-340`。 |
| Ctrl+B / O / 1…4 | 侧栏、导入、分区 79–120 | `src/shell/useMainPageKeymap.ts:23-41` 没有通用浮层条件，订阅开关决定 4 能否切页。导入另受 hidden 与 noOverlayOpen 约束，`src/workspace/useImportShortcut.ts:12-13`。第 05 项处理重复，保留现有允许输入框的策略。 |
| Ctrl+F、/ | 主查找 71–78、订阅查找 334–340 | Ctrl+F 允许输入区，/ 不允许。`src/search/SearchBox.tsx:175-178`、`src/workspace/LibraryWorkspace.tsx:445` 排除离场，`src/pixiv/compass/CompassDock.tsx:211-220` 排除离场、多选、查看器和浮层。转场两侧各测一次。 |
| I | 主窗详情 63–70、查看器 226–233 | `src/workspace/WorkspacePanes.tsx:36` 在隐藏或查看器开时禁用，`src/viewer/ViewerShell.tsx:224-240` 先处理本层。截图预览没有详情开关，不能把接到 I 等同于确有动作。 |
| P、Delete、Backspace | 墙 122–141、查看器 219–225、325–332、最近搜索 355–363、截图侧栏 400–407 | 墙在回收站范围排除移入回收站，查看器按回调能力，截图侧栏按焦点和选择，Backspace 只在截图删除声明中。最近搜索仅高亮行时启动按住手势，`src/pixiv/compass/CompassSearch.tsx:110-135,205-210`。删除已有 repeat 守卫，P 见第 05 项。 |
| Ctrl+A | 墙 142–147、截图 408–413、名录复用墙键 | 托盘内只选页，墙外由当前焦点区域处理。`src/wall/core/useWallInteractions.ts:515-520`、`src/desktop/CaptureHistoryPanel.tsx:271-308`。名录要求 active、selecting 且无浮层，`src/pixiv/ArtistIndex.tsx:37,196-198`。 |
| Ctrl+C、裸 C、Ctrl+V | 墙 148–159、查看器 312–317、截图 394–399、462–467、吸管 253–260 | `src/viewer/Viewer.tsx:217-242` 尊重文本选区，停住的色样用裸 C。`src/wall/wallInteractions.ts:73-100` 复制按焦点或选区，粘贴要求活动墙、无查看器或浮层。截图预览按 `src/desktop/CapturePreview.tsx:110-127` 分流。 |
| Esc | 查看器 235–242、选色 268–275、订阅搜索 341–347、截图多选 414–420、组 432–438、独立截图 449–455 | 搜索实际走 `src/pixiv/compass/CompassSearch.tsx:161-166` 的 escapeKey。查看器先收色样、取色或框选，再退出专注或返回。参考组按天页捕获见 `src/desktop/DeskGroupsPanel.tsx:372-380`；浮动面板 document 层优先详情，见 `src/shell/paneFit.ts:123-141`。托盘见第 06 项。 |
| Enter、Ctrl+Enter、Space | 取色 261–267、框选 318–324、搜索 348–354、截图 379–393、备注 440–447、独立截图 456–461 | 备注 Ctrl+Enter 保存，`src/library/InspectorNote.tsx:116-121`。取色和框选让出按钮 Enter。Space 在墙选择、在截图预览。独立窗口 `src/desktop/CaptureOverlay.tsx:135-148` 让出工具按钮 Enter，不与主窗争同一 DOM 事件。 |
| 方向键、Shift+方向键 | 查看器 191–204、截图 421–430、墙与搜索局部逻辑 | 查看器 Dock 内横向只移焦，`src/viewer/ViewerShell.tsx:241-246`。墙按几何选邻卡，截图上下移动可扩选，搜索上下选择历史。独立钉图菜单用 `src/desktop/PinMenuSlot.tsx:34-57`，不冒泡到主窗。 |
| 0 / 1、H / F / G / E、= / + / - / _ | 查看器 205–218、244–251、277–311 | 原尺寸、适合窗口、翻转、专注、灰度、取色、图像缩放按外壳和资料库能力分开，`src/viewer/ViewerShell.tsx:216-246`、`src/viewer/Viewer.tsx:224-235`。主窗界面缩放需要 mod。 |
| 菜单键、Shift+F10、拖动时 Esc | 控件协议及捕获阶段 | `src/ui/menuKey.ts:1-12` 共用中心点开菜单。`src/ipc/fileDrop.ts:177-183`、`src/library/folderDrag.ts:335,413` 处理拖动。`src/ui/menu/cascade.ts:101-119` 捕获取消悬停意图；`src/pixiv/usePixivTray.ts:75-91` 取消测量。新增页面键继续走注册表，见 `src/keymap/keydown.guard.test.ts:20-43`。 |

## 可复核证据

以下探针仅为报告校验，不写仓库文件。每个代码块独立运行。A、B、C、E 用 `node --expose-gc --input-type=module` 从标准输入读取，D 再加 `--experimental-transform-types`。B、C 从指定基线抽取实际函数并替换外部依赖，只验证状态交接，不模拟 React 调度或 IPC。E 为内存中算法对照，不改源文件。

### A　万张图、单键读取与失败预取

```js
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
registerHooks({ resolve(s,c,next) {
  return next(s.startsWith(".") && !s.endsWith(".ts") ? s+".ts" : s,c);
}});
const { appendPage, projectItems } = await import("./src/wall/core/wallPages.ts");
const { masonry, visible } = await import("./src/wall/core/layout.ts");
const { mountWindow, createPrefetcher } = await import("./src/wall/prefetch.ts");
const { neighbour } = await import("./src/wall/core/neighbour.ts");
const o = { width:1440, target:240, pad:12, padEnd:16, gap:8, capRatio:2.6 };
const heap = () => { global.gc(); return process.memoryUsage().heapUsed };
async function run() {
  let cards=[], p, l, max=0;
  const base=heap();
  for (let b=0;b<20;b++) {
    cards=appendPage(cards,Array.from({length:500},(_,i)=>({
      id:String(500*b+i),width:1000,height:600+(500*b+i)%1201
    })));
    p=projectItems(cards,p);
    l=masonry(p.input,o,null,l);
    assert.equal(l.boxes.length,cards.length);
    let m=null;
    for (let y=0;y<l.height;y+=450) {
      m=mountWindow(m,y,900,700);
      max=Math.max(max,visible(l,m.top,m.bottom).length);
    }
    await new Promise(setImmediate);
    if ([1,9,19].includes(b))
      console.log(cards.length,p.blocks.length,max,((heap()-base)/1048576).toFixed(2));
  }
  for (let pass=1;pass<=3;pass++) {
    let m=null;
    for (let y=0;y<l.height;y+=450) {
      m=mountWindow(m,y,900,700);
      visible(l,m.top,m.bottom);
    }
    await new Promise(setImmediate);
    console.log("rescan",pass,p.ids.length,((heap()-base)/1048576).toFixed(2));
  }
  let visits=0;
  const boxes=new Proxy(l.boxes,{get(a,k){ if (+k>=0) visits++; return a[k] }});
  neighbour({...l,boxes},5000,"right");
  console.log("box reads",visits);
  assert.ok(visits>=10000);
}
await run();
let loads=0;
const q=createPrefetcher({load:async()=>{loads++; throw Error("offline")}});
q.want(["x"]); await Promise.resolve(); q.want(["x"]);
console.log("failed URL attempts",loads);
assert.equal(loads,1); q.dispose();
```

### B　账本持有者交接

```js
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import assert from "node:assert/strict";
const src=readFileSync("src/pixiv/useCollectedPages.ts","utf8");
const code=stripTypeScriptTypes(src.slice(src.indexOf("type HeldPage")).replace("export function","function"));
const ledger={invalidate(){},snapshot:()=>({refreshing:true,value:null,error:null})};
const get=Function("useRef","useState","useMemo","useCallback","useEffect","useLayoutEffect",
  "useBackendMirrors","batchKey","collectedLedger",code+"\nreturn useCollectedPages()");
const setup=()=>get(x=>({current:x}),f=>[f(),()=>{}],f=>f(),f=>f,()=>{},()=>{},()=>[],
  page=>JSON.stringify(page.map(w=>[w.id,w.pageCount])),ledger);
const a=[{id:"A",pageCount:1}],b=[{id:"B",pageCount:1}];
for(const overlap of [false,true]){
  const {track,refresh}=setup();
  const release=track([a]);
  let done=false;
  void refresh(["A"]).then(()=>done=true);
  if(!overlap)release();
  const end=track([a,b]);
  if(overlap)release();
  await new Promise(setImmediate);
  console.log({overlap,done});
  assert.equal(done,!overlap);
  end();
}
```

### C　顺序读页后的收藏版本表

```js
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";
const body=readFileSync("src/pixiv/useFeedback.ts","utf8");
const part=body.slice(body.indexOf("const sequence ="),body.indexOf("const bookmarked ="));
const build=Function("useRef","useCallback","writing","visibility","undo","setBookmarks",
  stripTypeScriptTypes(part)+"\nreturn {beginBookmarkRead,lastChange}");
const {beginBookmarkRead,lastChange}=build(x=>({current:x}),f=>f,{current:new Set()},
  {current:new Map()},new Map(),()=>{});
for(let i=0;i<10000;i+=100)
  beginBookmarkRead()(Array.from({length:100},(_,j)=>({id:String(i+j),bookmarked:false})));
if (lastChange.current.size!==10000) throw Error("unexpected version count");
console.log(lastChange.current.size);
```

### D　注册表键位交集

```js
import { registerHooks } from "node:module";
registerHooks({resolve(s,c,next){return next(s==="./KeymapRegistry"?s+".ts":s,c)}});
globalThis.Element=class {};
const {keymapRegistry:r,KEYMAP_ENTRIES:a}=await import("./src/keymap/registry.ts");
const ks=new Set(a.flatMap(x=>x.bindings.map(b=>b.key).filter(Boolean)));
const collisions=new Set(), reps=new Set();
for(const key of ks) for(let m=0;m<8;m++){
  const e={key,metaKey:false,ctrlKey:!!(m&1),altKey:!!(m&2),shiftKey:!!(m&4),target:null};
  const hit=a.filter(x=>r.matches(x.action,e)).map(x=>x.action);
  if(hit.length>1) collisions.add(hit.join(" "));
  for(const x of hit) if(r.matches(x,{...e,repeat:true})) reps.add(x);
}
if (a.length!==61 || ks.size!==33 || collisions.size!==14 || reps.size!==37)
  throw Error("registry changed");
for(const id of ["main.importImages","main.togglePane","wall.pin","wall.crop"])
  if(!reps.has(id)) throw Error(id);
console.log(a.length,ks.size,collisions,reps);
```

### E　左右邻卡候选等价性

```js
import {registerHooks,stripTypeScriptTypes} from "node:module";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
registerHooks({resolve(s,c,next){return next(s.startsWith(".")&&!s.endsWith(".ts")?s+".ts":s,c)}});
const {visible,masonry,neighbour}=await import("./src/wall/core/layout.ts");
const scan=readFileSync("src/wall/core/neighbour.ts","utf8");
const start=scan.indexOf("  const allAhead:");
const end=scan.indexOf("  if (!pool.length) return from;",start);
assert.ok(start>0 && end>start);
const fast=`
const ahead = (i: number) => {
  const b = layout.boxes[i];
  return i !== from && (right ? b.x >= a.x + a.w - 1 : b.x + b.w <= a.x + 1);
};
const pool = visible(layout, a.y, a.y + a.h).filter(i => {
  const b = layout.boxes[i];
  return ahead(i) && overlaps(a.y, a.y + a.h, b.y, b.y + b.h);
});
if (!pool.length) {
  for (let i = 0; i < layout.boxes.length; i++) if (ahead(i)) pool.push(i);
}
`;
const candidate=(scan.slice(0,start)+fast+scan.slice(end))
  .replace("export function neighbour","function neighbour");
const fn=Function("visible",stripTypeScriptTypes(candidate)+"\nreturn neighbour")(visible);
let n=0;
for(const width of [360,920,1440])for(const br of [null,{kind:"tray",at:20,count:24,pad:14},{kind:"band",at:11,height:200}]){
 const l=masonry(Array.from({length:200},(_,i)=>({w:900,h:150+(i*173)%1873})),{width,target:240,gap:8,pad:12,capRatio:2.6},br);
 for(let i=0;i<200;i++)for(const d of ["right","left"]){assert.equal(fn(l,i,d),neighbour(l,i,d));n++}
}
assert.equal(n,3600);
console.log(n);
```
