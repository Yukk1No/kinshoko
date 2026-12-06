// 手写守卫护栏（#842，父单 #839 §1.2 H-M1）：读后端的状态一律走 createBackendMirror / useBackendMirror，
// 不再在 effect 里手写 `let alive = true` 一类守卫。下面白名单里的文件是 §1.1 判定“不该进镜像”或“待迁出”的现存写法，
// 每项写明分类理由；新文件想加守卫，得先在这里写清为什么它不是镜像。迁走一个就删一个。
import { expect, it } from "vitest";

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 口径：只认布尔初值的声明（可带 `: boolean`），即 §1.1 数的 25 处 `let alive` 加 8 处换名守卫，减去 #843 去掉的镜像内部 `stopped`。
// 同名但不是守卫的变量不算，例如 `ui/Toast.tsx` 的 `let active: string | null`（正在显示的通知）、
// `wall/core/doubleClick.ts` 的 `let current = DEFAULT_DOUBLE_CLICK`（模块级设置）、
// `App.fixtures.tsx` 的 `let current = opened`（夹具里打开的资料库）。
const GUARD =
  /\blet\s+(?:alive|live|current|cancelled|active|disposed|stopped)\s*(?::\s*boolean\s*)?=\s*(?:true|false)\b/;

// 路径相对 src/。分类照抄父单 #839 §1.1 的表。
const HANDWRITTEN_GUARD_ALLOWLIST: Record<string, string> = {
  // C. 导入任务回执轮询
  "library/useImportReceipts.ts": "导入任务回执轮询（#317），是轮询不是镜像",
  // C. 只监听事件
  "workspace/useLibraryEvents.ts": "只监听事件、不读取（两处）",
  "desktop/useDeskGroupStarted.ts": "只监听事件、不读取（live）",
  // C. 破坏性队列
  "desktop/openInKinshoko.ts": "破坏性 take* 队列，读一次就取走（#794 已排除）",
  // C. 防抖实时联想
  "search/useCandidates.ts": "防抖实时联想（两处，#794 已排除）",
  // C. 会话或令牌
  "library/SealedImportPreview.tsx": "会话或令牌式读取",
  "library/PermanentDeleteBatch.tsx": "会话或令牌式读取（current）",
  // C. 一次交互读一次
  "library/EagleTagStep.tsx": "一次交互只读一次",
  "wall/WallMenu.tsx": "一次交互只读一次（三处菜单读取）",
  "workspace/useReferenceRequest.ts": "一次交互只读一次",
  "pixiv/artistCovers.ts": "一次交互只读一次",
  "library/CreateLibrary.tsx": "一次交互只读一次（live）",
  "library/useImportRecovery.ts": "一次交互只读一次",
  // C. 非后端状态
  "ui/WinCtrls.tsx": "非后端状态：窗口是否最大化",
  "pixiv/pixivViewerSource.tsx": "非后端状态：图片尺寸",
  "wall/prefetch.ts": "非后端状态：预取器销毁标记（disposed）",
  "ipc/fileDrop.ts": "非后端状态：拖放监听开关（active）",
  "fidelity/FidelityGate.tsx": "非后端状态：还原度实验页（cancelled）",
  // C. 启动引导与夹具
  "App.fixtures.tsx": "测试夹具",
  "library/useImportNotices.ts": "启动引导：上次导入中断的恢复提示，current 标记这条提示是否还有效",
  // 一个文件里有两类守卫
  "App.tsx":
    "破坏性队列（takeCollectionRequest）；启动引导（appInfo/safeMode/uiScale，安全模式走 useSafeMode 乐观状态机，#183 有意不是镜像）",
  "desktop/CaptureOverlay.tsx": "会话或令牌（frozenScreen）；一次交互只读一次（选区读数）",
};

// 镜像集中声明（#147 S12-a）：模块级的 `createBackendMirror` 声明放进 `src/state/<领域>.ts`，组件与 hook 只用镜像。
// 下面是还没迁过去的声明，迁走一个就删一个；新的镜像直接写在 src/state/ 里。
const MIRROR_DECLARATION = /\bcreateBackendMirror\s*[<(]/;
const MIRROR_HOME = "state/";
const MIRROR_DECLARATION_ALLOWLIST: Record<string, string> = {
  "ipc/backendMirror.ts": "镜像原语本身",
  "i18n/index.ts": "待迁入 src/state：界面语言（启动时 i18n 自己就要读，迁走要先理清 i18n 与 ipc 的加载先后）",
  "library/SelectionBar.tsx": "待迁入 src/state：工作区侧栏（SelectionBar 正在 #1040 里改，合入后迁）",
  "shell/useShellSettings.ts": "设置提交模型每次 createShellSettings 自建一份读取镜像（loadMirror），不是模块级声明",
  "tagging/useTaggingStatus.ts": "待迁入 src/state：打标状态（镜像值里的记忆由同文件的推导函数算出，要连推导一起迁）",
};

/** glob 的键相对本目录（`./x.ts`、`../a/x.ts`），换成相对 src/ 的路径。 */
function fromSrc(path: string): string {
  return path.startsWith("./") ? `ipc/${path.slice(2)}` : path.replace(/^\.\.\//, "");
}

/** 手写守卫的位置：`路径:行号`。 */
function guardLines(path: string, source: string): string[] {
  return source.split(/\r?\n/).flatMap((line, i) => (GUARD.test(line) ? [`${path}:${i + 1}`] : []));
}

it("手写守卫只出现在写了理由的白名单文件里", () => {
  const offenders = Object.entries(sources).flatMap(([key, source]) => {
    const path = fromSrc(key);
    return path in HANDWRITTEN_GUARD_ALLOWLIST ? [] : guardLines(path, source);
  });
  expect(Object.keys(sources).length).toBeGreaterThan(100);
  expect(offenders).toEqual([]);
});

it("白名单每项都写了理由", () => {
  const blank = Object.entries(HANDWRITTEN_GUARD_ALLOWLIST)
    .filter(([, reason]) => !reason.trim())
    .map(([path]) => path);
  expect(blank).toEqual([]);
});

it("布尔初值的守卫报出位置，同名的非守卫变量不报", () => {
  expect(
    guardLines(
      "a.ts",
      [
        "let alive = true;",
        "  let cancelled = false;",
        "let live: boolean = true,",
        "let stopped=false;",
        "let active: string | null = null;",
        "let current = DEFAULT;",
        "let aliveCount = 0;",
        "const alive = true;",
      ].join("\n"),
    ),
  ).toEqual(["a.ts:1", "a.ts:2", "a.ts:3", "a.ts:4"]);
});

it("白名单里的文件都还有手写守卫：迁走了就删掉那一项", () => {
  const stale = Object.keys(HANDWRITTEN_GUARD_ALLOWLIST).filter((path) => {
    const source = Object.entries(sources).find(([key]) => fromSrc(key) === path)?.[1];
    return source === undefined || guardLines(path, source).length === 0;
  });
  expect(stale).toEqual([]);
});

it("镜像声明只在 src/state/ 与写了理由的白名单文件里", () => {
  const offenders = Object.entries(sources).flatMap(([key, source]) => {
    const path = fromSrc(key);
    if (path.startsWith(MIRROR_HOME) || path in MIRROR_DECLARATION_ALLOWLIST) return [];
    return MIRROR_DECLARATION.test(source) ? [path] : [];
  });
  expect(offenders).toEqual([]);
});

it("镜像声明白名单每项都写了理由，且文件里还有声明", () => {
  const stale = Object.entries(MIRROR_DECLARATION_ALLOWLIST).filter(([path, reason]) => {
    const source = Object.entries(sources).find(([key]) => fromSrc(key) === path)?.[1];
    return !reason.trim() || source === undefined || !MIRROR_DECLARATION.test(source);
  });
  expect(stale.map(([path]) => path)).toEqual([]);
});

// 后端广播事件只从 `ipc/stateEvents.ts` 挂（#147 S12-b）：状态变化走 `createBackendMirror({ topics })`，带内容的事件走
// `onBackendEvent`。下面是只发给一个窗口的请求，不是广播的状态变化，留在原处。
const EVENT_LISTEN_IMPORT = /import\s*\{[^}]*(?<!type\s)\blisten\b[^}]*\}\s*from\s*["']@tauri-apps\/api\/event["']/;
const EVENT_LISTEN_HOME = "ipc/stateEvents.ts";
const EVENT_LISTEN_ALLOWLIST: Record<string, string> = {
  "desktop/CaptureOverlay.tsx": "窗口请求：capture-session 只发给截图窗口",
  "desktop/captureSources.ts": "窗口请求：capture-reference-request 只发给主窗口",
};

it("后端事件的 listen 只在 stateEvents 与写了理由的白名单文件里", () => {
  const offenders = Object.entries(sources).flatMap(([key, source]) => {
    const path = fromSrc(key);
    if (path === EVENT_LISTEN_HOME || path in EVENT_LISTEN_ALLOWLIST) return [];
    return EVENT_LISTEN_IMPORT.test(source) ? [path] : [];
  });
  expect(offenders).toEqual([]);
  expect(EVENT_LISTEN_IMPORT.test(sources["./stateEvents.ts"])).toBe(true);
});

it("事件白名单里的文件都还在挂 listen：迁走了就删掉那一项", () => {
  const stale = Object.keys(EVENT_LISTEN_ALLOWLIST).filter((path) => {
    const source = Object.entries(sources).find(([key]) => fromSrc(key) === path)?.[1];
    return source === undefined || !EVENT_LISTEN_IMPORT.test(source);
  });
  expect(stale).toEqual([]);
});

it("listen 的导入只认值导入，类型导入与 Unlisten 不算", () => {
  expect(EVENT_LISTEN_IMPORT.test('import { listen } from "@tauri-apps/api/event";')).toBe(true);
  expect(EVENT_LISTEN_IMPORT.test('import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";')).toBe(true);
  expect(EVENT_LISTEN_IMPORT.test('import type { UnlistenFn } from "@tauri-apps/api/event";')).toBe(false);
  expect(EVENT_LISTEN_IMPORT.test('import { type UnlistenFn } from "@tauri-apps/api/event";')).toBe(false);
  expect(EVENT_LISTEN_IMPORT.test('import { listen } from "./other";')).toBe(false);
});

// 只用来失效的 listen（#147 S12-b）：后端变化让镜像重读时声明 `topics`；自己写 listen 是为了同步接受事件内容。
// 下面几处 listen 不用 accept，各写明为什么还不能换成 topics，换走一处就删一项。
// 不用 accept 的 listen：只有 invalidate 一个参数，或 accept 位置写成 `_accept` 之类的下划线名。
const INVALIDATE_ONLY_LISTEN = /\blisten:\s*(?:async\s*)?\(\s*invalidate\s*(?:,\s*_\w*\s*(?:,[^)]*)?)?\)\s*=>/;
const INVALIDATE_ONLY_LISTEN_ALLOWLIST: Record<string, string> = {
  "state/artistDirectory.ts":
    "画师目录：按推送里的账号与版本号只失效该账号、比手里旧的键，并记下设置代次与订阅期给写入回执比对，主题不带内容",
  "library/SelectionBar.tsx": "工作区侧栏镜像，SelectionBar 正在 #1040 里改，合入后迁入 src/state 并改 topics",
  "state/desk.ts":
    "参考组三个镜像经 onReferenceGroupsChanged 失效：DeskGroupsPanel 的四份测试替换这个函数来驱动变化并数订阅数，测试改发事件后换成 topics",
  "state/subscriptions.ts": "已收账本：比较订阅状态前后两份内容（收完一轮、新图数变化）才失效，主题不带内容",
  "state/tagCatalog.ts": "旧名称计划：按事件种类与登记表内容决定是否重读，并合并连续变化（#142），主题不带内容",
};

it("只用来失效的 listen 只在写了理由的白名单文件里，且白名单项都还在用", () => {
  const offenders = Object.entries(sources).flatMap(([key, source]) => {
    const path = fromSrc(key);
    return path in INVALIDATE_ONLY_LISTEN_ALLOWLIST || !INVALIDATE_ONLY_LISTEN.test(source) ? [] : [path];
  });
  expect(offenders).toEqual([]);
  const stale = Object.keys(INVALIDATE_ONLY_LISTEN_ALLOWLIST).filter((path) => {
    const source = Object.entries(sources).find(([key]) => fromSrc(key) === path)?.[1];
    return source === undefined || !INVALIDATE_ONLY_LISTEN.test(source);
  });
  expect(stale).toEqual([]);
});

it("不用 accept 的 listen 认得出来，用 accept 的不算", () => {
  expect(INVALIDATE_ONLY_LISTEN.test("listen: (invalidate) => on(() => invalidate()),")).toBe(true);
  expect(INVALIDATE_ONLY_LISTEN.test("listen: async (invalidate, _accept, activeKeys) => {")).toBe(true);
  expect(INVALIDATE_ONLY_LISTEN.test("listen: (_invalidate, accept) => on((v) => accept(K, v)),")).toBe(false);
  expect(INVALIDATE_ONLY_LISTEN.test("listen: (invalidate, accept, activeKeys) =>")).toBe(false);
});
