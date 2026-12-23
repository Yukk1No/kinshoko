import postcss, { type Rule } from "postcss";
import { describe, expect, it } from "vitest";

// 图标规则（design/ui-system/icons.md）里能机器判断的部分。
const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });
// 渲染测试手拼的样例：图标还写着 lucide 的类名时，量到的不是界面里那条规则。
const scripts = import.meta.glob<string>("../../{scripts,e2e}/**/*.mjs", {
  query: "?raw",
  import: "default",
  eager: true,
});

// 还没换成 Kubai 的旧文件。新文件不能再从 lucide-react 引入；换完一个就从这里删一个。
const LUCIDE_ALLOWLIST = new Set<string>([
  // kubai-icons-react 到 0.31.1 都没有水平、垂直翻转（虚线中轴的一对三角）；待 Kubai 技能补绘或升包。
  "src/desktop/PinMenu.tsx",
  // kubai-icons-react 到 0.31.1 都没有 ArchiveRestore 或对应别名；待 Kubai 技能补绘或升包。
  "src/library/ImportCards.tsx",
  // kubai-icons-react 到 0.31.1 都没有水平翻转（虚线中轴的一对三角）；待 Kubai 技能补绘或升包。
  "src/viewer/ViewerParts.tsx",
]);

// 星形只表示智能功能（自动标签、模型给的标签），这几处长期保留；“新”“推荐”用别的图标。
const SPARKLES: Record<string, string> = {
  "src/library/TagPanel.tsx": "“自动标签”分组标题前",
  "src/tags/TagChip.tsx": "标签浮层里打标模型那一行前",
  "src/settings/AutoTaggingSettings.tsx": "设置里自动标签的模型一行",
  "src/settings/settingsTabs.tsx": "设置导栏的“自动标签”",
  "src/tagging/TaggingActivity.tsx": "右下角打标圆钮：打标、加载和核对时",
};
// 过渡：#1295 重做详情面板时会拿掉这一处，先后合入都不该让这条检查失败，所以不查过期；#1295 合入后删掉这一条。
const SPARKLES_LEAVING = new Set(["src/library/SelectionPanel.tsx"]);

// 0.31 起 `X` 和尖角箭头比以前大约三成（多数图标只大一成），放在控件里抢眼：叉号一律用 `XSmall`，箭头最大 13 px。
const CHEVRON_MAX = 13;

// 线宽不在 1.75 / 2 两档里的既有图标，各写理由。
const STROKE_ALLOWLIST: Record<string, string> = {
  "src/pixiv/PixivCardCorners.tsx: Check 2.5":
    "已收角标里 12 px 的勾，比 2 粗一档以便在缩略图上看清（既有设计，改动需负责人看图）",
};

// 同目录的文件键以 `./` 开头，其余以 `../` 开头；统一成仓库里的路径。
const srcPath = (key: string) =>
  key
    .replace(/^\.\//, "src/ui/")
    .replace(/^\.\.\/\.\.\//, "")
    .replace(/^\.\.\//, "src/");

const LUCIDE_IMPORT = /from\s+["']lucide-react["']/;
const KUBAI_SPECIFIER = /from\s+["'](kubai-icons-react[^"']*)["']/g;
const KUBAI_LINE_IMPORT = /import\s*\{([^}]*)\}\s*from\s*["']kubai-icons-react\/line["']/g;
const STROKES = new Set(["1.75", "2"]);

/** 文件里从 kubai-icons-react/line 引入的组件名（含 `as` 改名后的名字）。 */
export function kubaiNames(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(KUBAI_LINE_IMPORT)) {
    for (const part of match[1].split(",")) {
      const item = part.trim().replace(/^type\s+/, "");
      if (!item) continue;
      const [name, alias] = item.split(/\s+as\s+/);
      names.push(alias ?? name);
    }
  }
  return names;
}

/** 一个文件里违反图标规则的地方，形如 `Check strokeWidth 2.5`。 */
export function iconProblems(source: string): string[] {
  const problems: string[] = [];
  for (const match of source.matchAll(KUBAI_SPECIFIER)) {
    if (match[1] !== "kubai-icons-react/line") problems.push(`import ${match[1]}`);
  }
  for (const name of kubaiNames(source)) {
    for (const element of source.matchAll(new RegExp(`<${name}\\b([^>]*?)/?>`, "gs"))) {
      const props = element[1];
      if (/\{\.\.\./.test(props)) continue;
      const stroke = props.match(/strokeWidth=\{?"?([^"}\s]+)/)?.[1];
      if (stroke && !STROKES.has(stroke)) problems.push(`${name} ${stroke}`);
      if (/\b(?:color|variant)=/.test(props)) problems.push(`${name} color/variant`);
      if (!/\btrigger=/.test(props)) problems.push(`${name} no trigger`);
    }
  }
  return problems;
}

/** 画得太大的叉号与尖角箭头，形如 `X`、`ChevronDown 16`。 */
export function oversizedMarks(source: string): string[] {
  const problems: string[] = kubaiNames(source).filter((name) => name === "X");
  for (const [, name, size] of source.matchAll(/<(Chevron(?:Left|Right|Up|Down))\b[^>]*?\bsize=\{(\d+)\}/g))
    if (Number(size) > CHEVRON_MAX) problems.push(`${name} ${size}`);
  return problems;
}

/** 引入了星形图标（`Sparkles` 及其变体，不管改成什么名字）。 */
export const usesSparkles = (source: string): boolean =>
  [...source.matchAll(KUBAI_LINE_IMPORT)].some((match) => /(?:^|[\s,])Sparkles?\w*/.test(match[1]));

/** 样式表里按 lucide 类名（`.lucide`、`.lucide-check`、`[class*="lucide"]`）认图标的选择器。 */
export function lucideSelectors(css: string): string[] {
  const found: string[] = [];
  postcss.parse(css).walkRules((rule: Rule) => {
    for (const selector of rule.selectors) {
      const text = selector
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (/\.lucide(?![A-Za-z0-9_])|\[\s*class[^\]]*lucide/i.test(text)) found.push(text);
    }
  });
  return found;
}

/** 手拼的样例里带 lucide 类名的元素。 */
export const lucideSamples = (source: string): string[] => source.match(/\bclass=\\?["'][^"']*\blucide\b/g) ?? [];

describe("图标护栏", () => {
  it("lucide-react 只留在登记过的旧文件里", () => {
    const found = Object.entries(sources)
      .filter(([, source]) => LUCIDE_IMPORT.test(source))
      .map(([key]) => srcPath(key));
    const unlisted = found.filter((key) => !LUCIDE_ALLOWLIST.has(key));
    const stale = [...LUCIDE_ALLOWLIST].filter((key) => !found.includes(key));
    expect({ unlisted, stale }, "新界面从 kubai-icons-react/line 引入；换完的文件从登记表里删掉").toEqual({
      unlisted: [],
      stale: [],
    });
  });

  it("样式不按 lucide 的类名认图标：图标换成 Kubai 后这类规则不报错，只是不再生效", () => {
    const hits = Object.entries(sheets).flatMap(([key, css]) =>
      lucideSelectors(css).map((selector) => `${srcPath(key)}: ${selector}`),
    );
    expect(hits, "Kubai 图标用 .kubai-icon；还留着的 lucide 图标由调用处传自己的 className").toEqual([]);
  });

  it("渲染测试的样例不用 lucide 的类名", () => {
    const hits = Object.entries(scripts).flatMap(([key, source]) =>
      lucideSamples(source).map((text) => `${srcPath(key)}: ${text}`),
    );
    expect(hits, '样例里的图标写 class="kubai-icon kubai-line"').toEqual([]);
  });

  it("Kubai 图标只用线性风格；不传 color / variant；线宽 1.75 或 2；写明 trigger", () => {
    const problems = Object.entries(sources).flatMap(([key, source]) =>
      iconProblems(source).map((problem) => `${srcPath(key)}: ${problem}`),
    );
    const unlisted = problems.filter((problem) => !(problem in STROKE_ALLOWLIST));
    const stale = Object.keys(STROKE_ALLOWLIST).filter((entry) => !problems.includes(entry));
    expect(
      { unlisted, stale },
      '能点的控件里传 trigger="parent" 并给控件加 data-kubai-trigger，别处传 trigger="none"（design/ui-system/icons.md）',
    ).toEqual({ unlisted: [], stale: [] });
  });

  it("叉号用 XSmall，尖角箭头不超过 13 px", () => {
    const hits = Object.entries(sources).flatMap(([key, source]) =>
      oversizedMarks(source).map((mark) => `${srcPath(key)}: ${mark}`),
    );
    expect(hits, "尺寸见 design/ui-system/icons.md「尺寸与线宽」").toEqual([]);
    expect(
      oversizedMarks(
        'import { X, ChevronDown } from "kubai-icons-react/line";\n<ChevronDown trigger="none" size={16} />',
      ),
    ).toEqual(["X", "ChevronDown 16"]);
    expect(
      oversizedMarks('import { XSmall, ChevronDown } from "kubai-icons-react/line";\n<ChevronDown size={13} />'),
    ).toEqual([]);
  });

  it("星形只用在智能功能上", () => {
    const found = Object.entries(sources)
      .filter(([, source]) => usesSparkles(source))
      .map(([key]) => srcPath(key));
    expect({
      unlisted: found.filter((file) => !(file in SPARKLES) && !SPARKLES_LEAVING.has(file)),
      stale: Object.keys(SPARKLES).filter((file) => !found.includes(file)),
    }).toEqual({ unlisted: [], stale: [] });
    expect(usesSparkles('import { Clock, Sparkles as New } from "kubai-icons-react/line";')).toBe(true);
    expect(usesSparkles('import { Clock } from "kubai-icons-react/line"; // 原来是 Sparkles')).toBe(false);
  });

  it("lucide 选择器的扫描认得出各种写法，不误报注释、属性值与别的类名", () => {
    const css = [
      "/* .lucide 的旧规则 */",
      ".a > .lucide, .b { color: red }",
      "@media (min-width: 1px) { .c:has(> :is(.lucide, .kubai-icon)) { gap: 1px } }",
      ".d { & svg.lucide-check { flex: none } }",
      '.e [class*="lucide"] { flex: none }',
      '.f .kubai-icon::before { content: ".lucide" }',
      ".lucidely { flex: none }",
    ].join("\n");
    expect(lucideSelectors(css)).toEqual([
      ".a > .lucide",
      ".c:has(> :is(.lucide, .kubai-icon))",
      "& svg.lucide-check",
      '.e [class*="lucide"]',
    ]);
    expect(lucideSamples('<svg class="lucide" />')).toEqual(['class="lucide']);
    expect(lucideSamples('import { X } from "lucide-react"; // 照 lucide 1.52 的 Images')).toEqual([]);
  });

  it("扫描规则认得出违规写法", () => {
    const bad = [
      'import { Folder } from "kubai-icons-react";',
      'import { Gear as Cog } from "kubai-icons-react/line";',
      '<Cog size={16} strokeWidth={1.5} trigger="none" />',
      '<Cog size={16} color="red" trigger="none" />',
      "<Cog size={16} strokeWidth={2} />",
    ].join("\n");
    expect(iconProblems(bad)).toEqual(["import kubai-icons-react", "Cog 1.5", "Cog color/variant", "Cog no trigger"]);
    expect(
      iconProblems('import { X } from "kubai-icons-react/line";\n<X size={12} strokeWidth={2} trigger="parent" />'),
    ).toEqual([]);
  });
});
