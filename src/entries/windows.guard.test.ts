import { describe, expect, it } from "vitest";
import rustWindows from "../../src-tauri/src/shell/window_pages.rs?raw";
import viteConfig from "../../vite.config.ts?raw";
import { PAGES, WINDOWS } from "./windows";

// 窗口清单（#147）有三处要一致：前端的 ./windows.ts、核心的 src-tauri/src/shell/window_pages.rs，
// 以及 src-tauri/capabilities 的窗口标签与根目录的 HTML 页面。Tauri 找不到页面文件时会退回 index.html，
// 拼错的页面名会悄悄打开主窗口，所以这里逐项核对。

const capabilities = import.meta.glob<{ windows?: string[] }>("../../src-tauri/capabilities/*.json", {
  eager: true,
  import: "default",
});
const htmlPages = import.meta.glob<string>("../../*.html", { query: "?raw", import: "default", eager: true });
const rustSources = import.meta.glob<string>("../../src-tauri/src/**/*.rs", {
  query: "?raw",
  import: "default",
  eager: true,
});
const entryScripts = import.meta.glob(["../main.tsx", "./*.tsx"]);

const SEEDS: Record<string, string> = { UiScale: "uiScale", Lang: "lang" };

/** window_pages.rs 里登记的窗口：标签、页面与预先写入的值。 */
function rustWindowList(source: string) {
  return [
    ...source.matchAll(
      /pub const \w+: WindowPage = WindowPage \{\s*label: "([^"]+)",\s*page: "([^"]+)",\s*seeds: &\[([^\]]*)\],?\s*\}/g,
    ),
  ].map(([, label, page, seeds]) => ({
    label,
    page,
    seeds: [...seeds.matchAll(/Seed::(\w+)/g)].map(([, seed]) => SEEDS[seed] ?? seed),
  }));
}

const pageUrl = (w: (typeof WINDOWS)[number]) => ("query" in w ? `${w.html}?${w.query}` : w.html);

describe("窗口清单", () => {
  it("前端与核心登记同样的窗口、页面与预先写入的值", () => {
    expect(rustWindowList(rustWindows)).toEqual(
      WINDOWS.map((w) => ({ label: w.label, page: pageUrl(w), seeds: [...w.seeds] })),
    );
  });

  it("capabilities 只给清单里的窗口，清单里的窗口都有权限", () => {
    const granted = new Set(Object.values(capabilities).flatMap((c) => c.windows ?? []));
    expect([...granted].sort()).toEqual(WINDOWS.map((w) => w.label).sort());
  });

  it("根目录的页面正是清单里的页面，每个页面写定自己的 data-view 并加载自己的入口脚本", () => {
    expect(Object.keys(htmlPages).sort()).toEqual(PAGES.map((page) => `../../${page}`).sort());
    for (const page of PAGES) {
      const html = htmlPages[`../../${page}`];
      const base = WINDOWS.find((w) => w.html === page && !("query" in w));
      expect(base, page).toBeDefined();
      expect(html.match(/<html\b[^>]*\sdata-view="([^"]+)"/)?.[1], page).toBe(base?.view);
      const scripts = [...html.matchAll(/<script type="module" src="\/src\/([^"]+)"><\/script>/g)].map(([, s]) => s);
      expect(scripts, page).toHaveLength(1);
      const script = page === "index.html" ? "main.tsx" : `entries/${base?.view}.tsx`;
      expect(scripts[0], page).toBe(script);
      const key = script === "main.tsx" ? "../main.tsx" : `./${script.slice("entries/".length)}`;
      expect(entryScripts[key], script).toBeDefined();
    }
  });

  it("每个窗口的标签只登记一次，借用页面的变体带 view 参数", () => {
    expect(new Set(WINDOWS.map((w) => w.label)).size).toBe(WINDOWS.length);
    expect(new Set(WINDOWS.map((w) => w.view)).size).toBe(WINDOWS.length);
    for (const w of WINDOWS) if ("query" in w) expect(w.query).toBe(`view=${w.view}`);
  });

  it("构建入口取自清单，核心只在 window_pages.rs 里写页面地址", () => {
    expect(viteConfig).toContain('import { PAGES } from "./src/entries/windows";');
    expect(viteConfig).toMatch(/input:\s*Object\.fromEntries\(\s*PAGES\.map\(/);
    const literal = Object.entries(rustSources)
      .filter(([path]) => !path.endsWith("/shell/window_pages.rs"))
      .filter(([, source]) => /WebviewUrl::App\(/.test(source))
      .map(([path]) => path);
    expect(literal).toEqual([]);
  });

  it("解析能认出 Rust 里的窗口登记", () => {
    const sample = `pub const X: WindowPage = WindowPage {
    label: "x",
    page: "x.html?view=y",
    seeds: &[Seed::UiScale, Seed::Lang],
};`;
    expect(rustWindowList(sample)).toEqual([{ label: "x", page: "x.html?view=y", seeds: ["uiScale", "lang"] }]);
  });
});
