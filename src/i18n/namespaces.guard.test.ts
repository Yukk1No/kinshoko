import { describe, expect, it } from "vitest";
import type { WindowView } from "../entries/windows";
import { GROUP_OF, LOADERS, NAMESPACES, WINDOW_NAMESPACES, type Namespace, type TextGroup } from "./bundles";
import { resources, zhCN } from "./resources";

// 页面只取这种窗口要的文案模块（./bundles.ts，#147）。少登记一个模块，那个窗口就会显示原始的键：
// 这里从每个页面入口沿 import 走遍它会加载的模块，收集用到的文案模块，核对 WINDOW_NAMESPACES 都包含。

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** glob 的键换成相对 src/ 的路径，如 `ipc/commandError.ts`。 */
const srcPath = (key: string) => new URL(key, "file:///src/i18n/").pathname.slice("/src/".length);
const files = new Map(Object.entries(sources).map(([key, source]) => [srcPath(key), source]));

/** 每种窗口的页面脚本。 */
const ENTRY: { readonly [V in Exclude<WindowView, "fidelity-gate">]: string } = {
  main: "main.tsx",
  guide: "entries/guide.tsx",
  capture: "entries/capture.tsx",
  "desktop-menu": "entries/desktop-menu.tsx",
};

/** 不沿着走的 import 与理由；文案本身（i18n/locales/）也不走。 */
const SKIP_IMPORTS: Record<string, string> = {
  "main.tsx -> fidelity/FidelityGate.tsx": "还原度门槛实验窗口借主窗口页面，取全部文案模块",
};

/** 不算数的文案模块引用与理由。 */
const IGNORED: Record<string, { readonly namespaces: readonly Namespace[] | "all"; readonly reason: string }> = {
  "keymap/registry.ts": {
    namespaces: "all",
    reason: "labelKey 只存键；显示快捷键名称的设置页与菜单都在主窗口",
  },
  "ipc/commandError.ts": {
    namespaces: ["subscriptions"],
    reason: "subscriptionSource（pixiv 请求的失败原因）只由 src-tauri/src/subscription 的命令返回，只有主窗口调用它们",
  },
};

function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = new URL(spec, `file:///src/${from}`).pathname.slice("/src/".length);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`])
    if (files.has(candidate)) return candidate;
  return null;
}

/** 一个模块加载时会带进来的模块：静态导入、`export … from` 与动态 `import()`；`import type` 不算。 */
function importSpecs(source: string): string[] {
  const statics = [...source.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?\sfrom\s*["']([^"']+)["']/gm)];
  const bare = [...source.matchAll(/^\s*import\s*["']([^"']+)["']/gm)];
  const dynamic = [...source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)];
  return [...statics, ...bare, ...dynamic].map(([, spec]) => spec);
}

/** 一个模块用到的文案模块。 */
function namespacesIn(source: string): Set<string> {
  const known = new Set<string>(NAMESPACES);
  const found = new Set<string>();
  const add = (ns: string) => {
    if (known.has(ns)) found.add(ns);
  };
  for (const [, ns] of source.matchAll(/["'`](\w+):/g)) add(ns);
  for (const [, args] of source.matchAll(/\buseTranslation\(([^)]*)\)/g)) {
    if (args.trim() === "") found.add("update");
    for (const [, ns] of args.matchAll(/["'](\w+)["']/g)) add(ns);
  }
  for (const [, ns] of source.matchAll(/\bgetFixedT\(\s*null\s*,\s*["'](\w+)["']/g)) add(ns);
  for (const [, list] of source.matchAll(/\bns:\s*(\[[^\]]*\]|["']\w+["'])/g))
    for (const [, ns] of list.matchAll(/["'](\w+)["']/g)) add(ns);
  return found;
}

/** 从页面脚本出发走到的模块，与其中每个用到的文案模块（扣掉 IGNORED）。 */
function reach(entry: string): Map<string, string[]> {
  const seen = new Set<string>();
  const used = new Map<string, string[]>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = files.get(file) ?? "";
    for (const spec of importSpecs(source)) {
      const target = resolve(file, spec);
      if (target === null || target.startsWith("i18n/locales/") || `${file} -> ${target}` in SKIP_IMPORTS) continue;
      walk(target);
    }
    const ignored = IGNORED[file]?.namespaces;
    if (ignored === "all") return;
    for (const ns of namespacesIn(source)) {
      if (ignored?.includes(ns as Namespace)) continue;
      used.set(ns, [...(used.get(ns) ?? []), file]);
    }
  };
  walk(entry);
  return used;
}

describe("每种窗口的文案模块", () => {
  it("登记的模块就是静态全表的模块，两种语言一样", () => {
    expect([...NAMESPACES].sort()).toEqual(Object.keys(zhCN).sort());
    for (const bundles of Object.values(resources)) expect(Object.keys(bundles).sort()).toEqual([...NAMESPACES].sort());
  });

  for (const [view, entry] of Object.entries(ENTRY) as [keyof typeof ENTRY, string][]) {
    it(`${view} 窗口登记了它走到的模块用到的每个文案模块`, () => {
      expect(files.has(entry), entry).toBe(true);
      const declared = new Set<string>(WINDOW_NAMESPACES[view]);
      const missing = [...reach(entry)]
        .filter(([ns]) => !declared.has(ns))
        .map(([ns, where]) => `${ns} <- ${where.join(", ")}`);
      expect(missing).toEqual([]);
    });
  }

  it("每种语言每组一个分块，分块里正是这一组的模块", async () => {
    for (const [lang, groups] of Object.entries(LOADERS)) {
      for (const [group, loader] of Object.entries(groups) as [TextGroup, () => Promise<{ default: object }>][]) {
        const expected = NAMESPACES.filter((ns) => GROUP_OF[ns] === group).sort();
        expect([lang, group, Object.keys((await loader()).default).sort()]).toEqual([lang, group, expected]);
      }
    }
  });

  it("还原度门槛实验取全部模块", () => {
    expect([...WINDOW_NAMESPACES["fidelity-gate"]].sort()).toEqual([...NAMESPACES].sort());
  });

  it("生产代码只按类型引用静态全表，全表不打进页面", () => {
    const offenders = [...files]
      .filter(([file]) => file !== "i18n/i18next.d.ts")
      .filter(([file, source]) => importSpecs(source).some((spec) => resolve(file, spec) === "i18n/resources.ts"))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it("扫描能认出导入与文案模块的几种写法", () => {
    expect(
      importSpecs(
        'import { a } from "./a";\nimport type { B } from "./b";\nexport { c } from "./c";\nimport "./d.css";\nawait import("./e");\nimport {\n  f,\n} from "./f";',
      ).sort(),
    ).toEqual(["./a", "./c", "./d.css", "./e", "./f"]);
    expect([...namespacesIn('t("desktop:x"); useTranslation(); useTranslation(["pins", "shell"]);')].sort()).toEqual([
      "desktop",
      "pins",
      "shell",
      "update",
    ]);
    expect([...namespacesIn('i18n.getFixedT(null, "fidelity"); i18n.t("x", { ns: "wall" }); "nope:x"')].sort()).toEqual(
      ["fidelity", "wall"],
    );
  });
});
