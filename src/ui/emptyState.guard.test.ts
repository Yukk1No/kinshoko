import { parseSync } from "rolldown/utils";
import { describe, expect, it } from "vitest";
import { type Exemption, type Hit, allDecls, jsxTree, repoFiles, settle } from "./popupWizard.scan";

// 空状态只用 src/ui/EmptyState.tsx（design/ui-system/visual-and-motion.md「空状态」）。旧类名由 empty-state.styles.test.ts 挡，
// 这里挡新长出来的：名单空着时直接画一个 <p>，或另起一个 xxx-empty 类。只看得见写在 JSX 条件里的 `.length`、`.size`；
// 先存进变量再判断的（`const none = !list.length`）看不出来，靠类名那条与评审。
const sources = repoFiles(
  import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.*", "!../**/*.fixtures.*", "!../test/**"], {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  "src/ui",
);

const sheets = repoFiles(
  import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true }),
  "src/ui",
);

type Node = { type: string; start: number } & Record<string, unknown>;
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";
const childrenOf = (node: Node) =>
  Object.values(node).flatMap((value) => (Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []));

/** 去掉外面的括号与 `?.` 外壳。 */
const bare = (node: Node): Node =>
  node.type === "ParenthesizedExpression" || node.type === "ChainExpression" ? bare(node.expression as Node) : node;

/** 条件成立说明名单空着（"empty"）、有东西（"filled"），还是与名单长短无关。 */
function verdict(wrapped: Node): "empty" | "filled" | null {
  const node = bare(wrapped);
  const counts = (n: Node) =>
    n.type === "MemberExpression" && ["length", "size"].includes((n.property as Node).name as string);
  if (counts(node)) return "filled";
  if (node.type === "UnaryExpression" && node.operator === "!") {
    const inner = verdict(node.argument as Node);
    return inner && (inner === "empty" ? "filled" : "empty");
  }
  if (node.type === "LogicalExpression") {
    const sides = [verdict(node.left as Node), verdict(node.right as Node)];
    return sides.find((side) => side !== null) ?? null;
  }
  if (node.type === "BinaryExpression") {
    if (!counts(bare(node.left as Node)) || (node.right as Node).value !== 0) return null;
    if (node.operator === "===") return "empty";
    if (node.operator === ">" || node.operator === "!==") return "filled";
  }
  return null;
}

/** 名单空着时画出来的那个原生元素：`空 && <p>`、`空 ? <p> : …`、`有 ? … : <p>`。
 * 组件（大写开头）不算，按钮也不算：空着时换个操作不是空状态。 */
function bareEmpties(files: Record<string, string>): Hit[] {
  return Object.entries(files).flatMap(([file, source]) => {
    const hits: Hit[] = [];
    const visit = (node: Node, scope: string) => {
      const name = (node.id as Node | null | undefined)?.name;
      if (typeof name === "string" && /^[A-Z]/.test(name)) scope = name;
      let shown: Node | null = null;
      if (node.type === "ConditionalExpression") {
        const found = verdict(node.test as Node);
        shown = found && ((found === "empty" ? node.consequent : node.alternate) as Node);
      } else if (node.type === "LogicalExpression" && node.operator === "&&") {
        if (verdict(node.left as Node) === "empty") shown = node.right as Node;
      }
      shown = shown && bare(shown);
      if (shown?.type === "JSXElement") {
        const tag = ((shown.openingElement as Node).name as Node).name;
        if (typeof tag === "string" && /^[a-z]/.test(tag) && tag !== "button")
          hits.push({
            file,
            line: source.slice(0, shown.start).split("\n").length,
            scope,
            prop: tag,
            value: `<${tag}>`,
          });
      }
      for (const child of childrenOf(node)) visit(child, scope);
    };
    visit(parseSync(file, source).program as unknown as Node, "(module)");
    return hits;
  });
}

/** 名字里带 `-empty` 的类，同一个组件里同一族（`capture-empty`、`capture-empty-art`）只算一处。 */
function emptyClasses(files: Record<string, string>): Hit[] {
  const hits = jsxTree(files)
    .elements.filter((el) => !el.tags.includes("EmptyState"))
    .flatMap((el) =>
      [...el.classes].flatMap((name) => {
        const family = /^(?!is-).*?-empty(?=-|$)/.exec(name)?.[0];
        return family ? [{ file: el.file, line: el.line, scope: el.component, prop: family, value: name }] : [];
      }),
    );
  return [...Map.groupBy(hits, (hit) => `${hit.file} ${hit.scope} ${hit.prop}`).values()].map(([first]) => first);
}

/** 经 `className` 传给 EmptyState 的类，又在样式表里改了它的字形、颜色或间距。 */
function restyled(files: Record<string, string>, sheets: Record<string, string>): Hit[] {
  const passed = new Set(
    jsxTree(files)
      .elements.filter((el) => el.tags.includes("EmptyState"))
      .flatMap((el) => [...el.classes]),
  );
  return allDecls(sheets).filter(
    (decl) =>
      /^(?:font|line-height|color$|padding|margin|gap$|row-gap$|column-gap$|text-align$)/.test(decl.prop) &&
      [...decl.scope.matchAll(/\.([\w-]+)/g)].some(([, name]) => passed.has(name)),
  );
}

const TRAY = "罗盘托盘窄，提示居中，不是左对齐的列表档";
const PICKER = "查找浮层里的一行，字号与左右边距同选项行";
const BARE: Exemption[] = [
  {
    file: "src/library/SealedImportPreview.tsx",
    scope: "SealedImportPreview",
    prop: "p",
    reason: "还在读取，是加载提示不是空状态",
  },
  { file: "src/pixiv/compass/ArtistQuickTray.tsx", scope: "ArtistQuickTray", prop: "p", reason: TRAY },
  {
    file: "src/search/SearchBox.tsx",
    scope: "SearchBox",
    prop: "span",
    reason: "查找条件里的标签已经不在了，是条件块里的占位字",
  },
  { file: "src/ui/PickerPopover.tsx", scope: "PickerPopover", prop: "div", reason: PICKER },
];
const CLASSES: Exemption[] = [
  {
    file: "src/desktop/CaptureEmpty.tsx",
    scope: "CaptureEmpty",
    prop: "capture-empty",
    reason: "截图侧栏的专属结构空态",
  },
  {
    file: "src/desktop/CaptureHistoryPanel.tsx",
    scope: "CaptureHistoryPanel",
    prop: "capture-empty",
    reason: "第一次就读不出来时借同一块位置写原因与重试",
  },
  {
    file: "src/workspace/InspectorEmpty.tsx",
    scope: "InspectorEmpty",
    prop: "insp-empty",
    reason: "详情面板没选图时的专属结构空态",
  },
  {
    file: "src/pixiv/ArtistDirectoryCard.tsx",
    scope: "Thumbs",
    prop: "pw-dir-thumb-empty",
    reason: "画师卡片里缺图的格子，没有文字",
  },
  {
    file: "src/pixiv/compass/ArtistQuickTray.tsx",
    scope: "ArtistQuickTray",
    prop: "pw-dock-tray-empty",
    reason: TRAY,
  },
  {
    file: "src/ui/Combobox.tsx",
    scope: "Combobox",
    prop: "k-combo-empty",
    reason: "可搜索下拉里包着 EmptyState 的外层，让名称与选项对齐",
  },
  { file: "src/ui/PickerPopover.tsx", scope: "PickerPopover", prop: "k-picker-empty", reason: PICKER },
  { file: "src/ui/EmptyState.tsx", scope: "EmptyState", prop: "k-empty", reason: "共用组件本身" },
];
const FIRST_PIN = "一个参考组也没有时标题下多一句怎么开始，标题提成正文墨色";
const RESTYLED: Exemption[] = [
  ...["gap", "margin"].map((prop) => ({
    file: "src/desktop/desk-groups.css",
    scope: ".reference-groups .desk-groups-empty",
    prop,
    reason: FIRST_PIN,
  })),
  ...["color", "font-weight"].map((prop) => ({
    file: "src/desktop/desk-groups.css",
    scope: ".desk-groups-empty strong",
    prop,
    reason: FIRST_PIN,
  })),
];

describe("空状态只用 EmptyState", () => {
  it("名单空着时不直接画原生元素", () => {
    expect(settle(bareEmpties(sources), BARE)).toEqual({ fresh: [], stale: [] });
  });

  it("不另起 xxx-empty 类", () => {
    expect(settle(emptyClasses(sources), CLASSES)).toEqual({ fresh: [], stale: [] });
  });

  it("传给 EmptyState 的类只管它在区域里的位置", () => {
    expect(settle(restyled(sources, sheets), RESTYLED)).toEqual({ fresh: [], stale: [] });
  });

  it("扫描认得出各种写法的空名单，放过组件、按钮、有东西时画的与无关的条件", () => {
    const tags = (jsx: string) =>
      bareEmpties({ "a.tsx": `export function A() { return <>${jsx}</>; }` }).map((hit) => `${hit.scope} ${hit.prop}`);
    expect(tags("{list.length === 0 && <p>无</p>}")).toEqual(["A p"]);
    expect(tags("{!list?.length && (<p>无</p>)}")).toEqual(["A p"]);
    expect(tags("{ready && picked.size === 0 && <div>无</div>}")).toEqual(["A div"]);
    expect(tags("{list.length === 0 ? <span>无</span> : <ul />}")).toEqual(["A span"]);
    expect(tags("{entry && entry.list.length > 0 ? <ul /> : <p>无</p>}")).toEqual(["A p"]);
    expect(tags("{list.length ? <ul /> : (<p>无</p>)}")).toEqual(["A p"]);
    expect(tags('{list.length === 0 && <EmptyState size="list" title="无" />}')).toEqual([]);
    expect(tags("{list.length === 0 ? <button>新建</button> : <ul />}")).toEqual([]);
    expect(tags("{list.length > 0 && <ul />}{busy && <p>忙</p>}{list.length === 1 && <p>一</p>}")).toEqual([]);
  });

  it("类名按族算一处，is-empty 与 EmptyState 上的类不算；改了 EmptyState 字形或间距的类报出来", () => {
    const files = {
      "a.tsx": `export function A() {
        return <div className="x-empty"><i className="x-empty-art is-empty" /><EmptyState className="y-empty" /></div>;
      }`,
    };
    expect(emptyClasses(files).map((hit) => hit.prop)).toEqual(["x-empty"]);
    expect(
      restyled(files, {
        "a.css": ".y-empty { flex: 1; } .b .y-empty { margin-top: 4px; color: red; } .x-empty { gap: 2px; }",
      }).map((decl) => decl.prop),
    ).toEqual(["margin-top", "color"]);
  });
});
