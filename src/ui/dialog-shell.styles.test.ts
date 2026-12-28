import { describe, expect, it } from "vitest";
import tokens from "../styles/tokens.css?raw";
import { jsxProp, openingTags, stringPropValue, withoutExpressions } from "../test/jsxTags";
import { cssRule } from "./cssRule";
import uiDock from "./ui-dock.css?raw";

// 对话框的竖排节奏（组间、组内两档间距）、正文滚动区和固定底栏只由外壳定义（design/ui-system/layout-rules.md）。
// 各对话框只给宽度和自己的内容排版，不再重写外壳的竖排、间距、滚动，也不改外壳各部分的外边距。

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });

const SHELL_SHEET = "./ui-dock.css";
const SHELL_PARTS = ["k-dialog-head", "k-dialog-desc", "k-dialog-body", "k-dialog-foot", "k-dialog-x"];
/** 外壳在对话框本身上定的排版；对话框自己的类只能定宽度、起始高度这类尺寸。 */
const SHELL_LAYOUT =
  /^(?:display|flex-direction|flex-flow|gap|row-gap|overflow(?:-[xy])?|padding(?:-[\w-]+)?|max-height)$/;

// 有正当理由重写外壳的地方登记在这里，写明理由；键是“文件: 选择器”。
const SHELL_OVERRIDE_ALLOWLIST: Record<string, string> = {
  "../settings/settings.css: .k-dialog.k-settings-dialog":
    "设置是满版两栏：导栏贴边，正文在右栏里自己滚（.k-set-main），外壳不留内边距、最高 620 px",
  "../settings/settings.css: .k-settings-dialog > .k-dialog-body-area > .k-dialog-body":
    "设置的正文不另起滚动区，交给右栏的 .k-set-main；这里只让它撑满对话框、去掉焦点环外扩",
};

/** 所有 DialogShell / AlertDialog 写在 className 里的类（去掉 is-* 修饰）。 */
function popupClasses(): Set<string> {
  const found = new Set(["k-dialog"]);
  for (const source of Object.values(sources)) {
    for (const tag of [...openingTags(source, "DialogShell"), ...openingTags(source, "AlertDialog")]) {
      const value = stringPropValue(jsxProp(withoutExpressions(tag), "className"));
      for (const name of value?.split(/\s+/) ?? []) if (name && !name.startsWith("is-")) found.add(name);
    }
  }
  return found;
}

type Rule = { selector: string; subject: string[]; declarations: [string, string][] };

function rules(css: string): Rule[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => {
    const declarations = body
      .split(";")
      .map((d) => d.split(/:(.*)/s).map((s) => s.trim()) as [string, string])
      .filter(([name]) => name);
    return selectors.split(",").map((raw) => {
      const selector = raw.replace(/\s+/g, " ").trim();
      // 选择器最后一段（规则真正落在的元素）上的类
      const last = selector.split(/\s*[\s>+~]\s*/).pop() ?? "";
      const subject = [...last.matchAll(/\.([\w-]+)/g)].map(([, name]) => name);
      return { selector, subject, declarations };
    });
  });
}

/** 在别处改外壳排版的规则：落在对话框本身上的竖排、间距、滚动、内边距，落在外壳各部分上的任何样式，以及对话框里的负外边距。 */
export function shellOverrides(css: string, popups: Set<string>): string[] {
  return rules(css)
    .filter(({ selector, subject, declarations }) => {
      if (subject.some((name) => SHELL_PARTS.includes(name))) return true;
      if (subject.some((name) => popups.has(name)) && declarations.some(([name]) => SHELL_LAYOUT.test(name)))
        return true;
      const inside = [...popups, ...SHELL_PARTS, "k-dialog-height-inner"].some((name) =>
        new RegExp(`\\.${name}(?![\\w-])`).test(selector),
      );
      return inside && declarations.some(([name, value]) => /^margin/.test(name) && /(?:^|\s)-\d/.test(value));
    })
    .map(({ selector }) => selector);
}

describe("对话框外壳的节奏", () => {
  it("两档间距令牌：组间约为组内的 2 倍", () => {
    const value = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)px`).exec(tokens)?.[1]);
    expect(value("--dialog-gap")).toBe(2 * value("--dialog-gap-in"));
  });

  it("外壳自己竖排：标题组、正文、底栏之间是组间距，标题与说明、底栏按钮之间是组内距", () => {
    const dialog = cssRule(uiDock, ".k-dialog");
    expect(dialog.display).toBe("flex");
    expect(dialog["flex-direction"]).toBe("column");
    expect(dialog.gap).toBe("var(--dialog-gap)");
    expect(cssRule(uiDock, ".k-dialog-head").gap).toBe("var(--dialog-gap-in)");
    expect(cssRule(uiDock, ".k-dialog-foot").gap).toBe("var(--dialog-gap-in)");
    expect(cssRule(uiDock, ".k-dialog-desc").margin).toBe("0");
    expect(cssRule(uiDock, ".k-dialog-body").gap).toBe("var(--dialog-gap)");
    // 正文套在滚动区的外框里；自动高度的正文（.k-dialog-height）的 gap 是 inherit，外框得把对话框的间距接着传下去。
    expect(cssRule(uiDock, ".k-dialog-height").gap).toBe("inherit");
    expect(cssRule(uiDock, ".k-dialog-body-area").gap).toBe("inherit");
  });

  it("底栏的按钮由外壳靠右，调用方忘了撑开也不会落在左边", () => {
    expect(cssRule(uiDock, ".k-dialog-foot")["justify-content"]).toBe("flex-end");
  });

  it("窗口很窄时底栏的按钮折行，不从左边溢出去；平时仍是一行，长名称在按钮里省略", () => {
    expect(cssRule(uiDock, ".k-dialog-foot")["flex-wrap"]).toBeUndefined();
    const narrow = uiDock.match(/@media \(max-width: 480px\) \{\s*\.k-dialog-foot \{([^}]*)\}/)?.[1];
    expect(narrow?.trim()).toBe("flex-wrap: wrap;");
  });

  it("提醒正文里的预览不缩扁，移入正文的说明与标题仍隔组内距", () => {
    expect(cssRule(uiDock, ".k-dialog.is-alert .k-dialog-body > *")["flex-shrink"]).toBe("0");
    expect(cssRule(uiDock, ".k-dialog-head.has-description")["margin-bottom"]).toBe(
      "calc(var(--dialog-gap-in) - var(--dialog-gap))",
    );
    expect(uiDock).toMatch(
      /@media \(max-height: 340px\) \{\s*\.k-dialog\.is-alert \{[^}]*max-height: calc\(100vh - 24px\)/,
    );
  });

  it("正文是唯一会滚的一段，标题和底栏不缩也不滚", () => {
    const body = cssRule(uiDock, ".k-dialog-body");
    expect(body.overflow).toBe("auto");
    expect(body["min-height"]).toBe("0");
    expect(body.flex).toBe("0 1 auto");
    expect(cssRule(uiDock, ".k-dialog-head").flex).toBe("none");
    expect(cssRule(uiDock, ".k-dialog-foot").flex).toBe("none");
  });
});

describe("正文滚动时的边缘", () => {
  it("内容超出时上下边缘淡出，滚到头时那一侧收起；不接指针，也不盖住焦点环", () => {
    // `:is()` 里不能放伪元素，写进去整条规则会被丢掉：两侧共用的声明要写成并列的选择器。
    const both = uiDock.match(
      /\.k-dialog-body-area\[data-overflow\]::before,\s*\.k-dialog-body-area\[data-overflow\]::after \{([^}]*)\}/,
    )?.[1];
    expect(both).toContain("animation-timeline: --k-dialog-scroll;");
    expect(both).toContain("pointer-events: none;");
    expect(uiDock).toContain("animation-name: k-dialog-edge-out;");
    expect(uiDock).not.toMatch(/:is\([^)]*::(?:before|after)/);
    expect(cssRule(uiDock, ".k-dialog-body-area[data-overflow]")["timeline-scope"]).toBe("--k-dialog-scroll");
    expect(cssRule(uiDock, ".k-dialog-body-area > .k-dialog-body")["scroll-timeline"]).toBe("--k-dialog-scroll");
    expect(cssRule(uiDock, ".k-dialog-body")["scroll-padding-block"]).toBe("16px");
  });

  it("窄窗的危险确认：折行后两个按钮左右都对齐，不参差", () => {
    const narrow = uiDock.match(/@media \(max-width: 480px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(narrow).toMatch(/\.k-dialog\.is-alert > \.k-dialog-foot > \.k-btn \{\s*flex: 1 1 auto;/);
    expect(narrow).toMatch(/\.k-dialog\.is-alert > \.k-dialog-foot > \.k-grow \{\s*display: none;/);
  });
});

describe("对话框外壳的静态护栏", () => {
  it("各对话框不重写外壳的竖排、间距、滚动，也不改外壳各部分", () => {
    const popups = popupClasses();
    const offenders = Object.entries(sheets)
      .filter(([path]) => path !== SHELL_SHEET)
      .flatMap(([path, css]) => shellOverrides(css, popups).map((selector) => `${path}: ${selector}`));
    expect(offenders.filter((key) => !(key in SHELL_OVERRIDE_ALLOWLIST))).toEqual([]);
    expect(Object.keys(SHELL_OVERRIDE_ALLOWLIST).filter((key) => !offenders.includes(key))).toEqual([]);
  });

  it("扫描认得出改外壳的写法，也放过只改里面内容的写法", () => {
    const popups = new Set(["k-dialog", "k-wizard", "eagle-report"]);
    expect(
      shellOverrides(
        [
          ".k-dialog.k-wizard { width: 520px; display: flex; flex-direction: column; gap: 12px; }",
          ".eagle-report { overflow: auto }",
          ".k-wizard .k-dialog-desc { margin: -8px 0 2px; }",
          ".k-wizard .k-dialog-foot { margin-top: 4px; }",
          ".k-wizard .k-dialog-height-inner > .k-description[role=status] { margin: -6px 0 0; }",
        ].join("\n"),
        popups,
      ),
    ).toEqual([
      ".k-dialog.k-wizard",
      ".eagle-report",
      ".k-wizard .k-dialog-desc",
      ".k-wizard .k-dialog-foot",
      ".k-wizard .k-dialog-height-inner > .k-description[role=status]",
    ]);
    expect(
      shellOverrides(
        [
          ".k-dialog.k-wizard { width: min(520px, calc(100vw - 48px)); }",
          ".k-wizard > .k-dialog-foot > .k-btn { padding: 0 12px 0 0; }",
          ".k-wizard .k-steps { gap: 4px; margin: 0; }",
        ].join("\n"),
        popups,
      ),
    ).toEqual([]);
  });
});
