import { describe, expect, it } from "vitest";
import { type Hit, jsxTree, repoFiles } from "./popupWizard.scan";

// 折叠的少用内容只用 src/ui/Disclosure.tsx（design/ui-system/scales.md「共用类」）：
// 手写 <details> 会露出浏览器自带的三角，开关的高度、箭头与左对齐也各写一份。
const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 允许手写的文件，各写理由；文件里不再有 <details> 时从这里删掉，否则报过期。
const NATIVE: Record<string, string> = {
  "src/ui/Disclosure.tsx": "共用的折叠开关自己画的那一份，长期保留",
  "src/shell/InspectorDetails.tsx": "过渡：详情面板的文件信息由 #1295 重做，合入后换成 Disclosure 并删掉这一条",
};

/** 手写的 <details> 与 <summary>；标签存进变量、经 createElement 建的由类型与评审把关。 */
export const nativeDisclosures = (files: Record<string, string>): Hit[] =>
  jsxTree(files).elements.flatMap((el) =>
    el.tags
      .filter((tag) => tag === "details" || tag === "summary")
      .map((tag) => ({ file: el.file, line: el.line, scope: el.component, prop: tag, value: `<${tag}>` })),
  );

describe("折叠开关", () => {
  it("业务界面用 Disclosure，不手写 <details>；登记的文件都还在用", () => {
    const hits = nativeDisclosures(repoFiles(sources, "src/ui"));
    const files = new Set(hits.map((hit) => hit.file));
    expect({
      fresh: hits.filter((hit) => !(hit.file in NATIVE)).map((hit) => `${hit.file}:${hit.line} ${hit.value}`),
      stale: Object.keys(NATIVE).filter((file) => !files.has(file)),
    }).toEqual({ fresh: [], stale: [] });
  });

  it("扫描认得出手写与换了名字的标签，不误报注释、字符串与 Disclosure", () => {
    const hits = nativeDisclosures({
      "a.tsx":
        'export const A = () => <details open><summary>更多</summary></details>;\n// <details>\nconst s = "<details>";',
      "b.tsx": 'const Box = "details";\nexport const B = () => <Box className="x" />;',
      "c.tsx": 'export const C = () => <Disclosure label="详情"><p>details</p></Disclosure>;',
    });
    expect(hits.map((hit) => `${hit.file} ${hit.prop}`)).toEqual(["a.tsx details", "a.tsx summary", "b.tsx details"]);
  });
});
