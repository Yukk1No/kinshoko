import { describe, expect, it } from "vitest";
import { cssRule } from "./cssRule";
import { SCROLL_BAR_HIT } from "./ScrollArea";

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
};

// 会竖着滚的元素（overflow / overflow-y 为 auto 或 scroll）都是滚动区的视口，选择器登记在 VIEWPORTS；
// 还没迁的列在 PENDING 并写明理由。全局细条（base.css）要等 PENDING 清空才能拆。
const VIEWPORTS = new Set([
  "./scroll-area.css: :where(.k-scroll > [data-k-scroll-viewport])",
  "../shell/inspector.css: .insp-body",
  "../shell/sidebar.css: .side-scroll",
  "../shell/welcome.css: .library-start-content",
  "./fields.css: .k-listbox",
  "../pixiv/pixiv-dock.css: .pw-recent-list",
  "../pixiv/pixiv-dock.css: .pw-dock-tray-body",
  "../pixiv/pixiv-dock.css: .pw-dock-tray-list",
  "./ui-dock.css: .k-dialog-body",
  "./ui-dock.css: .k-dialog-height",
  "../settings/settings.css: .k-set-tabs",
  "../settings/settings.css: .settings-diagnostics",
  "../settings/settings.css: .k-settings .settings-diagnostics",
  "./dialogs-tasks.css: .k-task-more ul",
  "./dialogs-tasks.css: .k-task-cards-list",
  "../search/tag-groups.css: .k-groups-list",
  "../pixiv/pixiv-account.css: .pw-account-items",
  "../wall/wall.css: .wall",
  "../pixiv/pixiv.css: .pw-wall",
  "../pixiv/pixiv.css: .pw-results",
  "../pixiv/artist-directory.css: .pw-dir-index",
  "../desktop/capture-history.css: .capture-history",
  "../desktop/desk-groups.css: .desk-card-body",
]);
const PENDING: Record<string, string> = {
  // 装着滚动区时由 .k-popup:has(> .k-scroll) 改成 overflow: hidden，只做外框。
  "./ui.css: .k-popup:where(:not([data-k-level]))": "浮层的外框；里面套了滚动区时不再自己滚",
  "./ui-dock.css: .k-dialog": "对话框的兜底：正文缩到最小仍放不下（窗口极矮）时整个对话框滚",
  "../shell/sidebar.css: .sidebar": "文件夹树在 .side-scroll 里，高度不受限，自己不会滚",
  "../shell/sidebar.css: .sidebar-slot .selection": "没有元素用这个类",
  "../shell/sidebar.css: .sidebar-slot .sidebar-tag-groups": "标签分组只在对话框与设置里打开，不在侧栏里",
  "../fidelity/fidelity-gate.css: .gate": "还原度门槛实验页，开发时才打开",
  "../desktop/capture-history.css: .reference-groups": "参考组侧栏本身，与详情栏的备注输入框一起在拆全局细条的 PR 里迁",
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

  it("分组长列表的位置气泡：深色胶囊、15 px 半粗、9 × 14 内边距，竖着居中在滑块中点，松开后淡出", () => {
    const css = code(sheets["./scroll-area.css"]);
    expect(cssRule(css, ".k-scrollbar-bubble")).toMatchObject({
      background: "var(--ink)",
      color: "var(--surface)",
      "font-size": "15px",
      "font-weight": "600",
      padding: "9px 14px",
      translate: "0 -50%",
      opacity: "0",
      "pointer-events": "none",
      transition: "opacity var(--t-fast) var(--ease)",
    });
    expect(cssRule(css, ".k-scroll[data-bubble] > .k-scrollbar > .k-scrollbar-bubble")).toMatchObject({
      opacity: "1",
      transition: "none",
    });
  });

  it("Windows 高对比度下全局细条让开，系统滚动条回来", () => {
    expect(code(sheets["../styles/base.css"])).toMatch(
      /@media not \(forced-colors: active\) \{\s*::-webkit-scrollbar \{/,
    );
    expect(code(sheets["./scroll-area.css"])).toMatch(
      /@media \(forced-colors: active\) \{\s*\.k-scroll > \[data-k-scroll-viewport\] \{\s*scrollbar-width: auto;/,
    );
  });

  it("命中区的宽在 CSS 与脚本里是同一个数：图片墙按 SCROLL_BAR_HIT 给卡片右侧留位置", () => {
    expect(cssRule(code(sheets["./scroll-area.css"]), ".k-scroll")["--k-bar-hit"]).toBe(`${SCROLL_BAR_HIT}px`);
  });

  it("会竖着滚的元素都是滚动区的视口，没迁的登记在 PENDING", () => {
    const scrolling = Object.entries(sheets).flatMap(([path, css]) =>
      [...code(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, , body]) => /(^|[;\s])overflow(-y)?:\s*(auto|scroll)/.test(body))
        .map(([, selector]) => `${path}: ${selector.trim().replace(/\s+/g, " ")}`),
    );
    expect(scrolling.filter((key) => !VIEWPORTS.has(key) && !(key in PENDING))).toEqual([]);
    expect([...VIEWPORTS, ...Object.keys(PENDING)].filter((key) => !scrolling.includes(key))).toEqual([]);
  });

  it("白名单里的每一条都还在用：迁完一处就删掉它的条目", () => {
    for (const [path, entries] of Object.entries(LEGACY)) {
      expect(sheets[path], `${path} 不存在`).toBeDefined();
      for (const { pattern } of entries)
        expect(code(sheets[path]), `${path} 已不再用 ${pattern.source}`).toMatch(pattern);
    }
  });
});
