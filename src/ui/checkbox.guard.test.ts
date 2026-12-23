import { describe, expect, it } from "vitest";
import { type Exemption, jsxTree, nativeControls, repoFiles, settle, usages } from "./popupWizard.scan";

// 复选框只用 src/ui/Checkbox.tsx（design/ui-system/checkbox.md）：原生复选框的勾选色、尺寸和热区都由浏览器决定。
const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const { elements } = jsxTree(repoFiles(sources, "src/ui"));

// 还没换过来的位置，各写理由；换完一处就删一处。目前没有。
const NATIVE: Exemption[] = [];
// 带文字的复选框用 CheckItem，文字就是热区；裸的方框只在它里面画。
const BARE: Exemption[] = [
  { file: "src/ui/Checkbox.tsx", scope: "CheckItem", prop: "Checkbox", reason: "CheckItem 自己画的方框" },
];

describe("原生复选框", () => {
  it("只在登记的位置出现，登记的位置都还在", () => {
    const hits = nativeControls(elements).filter((hit) => hit.prop === "input[type=checkbox]");
    expect(settle(hits, NATIVE)).toEqual({ fresh: [], stale: [] });
  });

  it("业务界面用 CheckItem，不直接放裸的 Checkbox", () => {
    expect(settle(usages(elements, "Checkbox"), BARE)).toEqual({ fresh: [], stale: [] });
  });
});
