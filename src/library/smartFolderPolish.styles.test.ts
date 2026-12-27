import { describe, expect, it } from "vitest";
import { appCss } from "../test/appCss";
import { flatCss, flatRules } from "../test/flatCss";

// 侧栏的手感打磨（Item #176 PR 1/2）：jsdom 不做布局，这里锁住几条声明。
const rules = flatRules(appCss);
/** 选择器（逗号分开的某一段）正好是 `selector` 的那些规则里的声明。 */
const declarations = (selector: string) =>
  new Map(
    rules
      .filter((rule) =>
        rule
          .slice(0, rule.indexOf("{"))
          .split(",")
          .some((part) => part.trim() === selector),
      )
      .flatMap((rule) => rule.slice(rule.indexOf("{") + 1, -1).split(";"))
      .filter((decl) => decl.includes(":"))
      .map((decl) => {
        const [name, ...rest] = decl.split(":");
        return [name!.trim(), rest.join(":").trim()] as const;
      }),
  );

describe("智能文件夹工作台", () => {
  it("按工作台的可用宽度排版", () => {
    expect(declarations(".smart-folder-bench").get("container-type")).toBe("inline-size");
  });

  it.each([
    [440, 2, 4],
    [280, 1, 3],
  ])("宽度不超过 %i px 时常用标签和预览一起降列", (width, tags, cards) => {
    const queries = flatCss(appCss).match(/@container [^{]+\{(?:[^{}]|\{[^{}]*\})*\}/g);
    const query = queries?.find(
      (block) => block.startsWith(`@container (max-width: ${width}px)`) && block.includes(".smart-folder-tags"),
    );
    expect(query).toContain(`.smart-folder-tags { grid-template-columns: repeat(${tags}, minmax(0, 1fr));`);
    expect(query).toContain(`.smart-folder-cards { grid-template-columns: repeat(${cards}, minmax(0, 1fr));`);
  });
});

describe("侧栏的名字框", () => {
  it("和一行同样的高度、内边距与图标间距，框占满名字到张数那一段", () => {
    const row = declarations(".k-row");
    const name = declarations(".sidebar-name");
    for (const prop of ["height", "padding", "gap"]) expect(name.get(prop)).toBe(row.get(prop));
    expect(declarations(".sidebar-name > .k-input").get("flex")).toBe("1");
    expect(declarations(".sidebar-tree > li > .sidebar-name").get("margin-left")).toBe("calc(var(--depth, 0) * 16px)");
  });
});

describe("智能文件夹的一行", () => {
  it("图片拖过时淡到不能用的那一档，不高亮", () => {
    expect(declarations(".smart-folder-row[data-refuse]").get("opacity")).toBe("var(--disabled-opacity)");
    expect(declarations(".smart-folder-row[data-refuse]").has("box-shadow")).toBe(false);
  });

  it("存好后自己落过来的焦点不画环", () => {
    expect(declarations(".smart-folder-row[data-quiet-focus]:focus-visible").get("outline")).toBe("none");
  });

  it("放大镜比文件夹线框深一档，选中的分支里随图标变色", () => {
    // 选择器里的 :is(…) 带逗号，按整条规则找。
    const deeper = rules.filter((rule) => rule.includes("--ki-b: var(--ink-2)"));
    expect(deeper).toHaveLength(1);
    expect(deeper[0]).toContain(":is(.smart-folder-row, .sidebar-name):not([aria-current])");
    expect(
      declarations("li[data-branch] > .k-fluid-row .smart-folder-row .kubai-icon-folder-search").get("--ki-b"),
    ).toBe("currentColor");
  });
});
