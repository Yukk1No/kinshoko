import tokens from "../styles/tokens.css?raw";
import { describe, expect, it } from "vitest";
import css from "./toast.css?raw";
import dialogsCss from "./dialogsCss";
import { cssRule } from "./cssRule";

/** 有对话框开着：正在退场的和留下缩回按钮的副本（src/ui/dialogOrigin.ts）不算。真实结构对不对得上见 Toast.test.tsx。 */
const DIALOG_OPEN = "body:has(> [data-base-ui-portal] .k-dialog:not([data-ending-style], .is-k-ghost))";

const rule = (selector: string) => cssRule(css, selector);

// 设计系统 v3（Toast）：右下角的磨砂卡片，与 Dock 同一种材质；图标放在凹槽里，语气只落在出错的图标颜色上，文字始终是 ink / ink-2。
// 几条提示收起叠在最新一条后面，悬停或聚焦时展开。
describe("轻提示是磨砂卡片（设计系统 v3）", () => {
  const toast = rule(".k-toast");

  it("所有轻提示共用宽度范围，与任务卡共用上限、内边距和间距", () => {
    expect(cssRule(tokens.replace(/\/\*[\s\S]*?\*\//g, ""), ":root")).toMatchObject({
      "--notice-min-w": "220px",
      "--notice-max-w": "340px",
      "--notice-pad": "8px",
      "--notice-gap": "12px",
    });
    expect(rule(".k-toasts").width).toBe("var(--notice-max-w)");
    expect(cssRule(dialogsCss, ".k-task-cards").width).toBe("var(--notice-max-w)");
    expect(toast).toMatchObject({
      "min-width": "min(var(--notice-min-w), 100%)",
      width: "fit-content",
      "max-width": "100%",
    });
    expect(rule(".k-toast-content")).toMatchObject({ padding: "var(--notice-pad)", gap: "var(--notice-gap)" });
    expect(cssRule(dialogsCss, ".k-task").padding).toBe("var(--notice-pad)");
    for (const selector of [".k-task.is-row", ".k-task-top"])
      expect(cssRule(dialogsCss, selector).gap).toBe("var(--notice-gap)");
  });

  it("浮动详情只留下窄缝时按通知可用宽度折行，撤销仍有完整命中区", () => {
    expect(rule(".k-toasts").container).toBe("toast-stack / inline-size");
    const compact = css.split("@container toast-stack (max-width: 220px) {")[1] ?? "";
    expect(cssRule(compact, ".k-toast-content")["flex-wrap"]).toBe("wrap");
    expect(cssRule(compact, ".k-toast-text").flex).toBe("1 1 100px");
    expect(rule(".k-toast-action").flex).toBe("none");
    expect(rule(".k-toast-action.is-icon").width).toBe("var(--h-sm)");
    expect(rule(".k-toast-action.is-icon::after").inset).toBe("-8px");
  });

  it("关闭按钮在左上角，不占行内空间，悬停或聚焦时不挤窄文字（#388）", () => {
    expect(rule(".k-toast-close")).toMatchObject({
      position: "absolute",
      top: "-6px",
      left: "-6px",
      width: "20px",
      height: "20px",
      "border-radius": "50%",
      opacity: "0",
    });
    expect(rule(".k-toast-close::after").inset).toBe("-4px");
    expect(rule(".k-toast:is(:hover, :focus-within) .k-toast-close")).toEqual({ opacity: "1" });
  });

  const failure = '.k-toast:is([data-tone="error"], [data-tone="alert"])';

  it("error 和 alert 的操作都用白底细边，悬停时换底色", () => {
    expect(rule(`${failure} .k-toast-action`)).toMatchObject({
      background: "var(--surface)",
      "box-shadow": "inset 0 0 0 1px var(--line-2)",
      color: "var(--ink)",
    });
    expect(rule(`${failure} .k-toast-action:hover`).background).toBe("var(--surface-2)");
  });

  it("error 和 alert 常显关闭按钮，叠在后面的提示收起时例外", () => {
    const error = `${failure} .k-toast-close`;
    const behind = ".k-toast:not([data-front], [data-expanded]) .k-toast-close";
    expect(rule(error).opacity).toBe("1");
    expect(rule(behind)).toMatchObject({ opacity: "0", "pointer-events": "none" });
    expect(css.indexOf(behind)).toBeGreaterThan(css.indexOf(error));
  });

  it("和导入任务卡同一处停靠，按图片墙量出的位置；底排浮动件不靠 body:has 写死让位（#388、#609）", () => {
    const shared = rule(":is(.k-toasts, .k-task-cards)");
    expect(shared["--notice-x"]).toBe(
      "min(var(--k-notice-right, 18px), max(18px, 100vw - 18px - var(--notice-min-w)))",
    );
    expect(shared["max-width"]).toBe("min(100vw - 36px, max(var(--notice-min-w), var(--k-notice-max, 100vw)))");
    for (const stack of [rule(".k-toasts"), cssRule(dialogsCss, ".k-task-cards")]) {
      expect(stack.right).toBeUndefined();
      expect(stack["max-width"]).toBeUndefined();
    }
    expect(rule(".k-toasts")["--notice-y"]).toBe("var(--k-notice-bottom, 18px)");
    expect(cssRule(dialogsCss, ".k-task-cards")["--notice-y"]).toBe(
      "calc(var(--k-notice-bottom, 18px) + var(--k-toast-stack, 0px))",
    );
    expect(css + dialogsCss).not.toContain("body:has(.selbar-float)");
    expect(css + dialogsCss).not.toContain("body:has(.viewer-dock)");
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
    const dock = rule(":is(.k-toasts, .k-task-cards)");
    expect(dock).toMatchObject({
      right: "0",
      bottom: "0",
      transition: "transform var(--t) var(--spring)",
      transform: "translate(calc(0px - var(--notice-x)), calc(0px - var(--notice-y)))",
    });
    expect(rule(".k-toast[data-front]")["anchor-name"]).toBe("--toast-front");
    expect(rule(".k-toast[data-front] ~ .k-toast:not([data-expanded])").width).toBe("anchor-size(--toast-front width)");
    expect(toast.transition).not.toMatch(/width|height|right|bottom/);
    expect(toast.transition).toContain("translate var(--t) var(--spring)");
  });

  it("导入任务卡和轻提示同一套外观：磨砂底、圆角、阴影、图标凹槽与标题字号（#388）", () => {
    const task = cssRule(dialogsCss, ".k-task");
    for (const key of ["background", "backdrop-filter", "border-radius", "box-shadow"])
      expect(task[key]).toBe(toast[key]);
    const icon = cssRule(dialogsCss, ".k-task-icon"),
      toastIcon = rule(".k-toast-icon");
    for (const key of ["background", "box-shadow", "border-radius", "color"]) expect(icon[key]).toBe(toastIcon[key]);
    expect(cssRule(dialogsCss, ".k-task-top b")["font-size"]).toBe(rule(".k-toast-title")["font-size"]);
    expect(cssRule(dialogsCss, ".k-task-top b")["font-weight"]).toBe(rule(".k-toast-title")["font-weight"]);
  });

  it("容器不接指针，只有看得见的卡片接：空处与藏起来的几条不挡下面的菜单", () => {
    expect(rule(".k-toasts")["pointer-events"]).toBe("none");
    expect(toast["pointer-events"]).toBe("auto");
    expect(rule(".k-toast[data-limited]")).toEqual({ opacity: "0", "pointer-events": "none" });
  });

  it("不写死颜色", () => {
    const block = css.replace(/\/\*[\s\S]*?\*\//g, "");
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
