// 标签候选入口护栏：列出候选标签让人挑的地方，都要能分清同名标签。#1358 之前“标签分组”漏接了共用的列表函数，
// 同名候选在那里长得一样，会选错。这里扫出候选读取的每个调用方，要求逐个归类。
import { parseSync } from "vite";
import { expect, it } from "vitest";

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const tests = import.meta.glob("../**/*.test.{ts,tsx}");

/** `shared`：统一身份选行，必须用 `searchTagOptions`。写成 `own` 的自己排行，写明为什么不需要区分同名。 */
type Entry = { rows: "shared"; test: string } | { rows: "own"; reason: string; test: string };

// 键是 `相对 src/ 的路径#顶层组件或函数`，`test` 是证明这个入口选对标签的行为测试。
const CANDIDATE_ENTRIES: Record<string, Entry> = {
  "search/SearchBox.tsx#SearchBox": { rows: "shared", test: "App.search.test.tsx" },
  "search/AddSimilar.tsx#AddSimilarPicker": { rows: "shared", test: "search/AddSimilar.test.tsx" },
  "library/TagGroupsRows.tsx#PickTag": { rows: "shared", test: "library/TagGroupsPane.pick.test.tsx" },
  "library/TagPanel.tsx#TagPanel": {
    rows: "own",
    reason: "本库编辑：给这个图库的图挑标签（picking），按本库标签写入，行尾还要挂排除、改回自动和新建",
    test: "library/TagPanel.candidates.test.tsx",
  },
};

const HOW_TO_FIX =
  "候选标签的入口要先归类。跨图库挑标签的，用 src/search/tagOptions.tsx 的 searchTagOptions 生成选项，" +
  '并在本文件的 CANDIDATE_ENTRIES 登记 rows: "shared" 和一条同名同数候选的行为测试；' +
  '确实自己排行的登记 rows: "own" 并写明理由。步骤见 docs/agents/cross-entry-checklist.md。';

const HOOKS_HOME = "search/useCandidates.ts";
const HOOKS = ["useCandidateState", "useCandidates"];

type Node = { type: string; [key: string]: unknown };
type Import = { local: string; imported: string };
type Scan = {
  /** 用到候选读取的顶层组件或函数，以及它有没有调用 `searchTagOptions`、有没有用单行的 `tagOption`。 */
  entries: Map<string, { shared: boolean; single: boolean }>;
  /** 查不到调用方的写法：整个模块导入、转出、动态导入。 */
  hidden: string[];
};

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

function walk(node: Node, visit: (node: Node) => void) {
  visit(node);
  for (const value of Object.values(node))
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child, visit);
}

const nameOf = (node: unknown) => (isNode(node) ? String(node.name ?? node.value ?? "") : "");
const fromModule = (node: Node, module: string) =>
  isNode(node.source) && new RegExp(`(?:^|/)${module}(?:\\.tsx?)?$`).test(nameOf(node.source));

/** 一条顶层语句声明的名字与内容；`const a = …, b = …` 分开算。 */
function declarations(statement: Node): [string, Node][] {
  const body = isNode(statement.declaration) ? statement.declaration : statement;
  if (body.type === "VariableDeclaration")
    return (body.declarations as Node[]).map((declaration) => [nameOf(declaration.id), declaration]);
  return [[nameOf(body.id) || "（顶层）", body]];
}

function scan(path: string, source: string): Scan {
  const { program, errors } = parseSync(path, source);
  if (errors.length > 0) throw new Error(`${path} 解析失败：${errors[0].message}`);
  const body = program.body as unknown as Node[];
  const imports: Import[] = [];
  const hidden: string[] = [];
  for (const statement of body) {
    const type = statement.importKind === "type" || statement.exportKind === "type";
    if (type || !["useCandidates", "tagOptions"].some((module) => fromModule(statement, module))) continue;
    if (statement.type !== "ImportDeclaration") {
      const names = (statement.specifiers as Node[] | undefined)?.map((specifier) => nameOf(specifier.local));
      if (fromModule(statement, "useCandidates") && (!names || names.some((name) => HOOKS.includes(name))))
        hidden.push(`${path}：转出候选读取`);
      continue;
    }
    for (const specifier of statement.specifiers as Node[]) {
      if (specifier.importKind === "type") continue;
      if (specifier.type === "ImportSpecifier")
        imports.push({ local: nameOf(specifier.local), imported: nameOf(specifier.imported) });
      else hidden.push(`${path}：导入了整个模块 ${nameOf(statement.source)}`);
    }
  }
  const used = (node: Node, names: string[], callsOnly = false) => {
    const locals = imports.filter(({ imported }) => names.includes(imported)).map(({ local }) => local);
    let found = false;
    walk(node, (child) => {
      const target = callsOnly ? (child.type === "CallExpression" ? child.callee : null) : child;
      if (isNode(target) && target.type === "Identifier" && locals.includes(nameOf(target))) found = true;
    });
    return found;
  };
  const entries: Scan["entries"] = new Map();
  for (const statement of body) {
    if (statement.type === "ImportDeclaration") continue;
    walk(statement, (node) => {
      if (node.type === "ImportExpression" && fromModule(node, "useCandidates"))
        hidden.push(`${path}：动态导入候选读取`);
    });
    for (const [name, node] of declarations(statement))
      if (used(node, HOOKS))
        entries.set(`${path}#${name}`, {
          shared: used(node, ["searchTagOptions"], true),
          single: used(node, ["tagOption"]),
        });
  }
  return { entries, hidden };
}

/** 扫描结果与登记表的出入，一条一句。 */
function problems(scans: Scan[], table: Record<string, Entry>): string[] {
  const found = new Map(scans.flatMap(({ entries }) => [...entries]));
  return [
    ...scans.flatMap(({ hidden }) => hidden),
    ...[...found].flatMap(([key, { shared, single }]) => {
      const entry = table[key];
      if (!entry) return [`${key}：没有归类`];
      if (entry.rows === "own") return shared ? [`${key}：已改用 searchTagOptions，登记改成 shared`] : [];
      if (single) return [`${key}：直接用了 tagOption，同名候选分不清`];
      return shared ? [] : [`${key}：没有调用 searchTagOptions`];
    }),
    ...Object.keys(table)
      .filter((key) => !found.has(key))
      .map((key) => `${key}：已不读候选，删掉登记`),
  ];
}

/** glob 的键相对本目录（`./x.ts`、`../a/x.ts`），换成相对 src/ 的路径。 */
const fromSrc = (path: string) => (path.startsWith("./") ? `search/${path.slice(2)}` : path.replace(/^\.\.\//, ""));

it("每个标签候选入口都归了类，统一身份选行的都用 searchTagOptions", () => {
  const scans = Object.entries(sources)
    .map(([key, source]) => [fromSrc(key), source] as const)
    .filter(([path, source]) => path !== HOOKS_HOME && /useCandidate/.test(source))
    .map(([path, source]) => scan(path, source));
  expect(Object.keys(sources).length).toBeGreaterThan(100);
  expect(problems(scans, CANDIDATE_ENTRIES), HOW_TO_FIX).toEqual([]);
});

it("登记的每一项都有还在的行为测试，自己排行的写了理由", () => {
  const testPaths = Object.keys(tests).map(fromSrc);
  const bad = Object.entries(CANDIDATE_ENTRIES)
    .filter(([, entry]) => !testPaths.includes(entry.test) || (entry.rows === "own" && !entry.reason.trim()))
    .map(([key]) => key);
  expect(bad).toEqual([]);
});

const IMPORT = 'import { useCandidateState } from "../search/useCandidates";';
const OPTIONS = 'import { searchTagOptions } from "../search/tagOptions";';
const SHARED: Entry = { rows: "shared", test: "a.test.tsx" };
const OWN: Entry = { rows: "own", reason: "理由", test: "a.test.tsx" };
const check = (lines: string[], table: Record<string, Entry> = { "a.tsx#Pick": SHARED }) =>
  problems([scan("a.tsx", lines.join("\n"))], table);

it("接好共用列表函数的入口通过，导入改名也认得", () => {
  const body = "export function Pick() { const c = read(l, q); return <Box options={rows(c.list, q)} />; }";
  expect(
    check([
      'import { useCandidates as read, type Lens } from "./useCandidates";',
      'import { searchTagOptions as rows } from "./tagOptions";',
      body,
    ]),
  ).toEqual([]);
});

it.each([
  ["新入口没有归类", [IMPORT, "const New = () => <Box c={useCandidateState(l, q)} />;"], "a.tsx#New：没有归类"],
  [
    "改名导入的新入口没有归类",
    [
      'import { useCandidates as read } from "./useCandidates";',
      "export default function New() { return read(l, q); }",
    ],
    "a.tsx#New：没有归类",
  ],
  [
    "只导入不调用 searchTagOptions",
    [IMPORT, OPTIONS, "function Pick() { return useCandidateState(l, q).list.map(row); }"],
    "a.tsx#Pick：没有调用 searchTagOptions",
  ],
  [
    "同一个文件里别的组件调用了不算",
    [
      IMPORT,
      OPTIONS,
      "function Pick() { return useCandidateState(l, q); }",
      "const Other = () => searchTagOptions([], q);",
    ],
    "a.tsx#Pick：没有调用 searchTagOptions",
  ],
  [
    "直接用单行的 tagOption",
    [
      IMPORT,
      'import { searchTagOptions, tagOption } from "../search/tagOptions";',
      "function Pick() { const c = useCandidateState(l, q); return [searchTagOptions(c, q), c.list.map((x) => tagOption(x, q))]; }",
    ],
    "a.tsx#Pick：直接用了 tagOption，同名候选分不清",
  ],
])("%s时报出位置", (_name, lines, problem) => {
  expect(check(lines, lines.join().includes("New") ? {} : undefined)).toEqual([problem]);
});

it.each([
  ['import * as candidates from "../search/useCandidates";', "a.tsx：导入了整个模块 ../search/useCandidates"],
  ['export { useCandidateState as read } from "./useCandidates";', "a.tsx：转出候选读取"],
  ['export * from "./useCandidates";', "a.tsx：转出候选读取"],
  ['const load = () => import("./useCandidates");', "a.tsx：动态导入候选读取"],
])("藏住调用方的写法不许用：%s", (line, problem) => {
  expect(check([line], {})).toEqual([problem]);
});

it("只导入类型或别的名字不算入口，过期的登记要删", () => {
  const types = [
    'import { LIMIT, type Lens } from "./useCandidates";',
    'import type { CandidateState } from "./useCandidates";',
  ];
  expect(check([...types, 'export type { Lens as L } from "./useCandidates";', "export const n = LIMIT;"], {})).toEqual(
    [],
  );
  expect(check(types)).toEqual(["a.tsx#Pick：已不读候选，删掉登记"]);
});

it("自己排行的入口可以用 tagOption，改用共用函数后要改登记", () => {
  const table = { "a.tsx#Pick": OWN };
  const pick = (call: string) => [
    IMPORT,
    'import { searchTagOptions, tagOption } from "../search/tagOptions";',
    `function Pick() { return ${call}(useCandidateState(l, q), q); }`,
  ];
  expect(check(pick("tagOption"), table)).toEqual([]);
  expect(check(pick("searchTagOptions"), table)).toEqual(["a.tsx#Pick：已改用 searchTagOptions，登记改成 shared"]);
});
