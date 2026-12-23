/**
 * 守卫测试用的只读扫描：TS / TSX 代码里直接写的颜色与层级。样式表与 `style` 属性由 popupWizard.scan.ts 查。
 * 应用代码不引用它。
 */
import { parseSync } from "rolldown/utils";
import { type Hit, isNode, NAMED, type Node } from "./popupWizard.scan";

const CODE_COLOUR = /^\s*#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\s*$|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;
const CODE_NAMED = new RegExp(`^(?:${NAMED})$`, "i");
const PAINT_ATTRIBUTES = /^(?:fill|stroke|color|stopColor|floodColor|lightingColor)$/;

/** 依次看语法树的每个节点；类型标注不算代码里的值。 */
function visit(node: Node, look: (node: Node, parent: Node | null) => void, parent: Node | null = null) {
  if (/^TS(?!As|Satisfies|NonNull)/.test(node.type)) return;
  look(node, parent);
  for (const value of Object.values(node))
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) visit(child, look, node);
}

function codeHits(
  files: Record<string, string>,
  prop: string,
  read: (node: Node, parent: Node | null) => { value: string; scope?: string } | null,
): Hit[] {
  return Object.entries(files).flatMap(([file, source]) => {
    const hits: Hit[] = [];
    const parsed = parseSync(file, source);
    if (parsed.errors.length) throw new Error(`${file}: ${parsed.errors[0].message}`);
    visit(parsed.program as unknown as Node, (node, parent) => {
      const hit = read(node, parent);
      if (!hit) return;
      const line = source.slice(0, node.start).split("\n").length;
      hits.push({ file, line, scope: hit.scope ?? "(module)", prop, value: hit.value });
    });
    return hits;
  });
}

const nameOf = (node: Node | null) => {
  const id = (node?.name ?? node?.id ?? node?.key) as Node | string | undefined;
  return typeof id === "string" ? id : String((id as Node | undefined)?.name ?? node?.type ?? "");
};

/**
 * TS / TSX 里直接写的颜色值：字符串与模板里的十六进制、颜色函数，SVG 的 `fill="white"` 这类颜色名。
 * `scope` 是它赋给的变量或属性。样式表与 `style` 属性由 `rawColours` 查；数组写的 RGB 看不出来。
 */
export const codeColours = (files: Record<string, string>): Hit[] =>
  codeHits(files, "color", (node, parent) => {
    const value =
      node.type === "Literal" && typeof node.value === "string"
        ? node.value
        : node.type === "TemplateElement"
          ? (node.value as unknown as { cooked: string }).cooked
          : null;
    if (value === null) return null;
    const scope = nameOf(parent);
    const painted = parent?.type === "JSXAttribute" && PAINT_ATTRIBUTES.test(scope) && CODE_NAMED.test(value);
    return painted || CODE_COLOUR.test(value) ? { value, scope } : null;
  });

/** TS / TSX 里写成数字、且在 10 以上的层级：`zIndex: 40`、`style.zIndex = "40"`、`setProperty("z-index", "40")`。 */
export const codeLayers = (files: Record<string, string>): Hit[] =>
  codeHits(files, "z-index", (node) => {
    const big = (value: unknown) => {
      const literal = isNode(value) && value.type === "Literal" ? Number(value.value) : Number.NaN;
      return literal >= 10 ? { value: String(literal) } : null;
    };
    const named = (value: unknown) =>
      isNode(value) && /^(?:zIndex|z-index)$/.test(String(value.type === "Literal" ? value.value : value.name));
    if (node.type === "Property" && named(node.key)) return big(node.value);
    if (node.type === "AssignmentExpression" && named((node.left as Node).property)) return big(node.right);
    if (node.type === "CallExpression" && nameOf((node.callee as Node).property as Node) === "setProperty") {
      const [name, value] = node.arguments as Node[];
      return named(name) ? big(value) : null;
    }
    return null;
  });
