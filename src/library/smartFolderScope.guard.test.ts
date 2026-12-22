import preview from "./SmartFolderOutcome.tsx?raw";
import prefill from "./savePrefill.ts?raw";
import menu from "./ImportMenu.tsx?raw";
import { it, expect } from "vitest";
it("预览只按范围，预填只按解析终点", () => {
  expect(preview).not.toMatch(/placeScope|SmartFolderLocation|location\b/);
  expect(prefill).not.toMatch(/containingFolder|parentId|SmartFolder\b/);
  expect(menu).toContain("scopeBase");
});
