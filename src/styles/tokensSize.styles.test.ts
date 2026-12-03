import { describe, expect, it } from "vitest";
import core from "./tokens.css?raw";
import materials from "./tokens-materials.css?raw";

// design/ui-system/scales.md：一份样式表保持在 20 KB 以内。基础令牌在 tokens.css，复合材质在 tokens-materials.css。
const LIMIT = 20 * 1024;
const bytes = (text: string) => new TextEncoder().encode(text).length;

describe("令牌文件的大小", () => {
  it("两份令牌文件各不超过 20 KB", () => {
    expect(bytes(core)).toBeLessThanOrEqual(LIMIT);
    expect(bytes(materials)).toBeLessThanOrEqual(LIMIT);
  });

  // 下面这些被别的测试直接从 tokens.css 读，拆分时不能挪到材质文件。
  it("层级、页面骨架、浮层模糊与减弱动效留在 tokens.css", () => {
    for (const name of [
      "--z-popup",
      "--z-dialog",
      "--page-topbar-h",
      "--page-subbar-h",
      "--popup-blur",
      "--glass-blur",
    ])
      expect(core, name).toMatch(new RegExp(`${name}:`));
    expect(core).toContain("@media (prefers-reduced-motion: reduce)");
    for (const name of ["--z-", "--page-", "--popup-blur", "--t-"])
      expect(materials, name).not.toMatch(new RegExp(`${name}[\w-]*:`));
  });

  it("材质文件不另开主题开关与减弱动效", () => {
    expect(materials).not.toContain("prefers-reduced-motion");
    expect(materials).not.toContain("color-scheme");
  });
});
