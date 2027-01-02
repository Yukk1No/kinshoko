import { describe, expect, it } from "vitest";

// 右下角通知只有一套（design/ui-system/notifications.md）：业务写 useToast / usePersistentToast / <NoticeCard>，
// 停在哪、长什么样归 src/ui/ 里的这几个文件。这里扫描全部源码，另画一套的当场失败。
// 名单里的每一条都要写理由；规则删掉后名单里也要删。

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });

/** 通知层自己：只有它们能画外观、写停靠变量、用 Base UI 的 Toast。 */
const LAYER = new Set(["./Toast.tsx", "./NoticeCard.tsx", "./noticeDock.ts", "./notice.css", "./toast.css"]);

/** 固定在窗口上的东西。通知不在这里：它用通知层；确实是别的浮动件（遮罩、拖影、整窗的层）才登记。 */
const FIXED: Record<string, string> = {
  "../desktop/capture.css: .desktop-menu-backdrop": "钉图菜单窗口里接点按的底，铺满那个窗口",
  "../desktop/capture.css: .capture": "截图框选铺满整个屏幕窗口",
  "./ui-dock.css: .k-backdrop": "对话框的遮罩，铺满窗口",
  "./ui-dock.css: .k-dialog": "对话框外壳，居中",
  "./notice.css: :is(.k-toasts, .k-notice-lane.k-scroll)": "通知层自己：轻提示与通知卡停靠的角",
  "./dialogs-tasks.css: .k-drop-hint": "拖文件进窗口时的提示，铺满窗口、松手就走",
  "./menu.css: .k-menu-debug": "菜单调试画面，只在开发时出现",
  "./menu.css: .k-menu-debug-timer": "菜单调试读数，只在开发时出现",
  "../viewer/viewer.css: .viewer-flight[data-window]": "查看器开合时飞行的画，结束就拿掉",
  "../viewer/viewer.css: :is(.main-shadow, .pw-main, .app-main-centered):has(.viewer[data-focus])":
    "只看画时舞台占满窗口",
  "../shell/sidebar.css: .folder-drag-ghost": "拖文件夹时挂在指针旁的那一张",
  "../shell/sidebar.css: .folder-drag-line": "拖文件夹的落点线",
  "../shell/seal-fx.css: .fx-layer": "界面特效层，铺满窗口",
  "../shell/startup-splash.css: .startup-splash": "启动画面，铺满窗口",
  "./scroll/probe.ts": "量系统滚动条宽度的探针，看不见，量完就拿掉",
  "../wall/PointPicker.tsx": "右键处的零尺寸锚点，选择浮层按它定位",
};

/** 绝对定位、离右边和底边都空着一段的东西：看起来就是右下角浮件。都是常驻的控件，不是通知。 */
const CORNERS: Record<string, string> = {
  "../wall/wall-floats.css: .k-wall-corner": "图片大小与打标圆钮，通知按它让位",
  "../wall/wall-floats.css: .k-wall-raised": "单独升起的打标圆钮，通知按它让位",
  "../pixiv/pixiv-dock.css: .pw-density": "订阅页的图片大小圆钮，通知按它让位",
  "../pixiv/pixiv-dock.css: .pw-tagging": "订阅页的打标圆钮，通知按它让位",
};

const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const script = (ts: string) => ts.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

function rules(css: string): [string, string][] {
  return [...code(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [
    selector
      .slice(selector.lastIndexOf(";") + 1)
      .trim()
      .replace(/\s+/g, " "),
    body,
  ]);
}
const decl = (body: string, name: string) =>
  new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+)`).exec(body)?.[1].trim() ?? null;

const fixedRules = (css: string) =>
  rules(css)
    .filter(([, body]) => decl(body, "position") === "fixed")
    .map(([selector]) => selector);
const fixedInline = (ts: string) => /position:\s*["'`]?fixed\b/.test(script(ts));

/** 两边都离开边线至少 12 px：贴边的角标（2–8 px）与铺满的层（0）不算。 */
function cornerRules(css: string): string[] {
  const away = (value: string | null | undefined) => !!value && /\d/.test(value) && !(Number.parseFloat(value) < 12);
  /** `inset` 的右、下两边（上 右 下 左，缺的照 CSS 补）。 */
  const inset = (body: string) => decl(body, "inset")?.match(/[a-z-]+\([^()]*(?:\([^()]*\)[^()]*)*\)|\S+/g) ?? [];
  return rules(css)
    .filter(([, body]) => decl(body, "position") === "absolute")
    .filter(([, body]) => {
      const [top, right = top, bottom = top] = inset(body);
      // 四边一样的 inset 是铺满，不是停在角上。
      if (right && right === top && bottom === top) return false;
      return away(decl(body, "right") ?? right) && away(decl(body, "bottom") ?? bottom);
    })
    .map(([selector]) => selector);
}

const importsToast = (ts: string) =>
  /["']@base-ui\/react\/toast["'/]/.test(script(ts)) ||
  /\{[^}]*\bToast\b[^}]*\}\s*from\s*["']@base-ui\/react["']/.test(script(ts));
/** 类名与选择器里的通知件。`k-notice-*` 的根变量另看。 */
const NOTICE_CLASS = /(?<![\w-])k-(?:notice|toast|toasts|task)(?![a-z])/;
const NOTICE_VAR = /--(?:k-notice|k-toast|notice)-|--shadow-toast\b/;

const outside = (files: Record<string, string>, hit: (text: string) => boolean, allowed: Record<string, string> = {}) =>
  Object.entries(files)
    .filter(([path, text]) => !LAYER.has(path) && !(path in allowed) && hit(text))
    .map(([path]) => path);

describe("右下角通知只有一套", () => {
  it("固定在窗口上的东西都登记过：新的通知用 useToast 或 <NoticeCard>，不自己定位", () => {
    const found = [
      ...Object.entries(sheets).flatMap(([path, css]) => fixedRules(css).map((selector) => `${path}: ${selector}`)),
      ...Object.entries(sources)
        .filter(([, text]) => fixedInline(text))
        .map(([path]) => path),
    ];
    expect(found.filter((key) => !(key in FIXED))).toEqual([]);
    expect(Object.keys(FIXED).filter((key) => !found.includes(key))).toEqual([]);
  });

  it("停在右下角的绝对定位也登记过", () => {
    const found = Object.entries(sheets).flatMap(([path, css]) =>
      cornerRules(css).map((selector) => `${path}: ${selector}`),
    );
    expect(found.filter((key) => !(key in CORNERS))).toEqual([]);
    expect(Object.keys(CORNERS).filter((key) => !found.includes(key))).toEqual([]);
  });

  it("Base UI 的 Toast 只在通知层里用", () => {
    expect(outside(sources, importsToast)).toEqual([]);
  });

  it("业务组件不写通知的类名，只传内容", () => {
    const selectors = {
      "../keymap/overlay.ts": "判断有没有浮层开着时排除轻提示",
      "./modal.ts": "判断是不是模态时排除轻提示",
    };
    expect(outside(sources, (text) => NOTICE_CLASS.test(script(text)), selectors)).toEqual([]);
  });

  it("别的样式表不改写通知，也不拿它的阴影、尺寸与停靠变量另画一张", () => {
    const allowed = { "../styles/tokens.css": "令牌在这里定义", "./text-select.css": "出错的提示能选中文字" };
    expect(outside(sheets, (css) => NOTICE_CLASS.test(code(css)) || NOTICE_VAR.test(code(css)), allowed)).toEqual([]);
  });

  it("停靠变量只经 noticeDock 写", () => {
    expect(outside(sources, (text) => /--k-notice-/.test(script(text)))).toEqual([]);
  });

  it("登记都写了理由", () => {
    expect([...Object.values(FIXED), ...Object.values(CORNERS)].every((reason) => reason.trim().length > 0)).toBe(true);
  });

  it("扫描认得出另画的一套", () => {
    expect(
      fixedRules(".a { position: fixed; right: 18px } /* .b { position: fixed } */ .c { position: sticky }"),
    ).toEqual([".a"]);
    expect(fixedRules("@media (width > 1px) { .in { color: red; position: fixed; } }")).toHaveLength(1);
    expect(fixedInline('<div style={{ position: "fixed", right: 18 }} />')).toBe(true);
    expect(fixedInline("el.style.cssText = `position:fixed;bottom:0`")).toBe(true);
    expect(fixedInline('// position: "fixed" 不用\nconst position = "absolute";')).toBe(false);
    expect(cornerRules(".card { position: absolute; right: 24px; bottom: 20px; }")).toEqual([".card"]);
    expect(cornerRules(".card { position: absolute; right: var(--x, 24px); bottom: calc(20px + 8px); }")).toEqual([
      ".card",
    ]);
    expect(cornerRules(".card { position: absolute; inset: auto 18px calc(18px + 2px) auto; }")).toEqual([".card"]);
    expect(cornerRules(".sheet { position: absolute; inset: 12px; }")).toEqual([]);
    expect(cornerRules(".mark { position: absolute; right: 8px; bottom: 8px; }")).toEqual([]);
    expect(cornerRules(".fill { position: absolute; right: 0; bottom: 0; }")).toEqual([]);
    expect(importsToast('import { Toast } from "@base-ui/react/toast";')).toBe(true);
    expect(importsToast('import { Menu, Toast } from "@base-ui/react";')).toBe(true);
    expect(importsToast('import { useToast } from "../ui/Toast";')).toBe(false);
    for (const own of ['className="k-task"', 'className="x k-notice-line"', '".k-toast-title"', ".k-toasts"])
      expect(NOTICE_CLASS.test(own), own).toBe(true);
    for (const other of ["k-tasks-page", "--k-notice-right", "pk-toast"])
      expect(NOTICE_CLASS.test(other), other).toBe(false);
    expect(NOTICE_VAR.test(".mine { box-shadow: var(--shadow-toast); }")).toBe(true);
    expect(NOTICE_VAR.test(".mine { width: var(--notice-max-w); }")).toBe(true);
  });
});
