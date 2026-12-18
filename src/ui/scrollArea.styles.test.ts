import { describe, expect, it } from "vitest";

// 滚动条只有一种：滚动区（src/ui/ScrollArea.tsx，design/ui-system/scroll-area.md）。新的滚动区一律套它，
// 不再给 ::-webkit-scrollbar 写样式，不用 scrollbar-gutter 或 overflow: scroll 为滚动条预留宽度。
// 还没迁过来的地方列在这里并写明理由；迁完一处就删掉一条。
const LEGACY: Record<string, { pattern: RegExp; reason: string }[]> = {
  "../styles/base.css": [
    {
      pattern: /::-webkit-scrollbar/,
      reason: "还没套滚动区的地方仍用这条全局细条；所有滚动区迁完后的最后一步拆掉它和 --scroll-thumb* 令牌",
    },
  ],
  "../settings/settings.css": [
    { pattern: /scrollbar-gutter/, reason: "设置对话框正文 .k-set-main 随对话框外壳改好后迁移" },
  ],
  "../pixiv/artist-directory.css": [
    { pattern: /scrollbar-gutter/, reason: "画师目录 .pw-dir-index 与图片墙、订阅墙一批迁移" },
  ],
};

// 横向的标签条只是藏起滚动条（滚轮与拖动照常），不画滑块。
const HIDDEN_ONLY = new Set(["../pixiv/pixiv.css", "../wall/wall-floats.css"]);

const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });
const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const FORBIDDEN = [/::-webkit-scrollbar/, /scrollbar-gutter/, /scrollbar-color/];

describe("滚动条只由滚动区画", () => {
  it("样式表不给 ::-webkit-scrollbar 写样式，也不用 scrollbar-gutter、scrollbar-color", () => {
    const offenders = Object.entries(sheets).flatMap(([path, css]) =>
      FORBIDDEN.filter((pattern) => pattern.test(code(css)))
        .filter((pattern) => !LEGACY[path]?.some((entry) => entry.pattern.source === pattern.source))
        .map((pattern) => `${path}: ${pattern.source}`),
    );
    expect(offenders).toEqual([]);
  });

  it("scrollbar-width 只写在滚动区自己的样式表里；横向标签条只许写 none", () => {
    const offenders = Object.entries(sheets)
      .filter(([path]) => path !== "./scroll-area.css")
      .flatMap(([path, css]) =>
        [...code(css).matchAll(/scrollbar-width:\s*([\w-]+)/g)]
          .filter(([, value]) => !(HIDDEN_ONLY.has(path) && value === "none"))
          .map(([declaration]) => `${path}: ${declaration}`),
      );
    expect(offenders).toEqual([]);
  });

  it("视口自己滚动：装着滚动区的浮层不再滚，滚动交给视口", () => {
    const css = code(sheets["./scroll-area.css"]);
    // 默认值的特异性为 0：视口自己的规则（如对话框高度过渡时的 overflow: hidden）总能盖过它。
    expect(css).toMatch(/:where\(\.k-scroll > \[data-k-scroll-viewport\]\) \{[^}]*overflow-y: auto;/);
    expect(css).toMatch(/\.k-popup:has\(> \.k-scroll\) \{[^}]*overflow: hidden;/);
  });

  it("Windows 高对比度下全局细条让开，系统滚动条回来", () => {
    expect(code(sheets["../styles/base.css"])).toMatch(
      /@media not \(forced-colors: active\) \{\s*::-webkit-scrollbar \{/,
    );
    expect(code(sheets["./scroll-area.css"])).toMatch(
      /@media \(forced-colors: active\) \{\s*\.k-scroll > \[data-k-scroll-viewport\] \{\s*scrollbar-width: auto;/,
    );
  });

  it("白名单里的每一条都还在用：迁完一处就删掉它的条目", () => {
    for (const [path, entries] of Object.entries(LEGACY)) {
      expect(sheets[path], `${path} 不存在`).toBeDefined();
      for (const { pattern } of entries)
        expect(code(sheets[path]), `${path} 已不再用 ${pattern.source}`).toMatch(pattern);
    }
  });
});
