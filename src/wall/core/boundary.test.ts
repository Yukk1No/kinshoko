import { describe, expect, it } from "vitest";

const coreModules = import.meta.glob<string>(["./*.ts", "./*.tsx", "!./*.test.ts", "!./*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const ALLOWED_EXTERNAL = new Set([
  "react",
  "react-dom",
  "../../ui/reducedMotion",
  "../../ui/menuKey",
  "../../ui/selectionModel",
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
];

describe("共用图片墙深模块边界护栏（#732）", () => {
  it("非测试源码只允许依赖 React、纯 UI 原语与内部模块，不引入业务/领域模块", () => {
    const entries = Object.entries(coreModules);
    expect(entries.length).toBeGreaterThanOrEqual(7);
    const importRe = /^\s*(?:import|export)\b[^'"]*?\bfrom\s+["']([^"']+)["']/gm;
    for (const [file, content] of entries) {
      for (const match of content.matchAll(importRe)) {
        const spec = match[1];
        if (spec.startsWith("./")) continue;
        expect(ALLOWED_EXTERNAL.has(spec), `${file} 存在越界导入: ${spec}`).toBe(true);
      }
    }
  });

  it("非测试源码不出现任一调用方专有领域概念", () => {
    for (const [file, content] of Object.entries(coreModules)) {
      for (const term of FORBIDDEN_DOMAIN_TERMS) {
        expect(content, `${file} 不应包含领域概念 ${term}`).not.toContain(term);
      }
    }
  });
});
