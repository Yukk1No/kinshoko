/**
 * 守卫测试共用的只读扫描（design/ui-system 的机器检查）：把 TSX 与 CSS 解析成带行号的节点，各条规则在这里判定，
 * 哪些旧位置暂时放行由各守卫自己登记。应用代码不引用它。
 * 静态扫描不模拟层叠、动态类名与运行时 JSX；判断不了的写法不在这里猜，交给渲染测试。
 */
import postcss, { type AtRule, type Container, type Rule } from "postcss";
import { parseSync } from "rolldown/utils";

/** 一处命中。例外按 file + scope + prop 定位（不按行号），`line` 只用来报错。 */
export interface Hit {
  file: string;
  line: number;
  /** 选择器、组件名或接口名。 */
  scope: string;
  /** 属性名或规则名。 */
  prop: string;
  value: string;
}

/** 登记在案的旧位置：同一位置多一处照样失败，改掉之后留着也失败。 */
export interface Exemption {
  file: string;
  scope: string;
  prop: string;
  /** 有几处；缺省 1。 */
  count?: number;
  reason: string;
}

const keyOf = (at: { file: string; scope: string; prop: string }) => `${at.file} | ${at.scope} | ${at.prop}`;

export const show = (hit: Hit) => `${hit.file}:${hit.line} ${hit.scope} { ${hit.prop}: ${hit.value} }`;

/** 命中减去登记的例外：`fresh` 是新出现或超出登记数量的，`stale` 是登记了却已经不在（或变少）的。 */
export function settle(hits: readonly Hit[], exemptions: readonly Exemption[]): { fresh: string[]; stale: string[] } {
  const found = Map.groupBy(hits, keyOf);
  const known = new Map<string, number>();
  for (const entry of exemptions) known.set(keyOf(entry), (known.get(keyOf(entry)) ?? 0) + (entry.count ?? 1));
  return {
    fresh: [...found].flatMap(([key, list]) => (list.length > (known.get(key) ?? 0) ? list.map(show) : [])),
    stale: [...known]
      .filter(([key, count]) => (found.get(key)?.length ?? 0) < count)
      .map(([key, count]) => `${key} (${found.get(key)?.length ?? 0}/${count})`),
  };
}

/** `import.meta.glob` 的键按所在目录统一成仓库里的路径。 */
export function repoFiles(raw: Record<string, string>, dir: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(raw).map(([key, text]) => [new URL(key, `file:///${dir}/`).pathname.slice(1), text]),
  );
}

// ---- CSS ----

export interface CssDecl extends Hit {
  /** 外层的 at 规则链，如 `@media (forced-colors: active)`。 */
  at: string;
}

const flat = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .trim();

/** 按最外层的分隔符切开，括号与引号里的不算。 */
export function splitTop(text: string, separator: "," | " "): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let part = "";
  for (const ch of text) {
    if (quote) quote = ch === quote ? "" : quote;
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (!quote && depth === 0 && ch === separator) {
      parts.push(part.trim());
      part = "";
    } else part += ch;
  }
  return [...parts, part.trim()].filter(Boolean);
}

/** 嵌套规则还原成完整选择器。 */
function fullSelector(rule: Rule): string {
  let parent = rule.parent as Container | undefined;
  while (parent && parent.type !== "rule" && parent.type !== "root") parent = parent.parent as Container | undefined;
  const own = splitTop(flat(rule.selector), ",");
  if (parent?.type !== "rule") return own.join(", ");
  return splitTop(fullSelector(parent as Rule), ",")
    .flatMap((outer) => own.map((s) => (s.includes("&") ? s.replaceAll("&", outer) : `${outer} ${s}`)))
    .join(", ");
}

export function cssDecls(file: string, css: string): CssDecl[] {
  const out: CssDecl[] = [];
  postcss.parse(css).walkDecls((decl) => {
    const chain: string[] = [];
    let rule: Rule | undefined;
    for (let node = decl.parent as Container | undefined; node; node = node.parent as Container | undefined) {
      if (node.type === "rule") rule ??= node as Rule;
      else if (node.type === "atrule") chain.unshift(`@${(node as AtRule).name} ${flat((node as AtRule).params)}`);
    }
    out.push({
      file,
      line: decl.source?.start?.line ?? 0,
      at: chain.join(" "),
      scope: rule ? fullSelector(rule) : chain.join(" "),
      prop: decl.prop.startsWith("--") ? decl.prop : decl.prop.toLowerCase(),
      value: flat(decl.value),
    });
  });
  return out;
}

export const allDecls = (sheets: Record<string, string>) =>
  Object.entries(sheets).flatMap(([file, css]) => cssDecls(file, css));

/** 高对比度下的系统色块：颜色由系统定，不受纸面与焦点环的规则管。 */
export const inForcedColors = (decl: CssDecl) => /forced-colors:\s*active/.test(decl.at);

export const NAMED =
  "white|black|red|green|blue|gray|grey|yellow|orange|purple|pink|brown|navy|teal|silver|gold|beige|ivory";
const RAW_COLOUR = new RegExp(
  `#[0-9a-f]{3,8}\\b|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\\(|(?<![\\w-])(?:${NAMED})(?![\\w-])|(?<![\\w-])color\\(`,
  "i",
);
const PAINT =
  /^(?:background(?:-color|-image)?|color|fill|stroke|border.*|outline.*|box-shadow|filter|text-shadow|caret-color|accent-color|text-decoration.*|column-rule.*|stop-color|flood-color|--.*)$/;

/** 直接写的颜色值；`url()` 里的内容与令牌名不算。 */
export function rawColours(decls: readonly CssDecl[]): CssDecl[] {
  return decls.filter(
    (d) => PAINT.test(d.prop) && RAW_COLOUR.test(d.value.replace(/url\([^)]*\)/g, "").replace(/--[\w-]+/g, "")),
  );
}

const RADIUS = /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/;
const LENGTH = /(?<![\w.-])\d*\.?\d+(?:px|r?em|v[wh])\b/g;

/**
 * 写成数值的圆角：令牌之外的长度都算，包括经私有变量绕写的。`calc(var(--r) - 4px)` 是从令牌推出的同心圆角，放行；
 * 0、百分比圆形放行。
 */
export function hardRadii(decls: readonly CssDecl[]): CssDecl[] {
  const own = new Map<string, string[]>();
  for (const d of decls) if (d.prop.startsWith("--")) own.set(d.prop, [...(own.get(d.prop) ?? []), d.value]);
  const hard = (value: string, seen: readonly string[] = []): boolean =>
    splitTop(value.replaceAll("/", " "), " ").some((part) => {
      if (/^calc\(.*var\(--/.test(part)) return false;
      if ((part.match(LENGTH) ?? []).some((length) => Number.parseFloat(length) !== 0)) return true;
      return [...part.matchAll(/var\((--[\w-]+)/g)].some(
        ([, name]) => !seen.includes(name) && (own.get(name) ?? []).some((v) => hard(v, [...seen, name])),
      );
    });
  return decls.filter((d) => RADIUS.test(d.prop) && hard(d.value));
}

/** 一层阴影是不是一圈描边：没有偏移和模糊，只有扩展。 */
export const isRing = (layer: string) => /^(?:inset )?0(?:px)? 0(?:px)? 0(?:px)? \d*\.?\d+px\b/.test(layer);

/** 自己写几何的投影（有偏移或模糊的一层）；只取令牌、只画一圈描边的放行。 */
export function hardShadows(decls: readonly CssDecl[]): CssDecl[] {
  return decls.filter((d) => {
    if (d.prop === "filter") return /drop-shadow\((?!var\()/.test(d.value);
    if (d.prop !== "box-shadow") return false;
    return splitTop(d.value, ",").some((layer) => !/^(?:var\(.*\)|none|inherit|unset)$/.test(layer) && !isRing(layer));
  });
}

/** 在令牌文件之外重新定义令牌（`--paper-1: …`）。 */
export function tokenOverrides(decls: readonly CssDecl[], tokens: ReadonlySet<string>): CssDecl[] {
  return decls.filter((d) => tokens.has(d.prop));
}

/** 同一条 at 规则链、同一个选择器里定义了两次的自定义属性，跨文件一起查；报后一次。 */
export function duplicateTokens(decls: readonly CssDecl[]): CssDecl[] {
  const seen = new Set<string>();
  return decls.filter((d) => {
    if (!d.prop.startsWith("--")) return false;
    const key = `${d.at} | ${d.scope} | ${d.prop}`;
    const again = seen.has(key);
    seen.add(key);
    return again;
  });
}

const MENU = /\[data-k-level\b|\.k-menu-list\b|\.k-menu\b/;
const MENU_KEY = /(?:^|[\s>+~(,])(?:kbd|[\w-]*\.k-kbd|[^\s>+~]*\.k-kbd)(?![\w-])[^\s>+~]*$/;
const EMPTY = /^(?:0(?:px)?|none|transparent|unset|initial|inherit)(?: (?:0(?:px)?|none|transparent))*$/;

/** 菜单里的快捷键画成键帽：底、边框、描边、圆角、投影，任何状态与伪元素都算。`.k-key` 只在菜单里才算。 */
export function menuKeycaps(decls: readonly CssDecl[]): CssDecl[] {
  return decls.filter((d) => {
    if (inForcedColors(d) || !/^(?:border|background|outline|box-shadow)/.test(d.prop) || EMPTY.test(d.value))
      return false;
    return splitTop(d.scope, ",").some(
      (s) => MENU_KEY.test(s) || (MENU.test(s) && /\.k-key(?![\w-])[^\s>+~]*$/.test(s)),
    );
  });
}

const SCROLLS = /^overflow(?:-y|-block)?$/;

/** 竖着能滚的声明；两个值的简写（`hidden auto`）看第二个。 */
export function scrollsVertically(d: CssDecl): boolean {
  if (!SCROLLS.test(d.prop)) return false;
  const values = splitTop(d.value, " ");
  return /^(?:auto|scroll|overlay)$/.test(values.at(-1) ?? "");
}

export const menuScrolls = (decls: readonly CssDecl[]) =>
  decls.filter((d) => scrollsVertically(d) && splitTop(d.scope, ",").some((s) => MENU.test(s) || /\.k-item\b/.test(s)));

// ---- TSX ----

export type Node = { type: string; start: number; end: number } & Record<string, unknown>;
export const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

export interface JsxEl {
  file: string;
  line: number;
  /** 所在组件（或具名函数）。 */
  component: string;
  /** 标签名；别名还原成它可能是的字面量，`a.b` 照写。 */
  tags: string[];
  /** 字面量属性的可能取值；写了但算不出的是空数组。 */
  props: Map<string, string[]>;
  /** 值是一个名字或函数的属性：名字原样，写在行内的函数是 `=>`。 */
  refs: Map<string, string>;
  classes: Set<string>;
  /** `style` 与动效里的字面量，键是 CSS 写法。 */
  styles: CssDecl[];
  parent: JsxEl | null;
  /** 从父元素的哪个属性插进去的；`children` 是普通子元素。 */
  slot: string;
  /** 渲染到别处的浮层，祖先链在这里断开。 */
  portal: boolean;
}

const PORTAL = /(?:^|\.)Portal$/;
const kebab = (name: string) => (name.startsWith("--") ? name : name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));

class Tsx {
  readonly elements: JsxEl[] = [];
  /** 组件里把某个属性画在哪：组件 → 属性 → 从外到里的元素。 */
  readonly slots = new Map<string, Map<string, JsxEl[]>>();
  private readonly consts = new Map<string, Node>();
  private readonly lines: number[] = [0];

  constructor(
    private readonly file: string,
    source: string,
  ) {
    for (let i = 0; i < source.length; i++) if (source[i] === "\n") this.lines.push(i + 1);
    const parsed = parseSync(file, source);
    if (parsed.errors.length) throw new Error(`${file}: ${parsed.errors[0].message}`);
    const program = parsed.program as unknown as Node;
    this.collect(program);
    this.walk(program, { component: "(module)", props: new Set(), parent: null, slot: "children", portal: false });
  }

  private line(at: number) {
    let low = 0;
    let high = this.lines.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.lines[mid] <= at) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  }

  private children(node: Node): Node[] {
    return Object.values(node).flatMap((value) =>
      Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : [],
    );
  }

  private collect(node: Node) {
    if (node.type === "VariableDeclarator" && isNode(node.init) && (node.id as Node).type === "Identifier")
      this.consts.set((node.id as unknown as { name: string }).name, node.init);
    for (const child of this.children(node)) this.collect(child);
  }

  /** 表达式可能是的字符串；算不出时为空。 */
  private strings(node: Node | null | undefined, depth = 0): string[] {
    if (!node || depth > 4) return [];
    const at = (key: string) => node[key] as Node;
    switch (node.type) {
      case "Literal":
        return node.value === null ? [] : [String(node.value)];
      case "UnaryExpression":
        return node.operator === "-" ? this.strings(at("argument"), depth + 1).map((s) => `-${s}`) : [];
      case "TemplateLiteral":
        return (node.expressions as Node[]).length
          ? []
          : [(node.quasis as unknown as { value: { cooked: string } }[])[0].value.cooked];
      case "JSXExpressionContainer":
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
      case "ParenthesizedExpression":
        return this.strings(at("expression"), depth + 1);
      case "ConditionalExpression":
        return [...this.strings(at("consequent"), depth + 1), ...this.strings(at("alternate"), depth + 1)];
      case "LogicalExpression":
        return [...this.strings(at("left"), depth + 1), ...this.strings(at("right"), depth + 1)];
      case "Identifier":
        return this.strings(this.consts.get(node.name as string), depth + 1);
      default:
        return [];
    }
  }

  /** 表达式里出现的对象字面量，展开、分支与同文件常量都跟进去。 */
  private objects(node: Node | null | undefined, depth = 0): Node[] {
    if (!node || depth > 5) return [];
    if (node.type === "ObjectExpression")
      return [
        node,
        ...(node.properties as Node[])
          .filter((p) => p.type === "SpreadElement")
          .flatMap((p) => this.objects(p.argument as Node, depth + 1)),
      ];
    if (node.type === "Identifier") return this.objects(this.consts.get(node.name as string), depth + 1);
    if (/^(?:TS\w+|JSXExpression\w*|Conditional\w+|Logical\w+|Parenthesized\w+)$/.test(node.type))
      return this.children(node).flatMap((child) => this.objects(child, depth + 1));
    return [];
  }

  private entries(node: Node | null | undefined): [string, Node][] {
    return this.objects(node).flatMap((object) =>
      (object.properties as Node[]).flatMap((p): [string, Node][] => {
        if (p.type !== "Property") return [];
        const key = p.key as Node;
        const name = p.computed || key.type === "Literal" ? this.strings(key)[0] : (key.name as string);
        return name === undefined ? [] : [[name, p.value as Node]];
      }),
    );
  }

  private classes(node: Node | null | undefined, into: Set<string>) {
    if (!node) return;
    const text =
      node.type === "Literal" && typeof node.value === "string"
        ? node.value
        : node.type === "TemplateElement"
          ? (node.value as unknown as { cooked: string }).cooked
          : "";
    for (const name of text.split(/\s+/)) if (/^[a-z][\w-]*$/i.test(name)) into.add(name);
    for (const child of this.children(node)) this.classes(child, into);
  }

  private nameOf(node: Node): string {
    if (node.type === "JSXMemberExpression")
      return `${this.nameOf(node.object as Node)}.${this.nameOf(node.property as Node)}`;
    if (node.type === "MemberExpression")
      return `${this.nameOf(node.object as Node)}.${this.nameOf(node.property as Node)}`;
    return (node.name as string) ?? "";
  }

  private element(at: Node, name: string, attributes: [string, Node | null][], scope: Scope): JsxEl {
    const aliases = this.strings(this.consts.get(name));
    const el: JsxEl = {
      file: this.file,
      line: this.line(at.start),
      component: scope.component,
      tags: aliases.length ? aliases : [name],
      props: new Map(),
      refs: new Map(),
      classes: new Set(),
      styles: [],
      parent: scope.portal ? null : scope.parent,
      slot: scope.slot,
      portal: scope.portal,
    };
    for (const [key, value] of attributes) {
      // 后写的覆盖先写的，和 React 一样。
      el.props.set(key, value ? this.strings(value) : ["true"]);
      const inner = value?.type === "JSXExpressionContainer" ? (value.expression as Node) : value;
      if (inner && /^(?:Identifier|MemberExpression|ArrowFunctionExpression)$/.test(inner.type))
        el.refs.set(key, this.nameOf(inner) || "=>");
      if (key === "className") this.classes(value, el.classes);
      if (/^(?:style|initial|animate|exit|whileHover|whileTap)$/.test(key))
        for (const [prop, v] of this.entries(value))
          for (const text of this.strings(v))
            el.styles.push({
              file: this.file,
              line: this.line(v.start),
              at: "",
              scope: `${scope.component} <${el.tags[0]}>`,
              prop: kebab(prop),
              value: /radius$/i.test(prop) && /^\d*\.?\d+$/.test(text) && text !== "0" ? `${text}px` : text,
            });
    }
    this.elements.push(el);
    return el;
  }

  private walk(node: Node, scope: Scope): void {
    if (node.type === "JSXElement") {
      const opening = node.openingElement as Node;
      const name = this.nameOf(opening.name as Node);
      const attributes = (opening.attributes as Node[]).flatMap((a): [string, Node | null][] =>
        a.type === "JSXSpreadAttribute"
          ? this.entries(a.argument as Node)
          : [[this.nameOf(a.name as Node), (a.value as Node | null) ?? null]],
      );
      const el = this.element(opening, name, attributes, scope);
      const inside = { ...scope, parent: el, portal: PORTAL.test(name) };
      for (const a of opening.attributes as Node[])
        this.walk(a, { ...inside, slot: a.type === "JSXAttribute" ? this.nameOf(a.name as Node) : "children" });
      for (const child of node.children as Node[]) this.walk(child, { ...inside, slot: "children" });
      return;
    }
    if (node.type === "CallExpression") {
      const callee = this.nameOf(node.callee as Node);
      const [first, second] = node.arguments as Node[];
      if (/(?:^|\.)createElement$/.test(callee) && first) {
        const tags = this.strings(first);
        if (tags.length || first.type === "Identifier") {
          const el = this.element(node, tags[0] ?? this.nameOf(first), this.entries(second), scope);
          if (tags.length > 1) el.tags = tags;
        }
      }
      if (/(?:^|\.)createPortal$/.test(callee)) {
        for (const child of this.children(node)) this.walk(child, { ...scope, parent: null, portal: true });
        return;
      }
    }
    if (node.type === "Identifier" && scope.parent && scope.props.has(node.name as string)) this.placeSlot(node, scope);
    const next = this.enter(node, scope);
    for (const child of this.children(node)) this.walk(child, next);
  }

  private placeSlot(node: Node, scope: Scope) {
    const chain: JsxEl[] = [];
    // 只有放在子元素里的才是画出来的内容；写在属性里的（disabled={disabled}）不是。
    if (scope.slot !== "children") return;
    for (let el: JsxEl | null = scope.parent; el; el = el.parent) chain.unshift(el);
    const slots = this.slots.get(scope.component) ?? new Map<string, JsxEl[]>();
    const known = slots.get(node.name as string);
    if (!known || known.length < chain.length) slots.set(node.name as string, chain);
    this.slots.set(scope.component, slots);
  }

  /** 进入具名函数时换组件名，并记下它解构出来的属性名。 */
  private enter(node: Node, scope: Scope): Scope {
    const init = node.type === "VariableDeclarator" ? (node.init as Node | null) : null;
    const fn = /^Function(?:Declaration|Expression)$/.test(node.type)
      ? node
      : init && /Function/.test(init.type)
        ? init
        : null;
    const name = fn && ((node.id as Node | null)?.name as string | undefined);
    if (!fn || !name || !/^[A-Z]/.test(name)) return scope;
    const first = (fn.params as Node[])[0];
    const props = new Set<string>();
    if (first?.type === "ObjectPattern")
      for (const p of first.properties as Node[]) if (p.type === "Property") props.add((p.key as Node).name as string);
    return { component: name, props, parent: null, slot: "children", portal: false };
  }
}

interface Scope {
  component: string;
  props: ReadonlySet<string>;
  parent: JsxEl | null;
  slot: string;
  portal: boolean;
}

export interface Tree {
  elements: JsxEl[];
  slots: Map<string, Map<string, JsxEl[]>>;
}

export function jsxTree(sources: Record<string, string>): Tree {
  const tree: Tree = { elements: [], slots: new Map() };
  for (const [file, source] of Object.entries(sources)) {
    const parsed = new Tsx(file, source);
    tree.elements.push(...parsed.elements);
    for (const [name, slots] of parsed.slots) tree.slots.set(name, slots);
  }
  return tree;
}

const at = (el: JsxEl, prop: string, value: string): Hit => ({
  file: el.file,
  line: el.line,
  scope: el.component,
  prop,
  value,
});

/** 原生下拉、复选与单选；类型算不出来的 input 也报，免得绕过去。 */
export function nativeControls(elements: readonly JsxEl[]): Hit[] {
  return elements.flatMap((el) => {
    if (el.tags.includes("select")) return [at(el, "select", "<select>")];
    if (!el.tags.includes("input")) return [];
    const types = el.props.get("type");
    if (!types) return [];
    if (types.length === 0) return [at(el, "input[type]", "<input type={?}>")];
    return types
      .filter((t) => t === "checkbox" || t === "radio")
      .map((t) => at(el, `input[type=${t}]`, `<input type="${t}">`));
  });
}

/** 某个组件（或标签）的用法。 */
export const usages = (elements: readonly JsxEl[], name: string) =>
  elements.filter((el) => el.tags.includes(name)).map((el) => at(el, name, `<${name}>`));

export const inlineStyles = (elements: readonly JsxEl[]) => elements.flatMap((el) => el.styles);

// ---- 焦点 ----

const FOCUS = /:focus(?:-visible|-within)?(?![\w-])|\[data-focus(?:-visible)?\b/;
/** `:not(:focus)` 说的是没有焦点的时候。 */
const focusParts = (scope: string) =>
  splitTop(scope, ",").filter((part) => FOCUS.test(part.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, "")));
const ZERO = /^(?:0(?:px)?|none)$/;
const FOCUS_SURFACE = /^var\(--(?:well-focus|paper-field-focus)\)$/;

/** 焦点样式里不走令牌的描边与圈：简写、分开写的宽度与颜色、内外一圈都算。 */
export function hardFocus(decls: readonly CssDecl[]): CssDecl[] {
  return decls.filter((d) => {
    if (inForcedColors(d) || !focusParts(d.scope).length) return false;
    if (d.prop === "outline") return !ZERO.test(d.value) && d.value !== "var(--focus-ring)";
    if (/^outline-(?:width|style|color)$/.test(d.prop)) return !ZERO.test(d.value);
    if (d.prop === "outline-offset") return !/^var\(--focus-(?:offset|inset)\)$/.test(d.value);
    if (d.prop !== "box-shadow") return false;
    return splitTop(d.value, ",").some((layer) => isRing(layer) || /var\(--accent(?:-soft)?\)/.test(layer));
  });
}

const bare = (selector: string) =>
  selector
    .replace(/:{1,2}[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\s*([>+~])\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** 有可见焦点反馈的选择器（去掉状态）；`within` 是由里面的控件触发的。 */
function focusFeedback(decls: readonly CssDecl[]) {
  return decls
    .filter((d) => (d.prop === "outline" && d.value === "var(--focus-ring)") || FOCUS_SURFACE.test(d.value))
    .flatMap((d) =>
      focusParts(d.scope).map((part) => ({ part, base: bare(part), within: /:focus-within|:has\(/.test(part) })),
    )
    .filter((f) => f.base);
}

/**
 * 清掉描边却找不到替代反馈的规则。替代可以在同一个控件、它里面的一层，或带 `:focus-within`／`:has(:focus…)` 的父级；
 * 静态关联不上的由守卫登记，写明反馈画在哪。
 */
export function silentFocus(decls: readonly CssDecl[]): CssDecl[] {
  const feedback = focusFeedback(decls);
  return decls.flatMap((d) => {
    if (inForcedColors(d) || !/^outline(?:-width|-style)?$/.test(d.prop) || !ZERO.test(d.value)) return [];
    return splitTop(d.scope, ",")
      .filter((part) => {
        const base = bare(part);
        return !feedback.some(
          (f) => f.base === base || f.base.startsWith(`${base} `) || (f.within && base.startsWith(`${f.base} `)),
        );
      })
      .map((scope) => ({ ...d, scope }));
  });
}

/** 某个选择器此刻有没有可见的焦点反馈，供登记表核对。 */
export const hasFocusFeedback = (decls: readonly CssDecl[], selector: string) =>
  focusFeedback(decls).some((f) => f.part === selector);

// ---- 容器层次 ----

/** 元素从外到里的完整路径，组件按它自己的渲染结构展开。 */
interface Box {
  el: JsxEl;
  tag: string;
  classes: Set<string>;
}

interface Compound {
  tag: string;
  classes: string[];
  attrs: [string, string | undefined][];
}
interface Surface {
  chain: Compound[];
  pseudo: boolean;
  weight: number;
  decls: CssDecl[];
}

const compound = (text: string): Compound => ({
  tag: /^[a-z][\w-]*/i.exec(text)?.[0] ?? "",
  classes: [...text.matchAll(/\.([\w-]+)/g)].map((m) => m[1]),
  attrs: [...text.matchAll(/\[([\w-]+)(?:="?([^"\]]*)"?)?\]/g)].map((m) => [m[1], m[2]]),
});

/** `:is(.a, .b)` 展开成几条；`:where()` 同样，`:not()` 当作成立；其余状态伪类不是静止时的样子，整条不看。 */
function atRest(selector: string): string[] {
  const text = selector.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, "").replace(/:where\(\s*\)/g, "");
  const group = /:(?:is|where)\(((?:[^()]|\([^()]*\))*)\)/.exec(text);
  if (group) return splitTop(group[1], ",").flatMap((one) => atRest(text.replace(group[0], one)));
  return /:(?!:?(?:before|after)\b|first-child|last-child|first-of-type|last-of-type)/.test(text) ? [] : [text];
}

const BOX =
  /^(?:border(?:-(?:top|right|bottom|left|inline|block|width|style|color).*)?|outline(?:-.*)?|box-shadow|background(?:-color|-image)?|inset|position)$/;

export class Layers {
  private readonly rules: Surface[] = [];
  private readonly vars = new Map<string, string>();
  private readonly usage: Map<string, JsxEl[]>;
  private readonly contexts = new Map<string, Box[]>();
  private readonly computed = new WeakMap<Box, Map<string, string>[]>();

  constructor(
    decls: readonly CssDecl[],
    private readonly tree: Tree,
  ) {
    for (const d of decls)
      if (d.prop.startsWith("--") && !d.at && !this.vars.has(d.prop)) this.vars.set(d.prop, d.value);
    const byRule = Map.groupBy(
      decls.filter((d) => !d.at.includes("@media") && BOX.test(d.prop)),
      (d) => `${d.file} ${d.scope}`,
    );
    for (const group of byRule.values())
      for (const part of splitTop(group[0].scope, ",").flatMap(atRest)) {
        const chain = splitTop(part.replace(/:{1,2}[\w-]+/g, "").replace(/\s*[>+~]\s*/g, " "), " ").map(compound);
        this.rules.push({
          chain,
          pseudo: /::?(?:before|after)$/.test(part),
          weight: (part.match(/[.[]/g) ?? []).length * 100 + chain.filter((c) => c.tag).length,
          decls: group,
        });
      }
    this.rules.sort((a, b) => a.weight - b.weight);
    this.usage = Map.groupBy(tree.elements, (el) => el.tags[0]);
  }

  private box(el: JsxEl, extra?: ReadonlySet<string>): Box {
    return { el, tag: el.tags[0], classes: extra ? new Set([...el.classes, ...extra]) : el.classes };
  }

  /** 同一文件里从组件根到这个元素的一段，中间的组件换成它自己画出来的层。 */
  private local(el: JsxEl): Box[] {
    const chain: JsxEl[] = [];
    for (let up: JsxEl | null = el; up; up = up.parent) chain.unshift(up);
    return chain.flatMap((one, i) => {
      if (/^[a-z]/.test(one.tags[0])) return [this.box(one)];
      const slots = this.tree.slots.get(one.tags[0]);
      const inside = chain[i + 1] ? slots?.get(chain[i + 1].slot) : undefined;
      // 交给组件的类名通常落在它的最外层。
      if (inside) return inside.map((part, k) => this.box(part, k === 0 ? one.classes : undefined));
      return [this.box(one)];
    });
  }

  path(el: JsxEl): Box[] {
    const own = this.local(el);
    let root = el;
    while (root.parent) root = root.parent;
    return root.portal ? own : [...this.context(el.component), ...own];
  }

  /** 组件被用在哪：取描边层数最多的那一处。 */
  private context(component: string): Box[] {
    const known = this.contexts.get(component);
    if (known) return known;
    this.contexts.set(component, []); // 递归渲染自己的组件到此为止
    let worst: Box[] = [];
    for (const el of this.usage.get(component) ?? []) {
      if (el.component === component) continue;
      const path = this.path(el).slice(0, -1);
      if (this.outlined(path).length > this.outlined(worst).length || !worst.length) worst = path;
    }
    this.contexts.set(component, worst);
    return worst;
  }

  private matches(rule: Surface, path: readonly Box[], at: number): boolean {
    const fits = (c: Compound, box: Box) =>
      (!c.tag || c.tag === box.tag) &&
      c.classes.every((name) => box.classes.has(name)) &&
      c.attrs.every(([name, value]) => {
        const given = box.el.props.get(name);
        return given !== undefined && (value === undefined || given.includes(value));
      });
    const chain = rule.chain;
    if (!chain.length || !fits(chain[chain.length - 1], path[at])) return false;
    let i = chain.length - 2;
    for (let j = at - 1; i >= 0 && j >= 0; j--) if (fits(chain[i], path[j])) i--;
    return i < 0;
  }

  /** 元素自己与它的伪元素静止时的声明。 */
  style(path: readonly Box[], at: number): Map<string, string>[] {
    const own = new Map<string, string>();
    const pseudo = new Map<string, string>();
    for (const rule of this.rules)
      if (this.matches(rule, path, at)) for (const d of rule.decls) (rule.pseudo ? pseudo : own).set(d.prop, d.value);
    return [own, pseudo];
  }

  private resolve(value: string, depth = 0): string {
    if (depth > 6) return value;
    return value.replace(/var\((--[\w-]+)[^()]*\)/g, (whole, name: string) => {
      const known = this.vars.get(name);
      return known === undefined ? whole : this.resolve(known, depth + 1);
    });
  }

  /** 是不是画了完整一圈：边框、描边或环形阴影；单边的线、清零与透明不算。 */
  private ring(style: Map<string, string>): boolean {
    const drawn = (value: string | undefined) => {
      if (value === undefined) return false;
      const text = this.resolve(value);
      return !EMPTY.test(text) && !/\btransparent\b/.test(text) && /(?<![\w.])(?:\d*\.)?\d*[1-9]\d*px/.test(text);
    };
    const sides = ["top", "right", "bottom", "left"].filter((side) =>
      drawn(style.get(`border-${side}`) ?? style.get("border")),
    );
    if (sides.length === 4 && !/\btransparent\b/.test(style.get("border-color") ?? "")) return true;
    if (drawn(style.get("border-width")) && !/^none$/.test(style.get("border-style") ?? "none")) return true;
    if (drawn(style.get("outline"))) return true;
    return splitTop(this.resolve(style.get("box-shadow") ?? ""), ",").some(
      (layer) => isRing(layer) && !/\btransparent\b/.test(layer),
    );
  }

  private framed(path: readonly Box[], at: number): boolean {
    let known = this.computed.get(path[at]);
    if (!known) this.computed.set(path[at], (known = this.style(path, at)));
    return known.some((style) => this.ring(style));
  }

  /** 路径上画了一圈的容器；单个控件、图片与键帽自己的边不算一层容器。 */
  outlined(path: readonly Box[]): Box[] {
    return path.filter((box, i) => !isControl(box) && !isWindow(box, path.slice(0, i)) && this.framed(path, i));
  }

  /** 从外到里三层以上都画了框的位置，报最里面那一层。 */
  tripleFrames(): Hit[] {
    return this.tree.elements.flatMap((el) => {
      const path = this.path(el);
      const frames = this.outlined(path);
      if (frames.length < 3 || frames[frames.length - 1].el !== path[path.length - 1].el) return [];
      return [at(el, "frames", frames.map(name).join(" > "))];
    });
  }

  /** 托盘里又放一块有底或有框的分组（另一个托盘、名单或卡）。 */
  nestedTrays(): Hit[] {
    const hits: Hit[] = [];
    for (const el of this.tree.elements) {
      const path = this.path(el);
      const last = path.length - 1;
      const from = path.findIndex((box) => box.classes.has("k-tray"));
      if (from < 0 || from >= last || isControl(path[last]) || !GROUP.test([...path[last].classes].join(" "))) continue;
      const [own] = this.style(path, last);
      const ground = own.get("background") ?? own.get("background-color") ?? "none";
      if (!EMPTY.test(ground) || this.framed(path, last))
        hits.push(at(el, "nested-tray", `${name(path[from])} > ${name(path[last])}`));
    }
    return hits;
  }
}

/** 算作“一组”的容器类名：托盘、名单、卡、分组。 */
const GROUP = /(?:^|\s)(?:k-(?:tray|list|group|checklist|set-list)|[\w-]*-(?:card|panel|list|tray|group))(?:\s|$)/;
const name = (box: Box) => [box.tag, ...box.classes].join(".");
/** 主窗口的几张纸（正文、侧栏、详情），设置窗的桌面与它上面的两张纸（src/shell/frame.css）：是底，不是套在内容外面的一层框。 */
const SHEETS = ["main-shadow", "app-main", "side-sheet", "inspector", "k-settings-dialog", "k-set-nav"];
const isWindow = (box: Box, outside: readonly Box[]) =>
  SHEETS.some((c) => box.classes.has(c)) ||
  (box.classes.has("k-dialog-swap") && outside.some((b) => b.classes.has("k-set-body")));
const CONTROL_TAG =
  /^(?:button|input|select|textarea|a|summary|img|svg|canvas|video|kbd|progress|i|label)$|(?:Trigger|Button|Input)$/;
const CONTROL_CLASS = /^k-(?:btn|icon-btn|input|select|checkbox|switch|seg|seg-item|search|pill|token|key|media-card)$/;
const CONTROL_ROLE = /^(?:button|combobox|option|slider|switch|checkbox|radio|menuitem\w*|tab|textbox)$/;
const isControl = (box: Box) =>
  CONTROL_TAG.test(box.tag) ||
  [...box.classes].some((c) => CONTROL_CLASS.test(c)) ||
  (box.el.props.get("role") ?? []).some((r) => CONTROL_ROLE.test(r));

// ---- 菜单 ----

const MENU_LEVEL = /^Menu(?:Popup|Submenu)$/;
const MENU_ROW = /^Menu(?:Item|RadioItem|CheckboxItem|Submenu)$/;
const levelOf = (el: JsxEl): JsxEl | null => {
  for (let up = el.parent; up; up = up.parent) if (MENU_LEVEL.test(up.tags[0])) return up;
  return null;
};

/**
 * 菜单行的结构：同一层里有的行带图标、有的不带（左槽对不齐）；菜单里套滚动区；不可用的行把原因写在行尾。
 * 只画菜单行的组件（右键菜单的一段）当作一层。
 */
export function menuStructure(elements: readonly JsxEl[]): Hit[] {
  const hits: Hit[] = [];
  const levels = new Map<JsxEl | string, JsxEl[]>();
  for (const el of elements) {
    const level = levelOf(el);
    if (level && (el.tags.includes("ScrollArea") || el.classes.has("k-scroll")))
      hits.push(at(el, "menu-scroll", `<${el.tags[0]}>`));
    if (level && el.classes.has("k-item-meta"))
      for (let row = el.parent; row; row = row.parent)
        if (MENU_ROW.test(row.tags[0])) {
          if (row.props.has("disabled")) hits.push(at(el, "menu-reason", `<${row.tags[0]} disabled>`));
          break;
        }
    if (!MENU_ROW.test(el.tags[0])) continue;
    const key = level ?? `${el.file} ${el.component}`;
    levels.set(key, [...(levels.get(key) ?? []), el]);
  }
  for (const rows of levels.values()) {
    const plain = rows.filter((row) => !row.props.has("icon"));
    if (plain.length && plain.length < rows.length)
      hits.push(...plain.map((row) => at(row, "menu-icon", `<${row.tags[0]}>`)));
  }
  return hits;
}

/** 从设置里打开另一个大窗口：交给设置窗的 `onOpen…`，或设置行里直接调用的 `open…`。二级页应在设置窗里换页。 */
export function settingsWindows(elements: readonly JsxEl[]): Hit[] {
  const inSettings = (el: JsxEl) => {
    for (let up = el.parent; up; up = up.parent) if (/^Settings(?:Row|Group)$/.test(up.tags[0])) return true;
    return false;
  };
  return elements.flatMap((el) =>
    [...el.refs]
      .filter(([prop, ref]) =>
        el.tags.includes("MainSettingsDialog")
          ? /^onOpen(?!Change$)/.test(prop)
          : prop === "onClick" && /^open[A-Z]/.test(ref) && inSettings(el),
      )
      .map(([prop, ref]) => at(el, "settings-window", `${prop}={${ref}}`)),
  );
}
