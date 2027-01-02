import tokens from "../styles/tokens.css?raw";
import { describe, expect, it } from "vitest";
import css from "./toast.css?raw";
import noticeCss from "./notice.css?raw";
import { cssRule } from "./cssRule";

/** 有对话框开着：正在退场的和留下缩回按钮的副本（src/ui/dialogOrigin.ts）不算。真实结构对不对得上见 Toast.test.tsx。 */
const DIALOG_OPEN = "body:has(> [data-base-ui-portal] .k-dialog:not([data-ending-style], .is-k-ghost))";

const rule = (selector: string) => cssRule(css, selector);
/** 轻提示与通知卡共用的外观和停靠。 */
const shared = (selector: string) => cssRule(noticeCss, selector);
const DOCK = ":is(.k-toasts, .k-notice-lane.k-scroll)";

// 设计系统 v3（Toast）：右下角的磨砂卡片，与 Dock 同一种材质；图标放在凹槽里，语气只落在出错的图标颜色上，文字始终是 ink / ink-2。
// 几条提示收起叠在最新一条后面，悬停或聚焦时展开。
describe("轻提示是磨砂卡片（设计系统 v3）", () => {
  const toast = rule(".k-toast");

  it("轻提示与通知卡共用宽度范围、内边距和间距", () => {
    expect(cssRule(tokens.replace(/\/\*[\s\S]*?\*\//g, ""), ":root")).toMatchObject({
      "--notice-min-w": "220px",
      "--notice-max-w": "340px",
      "--notice-pad": "8px",
      "--notice-gap": "12px",
    });
    expect(shared(DOCK).width).toBe("var(--notice-max-w)");
    expect(toast).toMatchObject({
      "min-width": "min(var(--notice-min-w), 100%)",
      width: "fit-content",
      "max-width": "100%",
    });
    expect(shared(".k-notice-row")).toMatchObject({ padding: "var(--notice-pad)", gap: "var(--notice-gap)" });
  });

  it("有通知卡在上面时，轻提示与它同宽", () => {
    expect(rule(".k-toasts:has(~ .k-notice-lane .k-notice) .k-toast")["min-width"]).toBe("100%");
  });

  it("浮动详情只留下窄缝时按通知可用宽度折行，撤销仍有完整命中区", () => {
    expect(shared(DOCK).container).toBe("notice / inline-size");
    const compact = noticeCss.split("@container notice (max-width: 220px) {")[1] ?? "";
    expect(cssRule(compact, ".k-notice-row")["flex-wrap"]).toBe("wrap");
    expect(cssRule(compact, ".k-notice-text").flex).toBe("1 1 100px");
    expect(shared(".k-notice-action").flex).toBe("none");
    expect(shared(".k-notice-action.is-icon").width).toBe("var(--h-sm)");
    expect(shared(".k-notice-action.is-icon::after").inset).toBe("-8px");
  });

  it("关闭按钮在左上角，不占行内空间，悬停或聚焦时不挤窄文字（#388）", () => {
    expect(shared(".k-notice-close")).toMatchObject({
      position: "absolute",
      top: "-6px",
      left: "-6px",
      width: "20px",
      height: "20px",
      "border-radius": "50%",
    });
    expect(rule(".k-toast-close").opacity).toBe("0");
    expect(shared(".k-notice-close::after").inset).toBe("-4px");
    expect(rule(".k-toast:is(:hover, :focus-within) .k-toast-close")).toEqual({ opacity: "1" });
  });

  const failure = '.k-toast:is([data-tone="error"], [data-tone="alert"])';

  it("操作默认是白底细边，悬停时换底色；顺手的下一步用浅樱粉底", () => {
    expect(shared(".k-notice-action")).toMatchObject({
      background: "var(--surface)",
      "box-shadow": "inset 0 0 0 1px var(--line-2)",
      color: "var(--ink)",
    });
    expect(shared(".k-notice-action:hover:not(:disabled)").background).toBe("var(--surface-2)");
    expect(shared(".k-notice-action.is-main").background).toBe("var(--accent-soft)");
  });

  it("error 和 alert 常显关闭按钮，叠在后面的提示收起时例外", () => {
    const error = `${failure} .k-toast-close`;
    const behind = ".k-toast:not([data-front], [data-expanded]) .k-toast-close";
    expect(rule(error).opacity).toBe("1");
    expect(rule(behind)).toMatchObject({ opacity: "0", "pointer-events": "none" });
    expect(css.indexOf(behind)).toBeGreaterThan(css.indexOf(error));
  });

  it("轻提示与通知卡停在同一处，按图片墙量出的位置；底排浮动件不靠 body:has 写死让位（#388、#609）", () => {
    const dock = shared(DOCK);
    expect(dock["--notice-x"]).toBe("min(var(--k-notice-right, 18px), max(18px, 100vw - 18px - var(--notice-min-w)))");
    expect(dock["max-width"]).toBe("min(100vw - 36px, max(var(--notice-min-w), var(--k-notice-max, 100vw)))");
    for (const lane of [rule(".k-toasts"), shared(".k-notice-lane")]) {
      expect(lane.right).toBeUndefined();
      expect(lane["max-width"]).toBeUndefined();
    }
    expect(rule(".k-toasts")["--notice-y"]).toBe("var(--k-notice-bottom, 18px)");
    expect(css + noticeCss).not.toContain("body:has(.selbar-float)");
    expect(css + noticeCss).not.toContain("body:has(.viewer-dock)");
  });

  it("通知卡排在轻提示上面：收起时让出一摞，展开时让出整列，不互相盖住", () => {
    expect(shared(".k-notice-lane")["--notice-y"]).toBe(
      "calc(var(--k-notice-bottom, 18px) + var(--k-toast-stack, 0px))",
    );
    expect(shared(".k-toasts[data-expanded] ~ .k-notice-lane")["--notice-y"]).toBe(
      "calc(var(--k-notice-bottom, 18px) + var(--k-toast-stack-open, 0px))",
    );
  });

  it("对话框开着时让到窗口顶部居中，一摞改往下叠；平时的一摞仍往上叠", () => {
    expect(rule(".k-toasts")["--k-toast-dir"]).toBe("-1");
    expect(rule(`${DIALOG_OPEN} .k-toasts`)).toEqual({
      "--k-toast-dir": "1",
      "--notice-x": "50vw",
      "--notice-y": "calc(100vh - 12px)",
      "max-width": "calc(100vw - 36px)",
    });
    expect(rule(`${DIALOG_OPEN} .k-toast`)).toEqual({ translate: "50% 100%", "transform-origin": "50% 0" });
    // 露边、展开与入场都按 --k-toast-dir 定方向，不另写一份朝上或朝下的位移。
    expect(toast["--offset-y"]).toContain("var(--k-toast-dir)");
    expect(toast.transform).toContain("var(--k-toast-dir)");
    expect(rule(".k-toast[data-starting-style]").transform).toContain("var(--k-toast-dir)");
    // 容器与卡片用同一档时长和曲线，整张卡片连着移过去。
    const dock = shared(DOCK);
    expect(dock).toMatchObject({
      right: "0",
      bottom: "0",
      transition: "transform var(--motion-toast)",
      transform: "translate(calc(0px - var(--notice-x)), calc(0px - var(--notice-y)))",
    });
    expect(rule(".k-toast[data-front]")["anchor-name"]).toBe("--toast-front");
    expect(rule(".k-toast[data-front] ~ .k-toast:not([data-expanded])").width).toBe("anchor-size(--toast-front width)");
    expect(toast.transition).not.toMatch(/width|height|right|bottom/);
    expect(toast.transition).toContain("translate var(--motion-toast)");
  });

  it("外观只有 notice.css 一份：磨砂底、圆角、阴影都不在 toast.css 里另写（#388）", () => {
    expect(shared(".k-notice")).toMatchObject({
      background: "var(--glass-bg)",
      "backdrop-filter": "var(--glass-blur)",
      "box-shadow": "var(--shadow-toast)",
    });
    for (const key of ["background", "backdrop-filter", "border-radius", "box-shadow"])
      expect(toast[key]).toBeUndefined();
  });

  it("容器不接指针，只有看得见的卡片接：空处与藏起来的几条不挡下面的菜单", () => {
    expect(shared(DOCK)["pointer-events"]).toBe("none");
    expect(shared(".k-notice")["pointer-events"]).toBe("auto");
    expect(rule(".k-toast[data-limited]")).toEqual({ opacity: "0", "pointer-events": "none" });
  });

  it("不写死颜色", () => {
    const block = (css + noticeCss).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}|rgba?\(/i);
  });
});

/** 同一块规则（连同外面的 @media 等）里写了两次的声明：后一次悄悄盖掉前一次。 */
function repeatedDeclarations(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];
  const open: { name: string; seen: Set<string> }[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (depth > 0 || !"{};".includes(ch)) continue;
    const piece = text.slice(start, i).trim().replace(/\s+/g, " ");
    start = i + 1;
    if (ch === "{") {
      open.push({ name: piece, seen: new Set() });
      continue;
    }
    const block = open.at(-1);
    const prop = /^([\w-]+)\s*:/.exec(piece)?.[1];
    if (block && prop) {
      if (block.seen.has(prop)) found.push(`${open.map((b) => b.name).join(" ")} ${prop}`);
      block.seen.add(prop);
    }
    if (ch === "}") open.pop();
  }
  return found;
}

describe("令牌在一块里只写一次", () => {
  it("tokens.css 没有同名令牌盖掉前一个", () => {
    expect(repeatedDeclarations(tokens)).toEqual([]);
  });

  it("输入槽是四层，通知图标的凹槽另有名字", () => {
    const root = cssRule(tokens.replace(/\/\*[\s\S]*?\*\//g, ""), ":root");
    expect(root["--well-inset"].match(/light-dark\(/g)).toHaveLength(4);
    expect(root["--notice-icon-inset"].match(/light-dark\(/g)).toHaveLength(2);
  });

  it("扫描认得出重复，也分得清不同的块", () => {
    expect(repeatedDeclarations(":root { --a: 1; --b: rgba(0; 0); --a: 2; }")).toEqual([":root --a"]);
    expect(repeatedDeclarations(":root { --a: 1; /* --a: 2; */ } @media (x: y) { :root { --a: 3; } }")).toEqual([]);
    expect(repeatedDeclarations("@media print { .a { color: red; color: blue } }")).toEqual(["@media print .a color"]);
  });
});
