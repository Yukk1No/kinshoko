// 手写守卫护栏（#842，父单 #839 §1.2 H-M1）：读后端的状态一律走 createBackendMirror / useBackendMirror，
// 不再在 effect 里手写 `let alive = true` 一类守卫。白名单按路径登记现存处数和理由，迁走一处就减一，清零就删项。
import { parseSync, Visitor } from "rolldown/utils";
import { expect, it } from "vitest";

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 口径：只认布尔初值的声明（可带 `: boolean`）。
// 同名但不是守卫的变量不算，例如 `ui/Toast.tsx` 的 `let active: string | null`（正在显示的通知）、
// `wall/core/doubleClick.ts` 的 `let current = DEFAULT_DOUBLE_CLICK`（模块级设置）、
// `App.fixtures.tsx` 的 `let current = opened`（夹具里打开的资料库）。
const GUARD_NAMES = new Set(["alive", "live", "current", "cancelled", "active", "disposed", "stopped"]);
type GuardException = { path: string; count: number; reason: string };

// 路径相对 src/。分类照抄父单 #839 §1.1 的表。
const HANDWRITTEN_GUARD_ALLOWLIST: GuardException[] = [
  // C. 导入任务回执轮询
  { path: "library/useImportReceipts.ts", count: 1, reason: "导入任务回执轮询（#317），是轮询不是镜像" },
  // C. 防抖实时联想
  { path: "search/useCandidates.ts", count: 1, reason: "防抖实时联想（#794 已排除）" },
  // C. 会话或令牌
  { path: "library/SealedImportPreview.tsx", count: 1, reason: "会话或令牌式读取" },
  { path: "library/PermanentDeleteBatch.tsx", count: 1, reason: "会话或令牌式读取（current）" },
  // C. 一次交互读一次
  { path: "library/EagleTagStep.tsx", count: 1, reason: "一次交互只读一次" },
  { path: "wall/WallMenu.tsx", count: 3, reason: "一次交互只读一次（菜单读取）" },
  { path: "library/useImportRecovery.ts", count: 1, reason: "一次交互只读一次" },
  // C. 非后端状态
  { path: "ui/WinCtrls.tsx", count: 1, reason: "非后端状态：窗口是否最大化" },
  { path: "pixiv/pixivViewerSource.tsx", count: 1, reason: "非后端状态：图片尺寸" },
  { path: "wall/prefetch.ts", count: 1, reason: "非后端状态：预取器销毁标记（disposed）" },
  { path: "ipc/fileDrop.ts", count: 1, reason: "非后端状态：拖放监听开关（active）" },
  { path: "fidelity/FidelityGate.tsx", count: 1, reason: "非后端状态：还原度实验页（cancelled）" },
  // C. 启动引导与夹具
  { path: "App.fixtures.tsx", count: 1, reason: "测试夹具" },
  {
    path: "library/useImportNotices.ts",
    count: 1,
    reason: "启动引导：上次导入中断的恢复提示，current 标记这条提示是否还有效",
  },
  {
    path: "App.tsx",
    count: 1,
    reason: "启动引导（appInfo/safeMode/uiScale，安全模式走 useSafeMode 乐观状态机，#183 有意不是镜像）",
  },
  { path: "desktop/CaptureOverlay.tsx", count: 2, reason: "会话或令牌（frozenScreen）；一次交互只读一次（选区读数）" },
];

// 镜像集中声明（#147 S12-a）：模块级的 `createBackendMirror` 声明放进 `src/state/<领域>.ts`，组件与 hook 只用镜像。
// 下面是还没迁过去的声明，迁走一个就删一个；新的镜像直接写在 src/state/ 里。
const MIRROR_DECLARATION = /\bcreateBackendMirror\s*[<(]/;
const MIRROR_HOME = "state/";
const MIRROR_DECLARATION_ALLOWLIST: Record<string, string> = {
  "ipc/backendMirror.ts": "镜像原语本身",
  "shell/useShellSettings.ts": "设置提交模型每次 createShellSettings 自建一份读取镜像（loadMirror），不是模块级声明",
};

/** glob 的键相对本目录（`./x.ts`、`../a/x.ts`），换成相对 src/ 的路径。 */
function fromSrc(path: string): string {
  return path.startsWith("./") ? `ipc/${path.slice(2)}` : path.replace(/^\.\.\//, "");
}

/** 每个声明各报一次变量名所在行，包括同一行里的多个声明。 */
function guardLines(path: string, source: string): string[] {
  const { program, errors } = parseSync(path, source, { preserveParens: false });
  if (errors.length) throw new Error(`${path} 解析失败：${errors[0].message}`);
  const lines: string[] = [];
  new Visitor({
    VariableDeclaration(node) {
      if (node.kind !== "let") return;
      for (const { id, init } of node.declarations) {
        if (id.type !== "Identifier" || !GUARD_NAMES.has(id.name)) continue;
        if (init?.type !== "Literal" || typeof init.value !== "boolean") continue;
        const line = source.slice(0, id.start).split(/\r\n|[\r\n\u2028\u2029]/).length;
        lines.push(`${path}:${line}`);
      }
    },
  }).visit(program);
  return lines;
}

function guardMismatches(files: Record<string, string>, exceptions: GuardException[]) {
  const expected = new Map(exceptions.map(({ path, count }) => [path, count]));
  const found = new Map<string, string[]>();
  for (const [key, source] of Object.entries(files)) {
    const path = fromSrc(key);
    const lines = guardLines(path, source);
    if (lines.length) found.set(path, lines);
  }
  // 未登记的路径预期为零，迁空或删除的文件实测为零。
  return [...new Set([...expected.keys(), ...found.keys()])].flatMap((path) => {
    const count = expected.get(path) ?? 0;
    const lines = found.get(path) ?? [];
    return lines.length === count ? [] : [{ path, expected: count, actual: lines.length, lines }];
  });
}

it("每个文件的手写守卫处数与白名单完全一致", () => {
  expect(Object.keys(sources).length).toBeGreaterThan(100);
  expect(guardMismatches(sources, HANDWRITTEN_GUARD_ALLOWLIST)).toEqual([]);
});

it("白名单路径不重复，每项都有正整数处数和理由", () => {
  const paths = HANDWRITTEN_GUARD_ALLOWLIST.map(({ path }) => path);
  expect(new Set(paths).size).toBe(paths.length);
  expect(
    HANDWRITTEN_GUARD_ALLOWLIST.filter(({ count, reason }) => !Number.isInteger(count) || count < 1 || !reason.trim()),
  ).toEqual([]);
});

it("放行文件在另一作用域新增一处或迁走一处都必须更新处数", () => {
  const path = "a.ts";
  const files = { "../a.ts": "let alive = true;\nfunction read() { let alive = true; }" };
  const check = (count: number) => guardMismatches(files, [{ path, count, reason: "一次交互只读一次" }]);
  const actual = { path, actual: 2, lines: ["a.ts:1", "a.ts:2"] };
  expect(check(1)).toEqual([{ ...actual, expected: 1 }]);
  expect(check(2)).toEqual([]);
  expect(check(3)).toEqual([{ ...actual, expected: 3 }]);
});

it("未登记的新守卫和已删除文件的旧登记都报错", () => {
  expect(guardMismatches({ "./new.ts": "let alive = true;" }, [{ path: "old.ts", count: 1, reason: "轮询" }])).toEqual([
    { path: "old.ts", expected: 1, actual: 0, lines: [] },
    { path: "ipc/new.ts", expected: 0, actual: 1, lines: ["ipc/new.ts:1"] },
  ]);
});

it("跨行声明按变量名所在行定位，同行的每个声明分别计数", () => {
  expect(guardLines("a.ts", "let\n alive: boolean =\n true;\nlet live = false, stopped = true;")).toEqual([
    "a.ts:2",
    "a.ts:4",
    "a.ts:4",
  ]);
});

it("注释、字符串、类型声明和同名非布尔变量不算守卫", () => {
  const source = [
    "// let alive = true;",
    "/* let active = false; */",
    'const example = "let live = true;";',
    'type Example = "let stopped = false;";',
    "let current = true ? 1 : 0;",
  ].join("\n");
  expect(guardLines("a.ts", source)).toEqual([]);
});

it("布尔初值的守卫报出位置，同名的非守卫变量不报", () => {
  expect(
    guardLines(
      "a.ts",
      [
        "let alive = true;",
        "  let cancelled = false;",
        "let live: boolean = true;",
        "let stopped=false;",
        "let active: string | null = null;",
        "let current = DEFAULT;",
        "let aliveCount = 0;",
        "const alive = true;",
      ].join("\n"),
    ),
  ).toEqual(["a.ts:1", "a.ts:2", "a.ts:3", "a.ts:4"]);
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
// 不用 accept 的 listen：不带参数（失效走模块里自己的函数），只有 invalidate 一个参数，或 accept 位置写成
// `_accept` 之类的下划线名。
const INVALIDATE_ONLY_LISTEN = /\blisten:\s*(?:async\s*)?\(\s*(?:invalidate\s*(?:,\s*_\w*\s*(?:,[^)]*)?)?)?\)\s*=>/;
const INVALIDATE_ONLY_LISTEN_ALLOWLIST: Record<string, string> = {
  "state/artistDirectory.ts":
    "画师目录：按推送里的账号与版本号只失效该账号、比手里旧的键，并记下设置代次与订阅期给写入回执比对，主题不带内容",
  "state/subscriptions.ts": "已收账本：比较订阅状态前后两份内容（收完一轮、新图数变化）才失效，主题不带内容",
  "state/tagCatalog.ts":
    "目录检查（listen 不带参数）：事件经 requestTagCatalogRead 失效，读取在途时只记一次补读，不把请求堆进后端；" +
    "旧名称计划：按事件种类与登记表内容决定是否重读，并合并连续变化（#142）。主题不带内容，也不合并在途读取",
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
  expect(INVALIDATE_ONLY_LISTEN.test("listen: () =>\n    stopAll([")).toBe(true);
  expect(INVALIDATE_ONLY_LISTEN.test("listen: async () => {")).toBe(true);
  expect(INVALIDATE_ONLY_LISTEN.test("listen: (_invalidate, accept) => on((v) => accept(K, v)),")).toBe(false);
  expect(INVALIDATE_ONLY_LISTEN.test("listen: (invalidate, accept, activeKeys) =>")).toBe(false);
});
