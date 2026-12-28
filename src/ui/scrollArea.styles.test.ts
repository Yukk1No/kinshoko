import { describe, expect, it } from "vitest";
import { cssRule } from "./cssRule";
import { cssDecls, jsxTree, repoFiles, scrollsVertically } from "./popupWizard.scan";
import { SCROLL_BAR_HIT } from "./ScrollArea";

// 滚动条只有一种：滚动区（src/ui/ScrollArea.tsx，design/ui-system/scroll-area.md）。会滚的地方一律套它，
// 不给 ::-webkit-scrollbar 写样式，不用 scrollbar-gutter 或 overflow: scroll 为滚动条预留宽度。

// 会竖着滚的元素（overflow / overflow-y 为 auto 或 scroll）都是滚动区的视口，选择器登记在 VIEWPORTS。
// 全局细条已拆，不在这里的滚动元素会露出系统的灰色滚动条。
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
  "./dialogs-tasks.css: .k-task-more ul",
  "./dialogs-tasks.css: .k-task-cards-list",
  "../search/tag-groups.css: .k-groups-list",
  "../pixiv/pixiv-account.css: .pw-account-items",
  "../wall/wall.css: .wall",
  "../pixiv/pixiv.css: .pw-wall",
  "../pixiv/pixiv.css: .pw-results",
  "../pixiv/artist-directory.css: .pw-dir-index",
  "../desktop/capture-history.css: .capture-history",
  "../desktop/desk-groups.css: .desk-scroll",
  "../desktop/desk-groups.css: .desk-switcher-list",
  "../fidelity/fidelity-gate.css: .gate",
]);
// 会滚的 textarea 不写 overflow，样式扫描看不到：用到 <textarea 的文件要套 ScrollArea，不会滚的写明理由。
const STILL_TEXTAREAS: Record<string, string> = {
  "../settings/SettingsKeysPage.tsx": "按键录制框只有一行、只读，不会滚",
};

// 横向的标签条只是藏起滚动条（滚轮与拖动照常），不画滑块。
const HIDDEN_ONLY = new Set(["../pixiv/pixiv.css", "../wall/wall-floats.css"]);

const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });
const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const FORBIDDEN = [/::-webkit-scrollbar/, /scrollbar-gutter/, /scrollbar-color/];

describe("滚动条只由滚动区画", () => {
  it("样式表不给 ::-webkit-scrollbar 写样式，也不用 scrollbar-gutter、scrollbar-color", () => {
    const offenders = Object.entries(sheets).flatMap(([path, css]) =>
      FORBIDDEN.filter((pattern) => pattern.test(code(css))).map((pattern) => `${path}: ${pattern.source}`),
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
    const stale = [...HIDDEN_ONLY].filter((path) => !/scrollbar-width:\s*none/.test(code(sheets[path] ?? "")));
    expect(stale, "已经不藏滚动条，从 HIDDEN_ONLY 删掉").toEqual([]);
  });

  it("视口自己滚动：装着滚动区的浮层不再滚，滚动交给视口", () => {
    const css = code(sheets["./scroll-area.css"]);
    // 默认值的特异性为 0：视口自己的规则（如对话框高度过渡时的 overflow: hidden）总能盖过它。
    expect(css).toMatch(/:where\(\.k-scroll > \[data-k-scroll-viewport\]\) \{[^}]*overflow-y: auto;/);
    expect(css).toMatch(/\.k-popup:has\(> \.k-scroll\) \{[^}]*overflow: hidden;/);
  });

  it("分组长列表的位置气泡：深色胶囊、16 px 半粗、9 × 14 内边距，竖着居中在滑块中点，松开后淡出", () => {
    const css = code(sheets["./scroll-area.css"]);
    expect(cssRule(css, ".k-scrollbar-bubble")).toMatchObject({
      background: "var(--ink)",
      color: "var(--surface)",
      "font-size": "16px",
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

  it("全局细条已拆：令牌表里没有 --scroll-thumb*；高对比度时滚动区还原系统滚动条", () => {
    expect(code(sheets["../styles/tokens.css"])).not.toMatch(/--scroll-thumb/);
    expect(code(sheets["./scroll-area.css"])).toMatch(
      /@media \(forced-colors: active\) \{\s*\.k-scroll > \[data-k-scroll-viewport\] \{\s*scrollbar-width: auto;/,
    );
  });

  it("命中区的宽在 CSS 与脚本里是同一个数：图片墙按 SCROLL_BAR_HIT 给卡片右侧留位置", () => {
    expect(cssRule(code(sheets["./scroll-area.css"]), ".k-scroll")["--k-bar-hit"]).toBe(`${SCROLL_BAR_HIT}px`);
  });

  it("会竖着滚的元素都是滚动区的视口", () => {
    // 两个值的简写（hidden auto）与逻辑属性 overflow-block 也算。
    const scrolling = Object.entries(sheets).flatMap(([path, css]) =>
      cssDecls(path, css)
        .filter(scrollsVertically)
        .map((decl) => `${path}: ${decl.scope}`),
    );
    expect(scrolling.filter((key) => !VIEWPORTS.has(key))).toEqual([]);
    expect([...VIEWPORTS].filter((key) => !scrolling.includes(key))).toEqual([]);
  });

  it("登记的视口还有界面在用：类名已经没人画的样式要删掉，不留着当例外", () => {
    const files = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const used = new Set(jsxTree(repoFiles(files, "src/ui")).elements.flatMap((el) => [...el.classes]));
    const dead = [...VIEWPORTS].filter((key) =>
      [...key.slice(key.indexOf(": ")).matchAll(/\.([\w-]+)/g)].some(([, name]) => !used.has(name)),
    );
    expect(dead).toEqual([]);
  });

  it("会滚的 textarea 套在滚动区里", () => {
    const files = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const bare = Object.entries(files)
      .filter(([, source]) => source.includes("<textarea") && !source.includes("<ScrollArea"))
      .map(([path]) => path)
      .filter((path) => !(path in STILL_TEXTAREAS));
    expect(bare).toEqual([]);
    for (const path of Object.keys(STILL_TEXTAREAS))
      expect(files[path], `${path} 已不再有 textarea`).toContain("<textarea");
  });
  it("标签分组只按浮层实际可用高度分配列表，不再从窗口高度里预扣一段", () => {
    const popup = cssRule(sheets["./ui.css"], ".k-popup:where(:not([data-k-level]))");
    expect(popup["max-height"]).toContain("var(--available-height");
    const scroll = sheets["./scroll-area.css"];
    expect(cssRule(scroll, ".k-popup:has(> .k-scroll)")).toMatchObject({ display: "flex", "flex-direction": "column" });
    expect(cssRule(scroll, ".k-popup:has(> .k-scroll) > :not(.k-scroll)")["flex-shrink"]).toBe("0");
    const groups = code(sheets["../search/tag-groups.css"]);
    expect(cssRule(groups, ".k-groups-pop")["max-height"]).toBeUndefined();
    const list = cssRule(groups, ".k-groups-list");
    expect(list["overflow-y"]).toBe("auto");
    expect(list["max-height"]).toBeUndefined();
  });

  it("浮层不滚：滚动区隔着一层装在浮层里时，那一层可以缩，放不下时只缩滚动区", () => {
    // .k-popup:has(> .k-scroll) 只管直接装着滚动区的浮层；加相近标签的候选列表在组合框里，隔了一层。
    expect(cssRule(code(sheets["./ui.css"]), ".k-popup:where(:not([data-k-level]))").overflow).toBe("hidden");
    expect(cssRule(code(sheets["../search/search.css"]), ".k-add-similar > .k-combo")).toMatchObject({
      display: "flex",
      "flex-direction": "column",
      "min-height": "0",
    });
  });
});
