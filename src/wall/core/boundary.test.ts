import { describe, expect, it } from "vitest";

const coreModules = import.meta.glob<string>(["./*.ts", "./*.tsx", "!./*.test.ts", "!./*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 领域无关的共用动作表、详情插槽与选区数据源（#147 S12-a）：和 core 同一条边界，另外只多认 core 本身。
const kitModules = import.meta.glob<string>(
  ["../kit/*.ts", "../kit/*.tsx", "!../kit/*.test.ts", "!../kit/*.test.tsx"],
  { query: "?raw", import: "default", eager: true },
);

const ALLOWED_EXTERNAL = new Set([
  "react",
  "react-dom",
  "../../ui/reducedMotion",
  "../../ui/menuKey",
  "../../ui/selectionModel",
  "../../ui/ScrollArea",
  "../../keymap/registry",
]);

const FORBIDDEN_DOMAIN_TERMS = [
  "libraryId",
  "imageId",
  "BrowserCard",
  "WorkspaceCard",
  "WorkspaceScope",
  "PixivWork",
  "bookmark",
  "subscription",
  "safeMode",
  "sealfx",
  "pixiv",
  "Pixiv",
];

const KIT_ALLOWED_EXTERNAL = new Set([...ALLOWED_EXTERNAL, "../core"]);

const importRe = /^\s*(?:import|export)\b[^'"]*?\bfrom\s+["']([^"']+)["']/gm;

function outOfBounds(modules: Record<string, string>, allowed: ReadonlySet<string>): string[] {
  return Object.entries(modules).flatMap(([file, content]) =>
    [...content.matchAll(importRe)]
      .map((match) => match[1])
      .filter((spec) => !spec.startsWith("./") && !allowed.has(spec))
      .map((spec) => `${file}: ${spec}`),
  );
}

function domainTerms(modules: Record<string, string>): string[] {
  return Object.entries(modules).flatMap(([file, content]) =>
    FORBIDDEN_DOMAIN_TERMS.filter((term) => content.includes(term)).map((term) => `${file}: ${term}`),
  );
}

describe("共用图片墙深模块边界护栏（#732）", () => {
  it("非测试源码只允许依赖 React、纯 UI 原语与内部模块，不引入业务/领域模块", () => {
    expect(Object.keys(coreModules).length).toBeGreaterThanOrEqual(7);
    expect(outOfBounds(coreModules, ALLOWED_EXTERNAL)).toEqual([]);
  });

  it("非测试源码不出现任一调用方专有领域概念", () => {
    expect(domainTerms(coreModules)).toEqual([]);
  });
});

describe("共用墙工具层 wall/kit 边界护栏（#147 S12-a）", () => {
  it("kit 只多依赖 core，core 不反过来依赖 kit", () => {
    expect(Object.keys(kitModules).length).toBeGreaterThanOrEqual(4);
    expect(outOfBounds(kitModules, KIT_ALLOWED_EXTERNAL)).toEqual([]);
    const coreImportsKit = Object.entries(coreModules).filter(([, content]) => content.includes("../kit"));
    expect(coreImportsKit.map(([file]) => file)).toEqual([]);
  });

  it("kit 的非测试源码同样不出现任一调用方专有领域概念", () => {
    expect(domainTerms(kitModules)).toEqual([]);
  });
});
