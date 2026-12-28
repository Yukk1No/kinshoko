import { expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import desk from "./desk-groups.css?raw";

it("空桌面名单的行尾避开滚动条命中区", () => {
  const rule = cssRule(desk, ".desk-scroll.is-home");
  const [first, right = first] = rule.padding.split(/\s+/);
  expect(Number((rule["padding-right"] ?? right).replace(/px$/, ""))).toBeGreaterThanOrEqual(16);
});

it("参考图上的图钉与移出按钮共用轻玻璃底和边线", () => {
  expect(cssRule(desk, ".desk-plate-badge")).toMatchObject({
    background: "var(--glass-bg)",
    "backdrop-filter": "var(--glass-blur)",
    "box-shadow": "var(--island-lift)",
  });
});
