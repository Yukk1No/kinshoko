import tree from "./smartFolderTree.tsx?raw";
import { suggestScope } from "./smartFolderMove";
import type { SmartFolder } from "../bindings/SmartFolder";
import preview from "./SmartFolderOutcome.tsx?raw";
import prefill from "./savePrefill.ts?raw";
import menu from "./ImportMenu.tsx?raw";
import { it, expect } from "vitest";
it("预览只按范围，预填只按解析终点", () => {
  expect(preview).not.toMatch(/placeScope|SmartFolderLocation|location\b/);
  expect(prefill).not.toMatch(/containingFolder|parentId|SmartFolder\b/);
  expect(menu).toContain("scopeBase");
});

it("移动不按前后张数判断，也不回搬", () => {
  expect(tree).not.toMatch(/useMoveCount|nextCount|movedCount/);
  expect(tree.match(/\bmoveSmartFolder\(/g)).toHaveLength(1);
});
it("限定范围离开目标就建议全库，只有缩小全库范围才要求普通夹有可见成员", () => {
  const row: SmartFolder = {
    id: "S",
    name: "S",
    parentId: null,
    folderId: "B",
    scope: { kind: "folder", id: "A" },
    scopeBase: { kind: "folder", id: "A" },
    ord: 0,
    editToken: "t",
    query: { exact: false, conditions: [] },
    invalidReferences: [],
  };
  expect(suggestScope(row, "A", false, 2)).toBeNull();
  expect(suggestScope(row, "B", false, 2)).toBeNull();
  const whole: SmartFolder = { ...row, scope: { kind: "library" }, scopeBase: { kind: "library" } };
  expect(suggestScope(whole, "C", false, 0)).toBeNull();
  expect(suggestScope(whole, "C", false, undefined)).toBeNull();
  expect(suggestScope(whole, "T", true, 4)).toBeNull();
  expect(suggestScope(whole, "C", false, 1)).toEqual({ kind: "folder", id: "C" });
  expect(suggestScope(row, "C", false, 0)).toEqual({ kind: "library" });
  expect(suggestScope(row, "C", false, undefined)).toEqual({ kind: "library" });
  expect(suggestScope(row, "T", true, 4)).toEqual({ kind: "library" });
  expect(suggestScope({ ...row, scopeBase: { kind: "unavailable" } }, null, false, undefined)).toBeNull();
  expect(suggestScope(row, "C", false, 2)).toEqual({ kind: "library" });
  expect(suggestScope(row, null, false, undefined)).toEqual({ kind: "library" });
});
