import { parseSync } from "rolldown/utils";
import { describe, expect, it } from "vitest";
import { allDecls, type Exemption, type Hit, repoFiles, settle } from "./popupWizard.scan";
import component from "./RetryNotice.tsx?raw";

// “原因 + 重试”只用 src/ui/RetryNotice.tsx（design/ui-system/components.md「原因与重试」）。这里读语法树，挡住手写的一块：
// 原生按钮的内容或点击里写着 retry，同一个父元素里又有报错文字（`.k-error-text` 或 `role="alert"`）。
// 只看得见写在同一个父元素里的；原因和按钮拆在两个组件里的看不出来，靠评审。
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

type Node = { type: string; start: number; end: number } & Record<string, unknown>;
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";
const childrenOf = (node: Node) =>
  Object.values(node).flatMap((value) => (Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []));
const isJsx = (node: Node) => node.type === "JSXElement" || node.type === "JSXFragment";

/** 手写的“原因 + 重试”：报重试按钮所在的那个父元素。 */
function handwritten(files: Record<string, string>): Hit[] {
  return Object.entries(files).flatMap(([file, source]) => {
    const hits: Hit[] = [];
    const opening = (node: Node) =>
      node.type === "JSXElement"
        ? source.slice((node.openingElement as Node).start, (node.openingElement as Node).end)
        : "";
    const tells = (node: Node) => /\bk-error-text\b|\brole="alert"/.test(opening(node));
    /** 这个元素或它里面（不含 `skip`）有报错文字。 */
    const hasReason = (node: Node, skip: Node): boolean =>
      node !== skip && (tells(node) || childrenOf(node).some((child) => hasReason(child, skip)));
    const visit = (node: Node, scope: string, parent: Node | null) => {
      const name = (node.id as Node | null | undefined)?.name;
      if (typeof name === "string" && /^[A-Z]/.test(name)) scope = name;
      if (
        parent &&
        /^<button\b/.test(opening(node)) &&
        /retry/i.test(source.slice(node.start, node.end)) &&
        hasReason(parent, node)
      )
        hits.push({
          file,
          line: source.slice(0, parent.start).split("\n").length,
          scope,
          prop: "retry",
          value: opening(parent).replace(/\s+/g, " ") || "<>",
        });
      for (const child of childrenOf(node)) visit(child, scope, isJsx(node) ? node : parent);
    };
    visit(parseSync(file, source).program as unknown as Node, "(module)", null);
    return hits;
  });
}

const CARD = "看大图时压在画面正中的浮卡，自带底、投影与正文墨色，说的是这一张图，不在页面或面板的版面里";
const EXEMPT: Exemption[] = [
  { file: "src/ui/RetryNotice.tsx", scope: "RetryNotice", prop: "retry", reason: "共用组件本身" },
  { file: "src/viewer/ViewerParts.tsx", scope: "ViewerImages", prop: "retry", reason: CARD },
  { file: "src/pixiv/pixivViewerSource.tsx", scope: "PixivViewerImages", prop: "retry", reason: CARD },
];

describe("“原因 + 重试”只用 RetryNotice", () => {
  it("不手写散装的原因与重试按钮", () => {
    expect(settle(handwritten(sources), EXEMPT)).toEqual({ fresh: [], stale: [] });
  });

  it("认得出各种散装写法，放过组件、没有原因的重试与不相干的按钮", () => {
    const found = (jsx: string) =>
      handwritten({ "a.tsx": `export function A() { return <>${jsx}</>; }` }).map((hit) => hit.value);
    const retry = '<button onClick={again}>{t("retry")}</button>';
    expect(found(`<div className="x"><p className="k-error-text">坏了</p>${retry}</div>`)).toEqual([
      '<div className="x">',
    ]);
    expect(found(`<section><p role="alert">坏了</p>{able && ${retry}}</section>`)).toEqual(["<section>"]);
    expect(found(`<div role="alert"><p>坏了</p>${retry}</div>`)).toEqual(['<div role="alert">']);
    expect(
      found('<div><span><b className="k-error-text is-boxed" /></span><button onClick={onRetry}>再来</button></div>'),
    ).toEqual(["<div>"]);
    expect(found(`<p className="k-error-text">坏了</p>${retry}`)).toEqual(["<>"]);
    expect(found('<RetryNotice variant="inline" reason={reason} label={t("retry")} onRetry={again} />')).toEqual([]);
    expect(found(`<div><p role="status">还没读到</p>${retry}</div>`)).toEqual([]);
    expect(found('<div><p role="alert">坏了</p><button>{t("close")}</button></div>')).toEqual([]);
  });

  it("组件不收 className，也没有别的样式表改它的排布", () => {
    expect(component).not.toMatch(/className\??:/);
    const elsewhere = allDecls(sheets).filter(
      (decl) => /\.k-retry(?![\w])/.test(decl.scope) && decl.file !== "src/ui/paper-controls.css",
    );
    expect(elsewhere.map((decl) => `${decl.file} ${decl.scope} { ${decl.prop} }`)).toEqual([
      // 侧栏自己的内边距：原因与空状态的说明同一左边；没有动组件。
      "src/desktop/desk-groups.css .reference-groups .side-scroll:has(> .k-retry) { padding-left }",
      // 墙本身改成竖排，让整块能占满墙头以下的高度；没有动组件。
      ...["display", "flex-direction"].map(
        (prop) => `src/pixiv/pixiv.css .pw-wall:has(> :is(.pw-empty-page, .k-retry)) { ${prop} }`,
      ),
      // 同上：图片墙第一次就没读到，整块在整面墙里居中；没有动组件。
      ...["display", "flex-direction"].map((prop) => `src/wall/wall.css .wall:has(> .k-retry) { ${prop} }`),
    ]);
  });
});
